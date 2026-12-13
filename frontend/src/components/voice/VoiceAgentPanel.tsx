import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  Mic,
  Send,
  Square,
  Volume2,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import {
  type BrowserSpeechRecognitionInstance,
  checkMicrophoneSecureContext,
  getCachedMicDeviceId,
  getCachedVoiceAutoListen,
  getSpeechRecognitionCtor,
  selectBestGermanVoice,
  setCachedVoiceAutoListen,
} from "../../services/microphone";

type VoiceStatus = "ready" | "listening" | "thinking" | "speaking";

interface VoiceTurnLog {
  id: string;
  role: "user" | "model";
  text: string;
}

const STATUS_META: Record<
  VoiceStatus,
  { label: string; badgeClass: string; orbClass: string }
> = {
  ready: {
    label: "Bereit",
    badgeClass: "bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300",
    orbClass: "bg-indigo-500/15 text-indigo-500",
  },
  listening: {
    label: "Hört zu...",
    badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    orbClass: "animate-pulse bg-emerald-600 text-white shadow-lg shadow-emerald-500/35",
  },
  thinking: {
    label: "Denkt nach...",
    badgeClass: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
    orbClass: "bg-indigo-600 text-white shadow-lg shadow-indigo-500/30",
  },
  speaking: {
    label: "Spricht...",
    badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    orbClass: "animate-pulse bg-amber-500 text-white shadow-lg shadow-amber-500/35",
  },
};

export const VoiceAgentPanel: React.FC<{
  compact?: boolean;
  onToolAction?: () => void;
}> = ({ compact = false, onToolAction }) => {
  const { settings, refreshStatus, bumpCalendarRefresh } = useApp();
  const assistantName = settings?.ai_name || "Atlas";

  const [status, setStatus] = useState<VoiceStatus>("ready");
  const [useAudioFallback, setUseAudioFallback] = useState<boolean>(
    () => !getSpeechRecognitionCtor()
  );
  const [isRecordingFallback, setIsRecordingFallback] = useState<boolean>(false);
  const [autoListen, setAutoListen] = useState<boolean>(() =>
    settings?.voice_auto_listen !== undefined
      ? settings.voice_auto_listen
      : getCachedVoiceAutoListen()
  );
  const [interimText, setInterimText] = useState<string>("");
  const [turns, setTurns] = useState<VoiceTurnLog[]>([]);
  const [quickText, setQuickText] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [activeVoiceLabel, setActiveVoiceLabel] = useState<string>("Deutsch (de-DE)");

  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loopActiveRef = useRef<boolean>(false);
  const autoListenRef = useRef<boolean>(autoListen);
  const turnsRef = useRef<VoiceTurnLog[]>(turns);

  useEffect(() => {
    autoListenRef.current = autoListen;
  }, [autoListen]);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    if (settings?.voice_auto_listen !== undefined) {
      setAutoListen(settings.voice_auto_listen);
    }
  }, [settings?.voice_auto_listen]);

  // Verfügbare deutsche Stimmen (de-DE) ermitteln
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const updateVoice = () => {
      const best = selectBestGermanVoice();
      if (best) setActiveVoiceLabel(`${best.name} (${best.lang})`);
    };
    updateVoice();
    window.speechSynthesis.onvoiceschanged = updateVoice;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  const releaseMic = useCallback(() => {
    try {
      recognitionRef.current?.abort();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    setIsRecordingFallback(false);
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setInterimText("");
  }, []);

  const stopAll = useCallback(() => {
    loopActiveRef.current = false;
    releaseMic();
    abortRef.current?.abort();
    abortRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setStatus("ready");
  }, [releaseMic]);

  useEffect(() => {
    return () => {
      stopAll();
    };
  }, [stopAll]);

  const speakGermanReply = useCallback(
    (text: string, onFinished: () => void) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        onFinished();
        return;
      }

      window.speechSynthesis.cancel();
      // Bereinigt ggf. verbliebene Markdown-Zeichen für sauberes Vorlesen
      const cleanSpeech = text
        .replace(/```[\s\S]*?```/g, " Code-Ausschnitt. ")
        .replace(/[*#_`~]/g, "")
        .replace(/\s+/g, " ")
        .trim();

      if (!cleanSpeech) {
        onFinished();
        return;
      }

      const utter = new SpeechSynthesisUtterance(cleanSpeech);
      utter.lang = "de-DE";
      utter.rate = 1.02;
      utter.pitch = 1.0;

      const bestDe = selectBestGermanVoice();
      if (bestDe) {
        utter.voice = bestDe;
        utter.lang = bestDe.lang || "de-DE";
      }

      setStatus("speaking");
      utter.onend = () => onFinished();
      utter.onerror = () => onFinished();
      window.speechSynthesis.speak(utter);
    },
    []
  );

  const startAudioFallbackRecording = useCallback(async () => {
    const sec = checkMicrophoneSecureContext();
    if (!sec.ok) {
      setErrorMsg(sec.message || "Mikrofon erfordert HTTPS (z. B. über Tailscale Serve).");
      setStatus("ready");
      return;
    }

    setErrorMsg("");
    const preferredDeviceId =
      settings?.preferred_mic_device_id || getCachedMicDeviceId();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: preferredDeviceId ? { deviceId: { ideal: preferredDeviceId } } : true,
      });
      micStreamRef.current = stream;
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        setIsRecordingFallback(false);

        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size < 400) {
          setStatus("ready");
          return;
        }

        setStatus("thinking");
        const priorHistory = turnsRef.current.slice(-10).map((t) => ({
          role: t.role,
          content: t.text,
        }));
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        try {
          const res = await api.sendVoiceAudioTurn(blob, priorHistory, ctrl.signal);
          setTurns((prev) => [
            ...prev.slice(-12),
            { id: `vu_${Date.now()}`, role: "user", text: res.transcript },
            { id: `vm_${Date.now() + 1}`, role: "model", text: res.reply },
          ]);
          if (res.calendar_updated) bumpCalendarRefresh();
          void refreshStatus();
          onToolAction?.();
          speakGermanReply(res.reply, () => {
            setStatus("ready");
          });
        } catch (err) {
          if ((err as Error)?.name !== "AbortError") {
            setErrorMsg(
              err instanceof ApiError
                ? err.message
                : "Audio-Transkription über Gemini fehlgeschlagen."
            );
          }
          setStatus("ready");
        } finally {
          abortRef.current = null;
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingFallback(true);
      setStatus("listening");
    } catch {
      setErrorMsg("Mikrofon-Zugriff wurde verweigert. Bitte Berechtigung im Browser prüfen.");
      setStatus("ready");
    }
  }, [bumpCalendarRefresh, onToolAction, refreshStatus, settings?.preferred_mic_device_id, speakGermanReply]);

  const stopAudioFallbackAndSend = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
  };

  const startListeningOnce = useCallback(async () => {
    const sec = checkMicrophoneSecureContext();
    if (!sec.ok) {
      setErrorMsg(sec.message || "Mikrofon erfordert HTTPS (z. B. über Tailscale Serve).");
      setStatus("ready");
      loopActiveRef.current = false;
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (useAudioFallback || !SpeechCtor) {
      setUseAudioFallback(true);
      await startAudioFallbackRecording();
      return;
    }

    setErrorMsg("");
    setInterimText("");

    const preferredDeviceId =
      settings?.preferred_mic_device_id || getCachedMicDeviceId();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: preferredDeviceId ? { deviceId: { ideal: preferredDeviceId } } : true,
      });
      micStreamRef.current = stream;
    } catch {
      setErrorMsg(
        "Mikrofon-Berechtigung fehlt oder blockiert. Prüfe ‚Einstellungen → Mikrofon & Sprache‘."
      );
      setStatus("ready");
      loopActiveRef.current = false;
      return;
    }

    const rec = new SpeechCtor();
    rec.lang = "de-DE";
    rec.continuous = false;
    rec.interimResults = true;

    let capturedFinal = "";

    rec.onresult = (ev) => {
      let fin = "";
      let inter = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) fin += txt;
        else inter += txt;
      }
      if (fin.trim()) capturedFinal += ` ${fin.trim()}`;
      setInterimText((capturedFinal + " " + inter).trim());
    };

    rec.onerror = (ev) => {
      if (ev.error === "no-speech" && loopActiveRef.current) {
        return;
      }
      if (ev.error && ev.error !== "aborted" && ev.error !== "no-speech") {
        setErrorMsg(`Spracherkennung Fehler: ${ev.error}`);
        loopActiveRef.current = false;
        setStatus("ready");
      }
    };

    rec.onend = () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      recognitionRef.current = null;

      const spoken = capturedFinal.trim();
      setInterimText("");

      if (!loopActiveRef.current) {
        setStatus("ready");
        return;
      }

      if (!spoken) {
        // Keine Sprache erkannt -> falls Auto-Zuhören aktiv, ruhig weiterhören, sonst Bereit
        if (autoListenRef.current && loopActiveRef.current) {
          window.setTimeout(() => {
            if (loopActiveRef.current) void startListeningOnce();
          }, 300);
        } else {
          loopActiveRef.current = false;
          setStatus("ready");
        }
        return;
      }

      void processVoiceTurn(spoken);
    };

    try {
      recognitionRef.current = rec;
      setStatus("listening");
      rec.start();
    } catch {
      releaseMic();
      setStatus("ready");
      loopActiveRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [releaseMic, settings?.preferred_mic_device_id]);

  const processVoiceTurn = useCallback(
    async (userText: string) => {
      const clean = userText.trim();
      if (!clean) return;

      const userEntry: VoiceTurnLog = {
        id: `vu_${Date.now()}`,
        role: "user",
        text: clean,
      };
      const priorHistory = turnsRef.current.slice(-10).map((t) => ({
        role: t.role,
        content: t.text,
      }));
      setTurns((prev) => [...prev.slice(-14), userEntry]);
      setStatus("thinking");
      setErrorMsg("");

      const ctrl = new AbortController();
      abortRef.current = ctrl;

      try {
        const res = await api.sendVoiceTurn(
          { message: clean, history: priorHistory },
          ctrl.signal
        );
        const modelEntry: VoiceTurnLog = {
          id: `vm_${Date.now()}`,
          role: "model",
          text: res.reply,
        };
        setTurns((prev) => [...prev.slice(-14), modelEntry]);
        if (res.calendar_updated) {
          bumpCalendarRefresh();
        }
        void refreshStatus();
        onToolAction?.();

        speakGermanReply(res.reply, () => {
          if (loopActiveRef.current && autoListenRef.current) {
            void startListeningOnce();
          } else {
            loopActiveRef.current = false;
            setStatus("ready");
          }
        });
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          setStatus("ready");
          return;
        }
        setErrorMsg(
          err instanceof ApiError
            ? err.message
            : "Fehler bei der Sprachantwort."
        );
        loopActiveRef.current = false;
        setStatus("ready");
      } finally {
        abortRef.current = null;
      }
    },
    [onToolAction, refreshStatus, speakGermanReply, startListeningOnce]
  );

  const handleStartConversation = () => {
    loopActiveRef.current = true;
    void startListeningOnce();
  };

  const handleManualTextTurn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim() || status === "thinking") return;
    const txt = quickText.trim();
    setQuickText("");
    releaseMic();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    loopActiveRef.current = autoListenRef.current;
    void processVoiceTurn(txt);
  };

  const meta = STATUS_META[status];
  const isBusy = status !== "ready";

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${meta.orbClass}`}
          >
            {status === "thinking" ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : status === "speaking" ? (
              <Volume2 className="h-6 w-6" />
            ) : (
              <Mic className="h-6 w-6" />
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                {assistantName} Voice (Hochdeutsch)
              </h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}>
                {meta.label}
              </span>
              <span className="hidden rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-600 sm:inline-block dark:text-indigo-400">
                {activeVoiceLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              {status === "listening" && interimText
                ? `Erkannt: „${interimText}“`
                : "Flüssiger de-DE Sprachchat mit vollem Gedächtnis-, Kalender- & Studium-Kontext."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={autoListen}
              onChange={(e) => {
                setAutoListen(e.target.checked);
                setCachedVoiceAutoListen(e.target.checked);
              }}
              className="h-3.5 w-3.5 rounded accent-indigo-600"
            />
            <span>Auto-Zuhören</span>
          </label>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={useAudioFallback}
              onChange={(e) => setUseAudioFallback(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-indigo-600"
            />
            <span>Gemini-Audio</span>
          </label>

          {isRecordingFallback ? (
            <button
              type="button"
              onClick={stopAudioFallbackAndSend}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Aufnahme senden</span>
            </button>
          ) : isBusy ? (
            <button
              type="button"
              onClick={stopAll}
              className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-500"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Stoppen / Unterbrechen</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartConversation}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500 sm:text-sm"
            >
              <Mic className="h-4 w-4" />
              <span>Gespräch starten</span>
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

      {/* Gesprächsverlauf & optionale Text-Eingabe für leise Umgebungen */}
      {(!compact || turns.length > 0 || isBusy) && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3 dark:border-zinc-800">
          {turns.length > 0 && (
            <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl bg-slate-50 p-3 text-xs dark:bg-zinc-950/60">
              {turns.map((t) => (
                <div key={t.id} className="leading-relaxed">
                  <strong
                    className={
                      t.role === "user"
                        ? "text-slate-800 dark:text-zinc-200"
                        : "text-indigo-600 dark:text-indigo-400"
                    }
                  >
                    {t.role === "user" ? "Du: " : `${assistantName}: `}
                  </strong>
                  <span className="text-slate-600 dark:text-zinc-300">{t.text}</span>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleManualTextTurn} className="flex gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder={`Oder tippe eine Frage, die ${assistantName} dir laut vorliest…`}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
            />
            <button
              type="submit"
              disabled={!quickText.trim() || status === "thinking"}
              className="flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
