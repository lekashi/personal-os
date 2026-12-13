import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Volume2,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { api } from "../../services/api";

interface TranscriptEntry {
  id: string;
  role: "user" | "model" | "tool";
  text: string;
}

function downsampleTo16kHz(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / 16000;
  const newLength = Math.round(input.length / ratio);
  const result = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    result[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function int16ToBase64(pcm16: Int16Array): string {
  const bytes = new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768.0;
  }
  return float32;
}

export const VoiceAgentPanel: React.FC<{
  compact?: boolean;
  onToolAction?: () => void;
}> = ({ compact = false, onToolAction }) => {
  const { settings, refreshStatus } = useApp();

  const assistantName = settings?.ai_name || "Atlas";
  const selectedVoice = settings?.ai_voice || "Puck";

  const [state, setState] = useState<"idle" | "connecting" | "live" | "error">("idle");
  const [activeModel, setActiveModel] = useState<string>("");
  const [micMuted, setMicMuted] = useState<boolean>(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [quickText, setQuickText] = useState<string>("");

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef<boolean>(false);

  useEffect(() => {
    mutedRef.current = micMuted;
  }, [micMuted]);

  const flushPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    if (playbackCtxRef.current) {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }
    setIsSpeaking(false);
  }, []);

  const stopSession = useCallback(() => {
    flushPlaybackQueue();
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "stop" }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => undefined);
      inputCtxRef.current = null;
    }
    if (playbackCtxRef.current) {
      void playbackCtxRef.current.close().catch(() => undefined);
      playbackCtxRef.current = null;
    }
    setAudioLevel(0);
    setIsSpeaking(false);
    setState((prev) => (prev === "error" ? "error" : "idle"));
    void refreshStatus();
  }, [flushPlaybackQueue, refreshStatus]);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  const enqueuePcm24kAudio = useCallback((b64Data: string, sampleRate = 24000) => {
    const ctx = playbackCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const floatSamples = base64ToFloat32(b64Data);
    if (floatSamples.length === 0) return;

    const buffer = ctx.createBuffer(1, floatSamples.length, sampleRate);
    buffer.getChannelData(0).set(floatSamples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(source);
    setIsSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0) {
        setIsSpeaking(false);
      }
    };
  }, []);

  const appendTranscript = (role: "user" | "model" | "tool", text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setTranscripts((prev) => {
      if (prev.length > 0 && role !== "tool" && prev[prev.length - 1].role === role) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...updated[updated.length - 1],
          text: `${updated[updated.length - 1].text} ${clean}`.replace(/\s+/g, " "),
        };
        return updated.slice(-16);
      }
      return [
        ...prev.slice(-15),
        { id: `${Date.now()}_${Math.random()}`, role, text: clean },
      ];
    });
  };

  const startLiveVoiceSession = async () => {
    setErrorMsg("");
    setTranscripts([]);
    setState("connecting");

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      micStreamRef.current = micStream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      const playbackCtx = new AudioCtx({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      playbackCtxRef.current = playbackCtx;
      nextPlayTimeRef.current = playbackCtx.currentTime;

      const wsUrl = api.getVoiceWebSocketUrl(undefined, selectedVoice);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "ready") {
            setActiveModel(msg.model || "Gemini Live");
            setState("live");

            // Mikrofon-Pipeline nach Ready-Handshake aktivieren
            const sourceNode = inputCtx.createMediaStreamSource(micStream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            processor.onaudioprocess = (audioEvent) => {
              if (mutedRef.current || ws.readyState !== WebSocket.OPEN) {
                setAudioLevel(0);
                return;
              }
              const channelData = audioEvent.inputBuffer.getChannelData(0);
              let sumSq = 0;
              for (let i = 0; i < channelData.length; i++) {
                sumSq += channelData[i] * channelData[i];
              }
              const rms = Math.sqrt(sumSq / channelData.length);
              setAudioLevel(Math.min(1, rms * 5));

              const pcm16 = downsampleTo16kHz(channelData, inputCtx.sampleRate);
              const b64 = int16ToBase64(pcm16);
              ws.send(JSON.stringify({ type: "audio", data: b64 }));
            };

            sourceNode.connect(processor);
            processor.connect(inputCtx.destination);
          } else if (msg.type === "audio" && msg.data) {
            enqueuePcm24kAudio(msg.data, msg.sample_rate || 24000);
          } else if (msg.type === "interrupted") {
            flushPlaybackQueue();
          } else if (msg.type === "transcript" && msg.text) {
            appendTranscript(msg.role === "user" ? "user" : "model", msg.text);
          } else if (msg.type === "tool_executed") {
            appendTranscript("tool", msg.summary || `Aktion ausgeführt: ${msg.tool}`);
            void refreshStatus();
            onToolAction?.();
          } else if (msg.type === "error") {
            setErrorMsg(msg.message || "Fehler im Sprach-Stream.");
            setState("error");
            stopSession();
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onerror = () => {
        setErrorMsg("WebSocket-Verbindung zum Voice-Backend fehlgeschlagen.");
        setState("error");
        stopSession();
      };

      ws.onclose = () => {
        setState((prev) => (prev === "error" ? "error" : "idle"));
      };
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Mikrofon konnte nicht gestartet werden (HTTPS oder localhost erforderlich)."
      );
      setState("error");
      stopSession();
    }
  };

  const handleSendTextInLiveSession = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }
    const txt = quickText.trim();
    wsRef.current.send(JSON.stringify({ type: "text", text: txt }));
    appendTranscript("user", txt);
    setQuickText("");
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`relative flex h-12 w-12 items-center justify-center rounded-2xl transition ${
              state === "live"
                ? isSpeaking
                  ? "bg-indigo-600 text-white shadow-lg shadow-indigo-500/40"
                  : "bg-emerald-600 text-white shadow-lg shadow-emerald-500/30"
                : "bg-indigo-500/15 text-indigo-500"
            }`}
            style={
              state === "live"
                ? {
                    transform: `scale(${1 + audioLevel * 0.18})`,
                  }
                : undefined
            }
          >
            {state === "connecting" ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : isSpeaking ? (
              <Volume2 className="h-6 w-6 animate-pulse" />
            ) : (
              <Mic className="h-6 w-6" />
            )}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                {assistantName} Live Voice-Agent
              </h2>
              <span className="rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                Stimme: {selectedVoice}
              </span>
              {state === "live" && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  LIVE · {activeModel}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {state === "live"
                ? isSpeaking
                  ? `${assistantName} spricht… (Du kannst jederzeit dazwischensprechen)`
                  : micMuted
                  ? "Mikrofon stummgeschaltet"
                  : "Hört zu… Frag nach Terminen, Klausuren oder lege per Sprache Erinnerungen an."
                : "Echtzeit-Sprachdialog über die Gemini Live API mit Zugriff auf Kalender, Routinen & Studium."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {state === "live" ? (
            <>
              <button
                type="button"
                onClick={() => setMicMuted(!micMuted)}
                className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  micMuted
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                }`}
              >
                {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                <span>{micMuted ? "Stumm" : "Mikro an"}</span>
              </button>

              <button
                type="button"
                onClick={stopSession}
                className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-500"
              >
                <PhoneOff className="h-4 w-4" />
                <span>Gespräch beenden</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={state === "connecting"}
              onClick={() => void startLiveVoiceSession()}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500 disabled:opacity-50 sm:text-sm"
            >
              {state === "connecting" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
              <span>{assistantName} Sprach-Modus starten</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Live-Transkript & ausgeführte Sprach-Aktionen */}
      {(state === "live" || (!compact && transcripts.length > 0)) && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3 dark:border-zinc-800">
          {transcripts.length > 0 && (
            <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl bg-slate-50 p-3 text-xs dark:bg-zinc-950/60">
              {transcripts.map((t) =>
                t.role === "tool" ? (
                  <div
                    key={t.id}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.text}</span>
                  </div>
                ) : (
                  <div key={t.id} className="leading-relaxed">
                    <strong
                      className={
                        t.role === "user"
                          ? "text-slate-700 dark:text-zinc-300"
                          : "text-indigo-600 dark:text-indigo-400"
                      }
                    >
                      {t.role === "user" ? "Du: " : `${assistantName}: `}
                    </strong>
                    <span className="text-slate-600 dark:text-zinc-300">{t.text}</span>
                  </div>
                )
              )}
            </div>
          )}

          {state === "live" && (
            <form onSubmit={handleSendTextInLiveSession} className="flex gap-2">
              <input
                type="text"
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder={`Optional Text an laufende ${assistantName}-Sprachsitzung senden…`}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
              />
              <button
                type="submit"
                disabled={!quickText.trim()}
                className="flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
