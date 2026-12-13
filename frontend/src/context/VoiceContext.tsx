import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, api } from "../services/api";
import {
  type BrowserSpeechRecognitionInstance,
  checkMicrophoneSecureContext,
  getCachedMicDeviceId,
  getSpeechRecognitionCtor,
  selectBestGermanVoice,
} from "../services/microphone";
import type { ChatAttachmentPayload } from "../types";
import { useApp } from "./AppContext";

export type VoiceStatus = "ready" | "listening" | "thinking" | "speaking";
export type VoiceModelMode = "fast" | "deep";

export interface VoiceTurnLog {
  id: string;
  role: "user" | "model";
  text: string;
}

export interface StagedVoiceFile {
  id: string;
  file: File;
  previewUrl?: string;
}

const SILENCE_TIMEOUT_MS = 2000; // 2,0 Sekunden Stille-Schwelle vor dem Absenden

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Datei ${file.name} konnte nicht gelesen werden.`));
    reader.readAsDataURL(file);
  });
}

interface VoiceContextValue {
  status: VoiceStatus;
  micActive: boolean;
  isMuted: boolean;
  voiceModelMode: VoiceModelMode;
  setVoiceModelMode: (mode: VoiceModelMode) => void;
  stagedFiles: StagedVoiceFile[];
  addVoiceFiles: (files: FileList | null) => void;
  removeVoiceFile: (id: string) => void;
  useAudioFallback: boolean;
  setUseAudioFallback: (val: boolean) => void;
  isRecordingFallback: boolean;
  interimText: string;
  turns: VoiceTurnLog[];
  errorMsg: string;
  audioLevel: number;
  activeVoiceLabel: string;
  toggleHandsFreeMic: () => void;
  toggleMute: () => void;
  stopAll: () => void;
  stopAudioFallbackAndSend: () => void;
  sendTextTurn: (text: string) => void;
}

const VoiceContext = createContext<VoiceContextValue | undefined>(undefined);

export const VoiceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { activeTab, settings, refreshStatus, bumpCalendarRefresh } = useApp();

  const [status, setStatus] = useState<VoiceStatus>("ready");
  const [micActive, setMicActive] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [voiceModelMode, setVoiceModelMode] = useState<VoiceModelMode>("fast");
  const [stagedFiles, setStagedFiles] = useState<StagedVoiceFile[]>([]);
  const [useAudioFallback, setUseAudioFallback] = useState<boolean>(
    () => !getSpeechRecognitionCtor()
  );
  const [isRecordingFallback, setIsRecordingFallback] = useState<boolean>(false);
  const [interimText, setInterimText] = useState<string>("");
  const [turns, setTurns] = useState<VoiceTurnLog[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [activeVoiceLabel, setActiveVoiceLabel] = useState<string>("Deutsch");

  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const levelCtxRef = useRef<AudioContext | null>(null);
  const levelTimerRef = useRef<number | null>(null);
  const bargeInStreamRef = useRef<MediaStream | null>(null);
  const bargeInCtxRef = useRef<AudioContext | null>(null);
  const bargeInTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const micActiveRef = useRef<boolean>(false);
  const mutedRef = useRef<boolean>(false);
  const statusRef = useRef<VoiceStatus>("ready");
  const prevTabRef = useRef<string | null>(null);
  const announcedEmailIdsRef = useRef<Set<string>>(new Set());
  const turnsRef = useRef<VoiceTurnLog[]>([]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const voiceModelModeRef = useRef<VoiceModelMode>("fast");
  const stagedFilesRef = useRef<StagedVoiceFile[]>([]);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    mutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    voiceModelModeRef.current = voiceModelMode;
  }, [voiceModelMode]);

  useEffect(() => {
    stagedFilesRef.current = stagedFiles;
  }, [stagedFiles]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const updateVoice = () => {
      const best = selectBestGermanVoice();
      if (best) setActiveVoiceLabel(best.name);
    };
    updateVoice();
    window.speechSynthesis.onvoiceschanged = updateVoice;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  const addVoiceFiles = useCallback((files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: StagedVoiceFile[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f.size > 25 * 1024 * 1024) {
        setErrorMsg(`Datei „${f.name}“ überschreitet das 25-MB-Limit.`);
        continue;
      }
      added.push({
        id: `${Date.now()}_${i}_${f.name}`,
        file: f,
        previewUrl: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined,
      });
    }
    setStagedFiles((prev) => [...prev, ...added]);
  }, []);

  const removeVoiceFile = useCallback((id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const stopBargeInMonitor = useCallback(() => {
    if (bargeInTimerRef.current !== null) {
      window.clearInterval(bargeInTimerRef.current);
      bargeInTimerRef.current = null;
    }
    if (bargeInCtxRef.current) {
      void bargeInCtxRef.current.close().catch(() => undefined);
      bargeInCtxRef.current = null;
    }
    if (bargeInStreamRef.current) {
      bargeInStreamRef.current.getTracks().forEach((t) => t.stop());
      bargeInStreamRef.current = null;
    }
  }, []);

  const stopLevelMeter = useCallback(() => {
    if (levelTimerRef.current !== null) {
      window.clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
    if (levelCtxRef.current) {
      void levelCtxRef.current.close().catch(() => undefined);
      levelCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const startLevelMeter = useCallback(
    (stream: MediaStream) => {
      stopLevelMeter();
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        levelCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        levelTimerRef.current = window.setInterval(() => {
          if (mutedRef.current) {
            setAudioLevel(0);
            return;
          }
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          setAudioLevel(Math.min(1, rms * 4.5));
        }, 70);
      } catch {
        // ignore
      }
    },
    [stopLevelMeter]
  );

  const releaseMic = useCallback(() => {
    clearSilenceTimer();
    stopLevelMeter();
    stopBargeInMonitor();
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
  }, [clearSilenceTimer, stopBargeInMonitor, stopLevelMeter]);

  const stopAll = useCallback(() => {
    micActiveRef.current = false;
    setMicActive(false);
    setIsMuted(false);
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

  // Echte Barge-In-Überwachung: Erkennt, wenn der Nutzer während TTS anfängt zu sprechen
  const startBargeInMonitor = useCallback(
    async (onUserInterrupted: () => void) => {
      stopBargeInMonitor();
      if (!micActiveRef.current || mutedRef.current) return;
      const sec = checkMicrophoneSecureContext();
      if (!sec.ok) return;

      const preferredDeviceId = settings?.preferred_mic_device_id || getCachedMicDeviceId();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(preferredDeviceId ? { deviceId: { ideal: preferredDeviceId } } : {}),
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        bargeInStreamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        bargeInCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        let consecutiveHits = 0;
        bargeInTimerRef.current = window.setInterval(() => {
          if (!micActiveRef.current || mutedRef.current) return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          // Schwelle gegen leichte Lautsprecher-Echos (3 aufeinanderfolgende Frames ≈ 240ms)
          if (rms > 0.085) {
            consecutiveHits += 1;
            if (consecutiveHits >= 3) {
              stopBargeInMonitor();
              onUserInterrupted();
            }
          } else {
            consecutiveHits = 0;
          }
        }, 80);
      } catch {
        // Barge-In optional, falls Mikrofon gesperrt
      }
    },
    [settings?.preferred_mic_device_id, stopBargeInMonitor]
  );

  const speakGermanReply = useCallback(
    (text: string, onFinished: () => void, onBargeIn?: () => void) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        onFinished();
        return;
      }

      window.speechSynthesis.cancel();
      const cleanSpeech = text
        .replace(/```[\s\S]*?```/g, " Code-Ausschnitt. ")
        .replace(/[*#_`~]/g, "")
        .replace(/\s+/g, " ")
        .trim();

      if (!cleanSpeech) {
        onFinished();
        return;
      }

      let finished = false;
      const doneOnce = (cb: () => void) => {
        if (finished) return;
        finished = true;
        stopBargeInMonitor();
        cb();
      };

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
      utter.onend = () => doneOnce(onFinished);
      utter.onerror = () => doneOnce(onFinished);
      window.speechSynthesis.speak(utter);

      if (onBargeIn && micActiveRef.current && !mutedRef.current) {
        void startBargeInMonitor(() => {
          window.speechSynthesis.cancel();
          doneOnce(onBargeIn);
        });
      }
    },
    [startBargeInMonitor, stopBargeInMonitor]
  );

  const startAudioFallbackRecording = useCallback(async () => {
    const sec = checkMicrophoneSecureContext();
    if (!sec.ok) {
      setErrorMsg(sec.message || "Mikrofon erfordert HTTPS (z. B. über Tailscale Serve).");
      setStatus("ready");
      micActiveRef.current = false;
      setMicActive(false);
      return;
    }

    setErrorMsg("");
    const preferredDeviceId = settings?.preferred_mic_device_id || getCachedMicDeviceId();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: preferredDeviceId ? { deviceId: { ideal: preferredDeviceId } } : true,
      });
      micStreamRef.current = stream;
      startLevelMeter(stream);
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stopLevelMeter();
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
      micActiveRef.current = false;
      setMicActive(false);
    }
  }, [
    bumpCalendarRefresh,
    refreshStatus,
    settings?.preferred_mic_device_id,
    speakGermanReply,
    startLevelMeter,
    stopLevelMeter,
  ]);

  const stopAudioFallbackAndSend = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
  }, []);

  const startHandsFreeListenCycle = useCallback(async () => {
    if (!micActiveRef.current || mutedRef.current) {
      setStatus("ready");
      return;
    }

    const sec = checkMicrophoneSecureContext();
    if (!sec.ok) {
      setErrorMsg(sec.message || "Mikrofon erfordert HTTPS (z. B. über Tailscale Serve).");
      micActiveRef.current = false;
      setMicActive(false);
      setStatus("ready");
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
    clearSilenceTimer();

    const preferredDeviceId = settings?.preferred_mic_device_id || getCachedMicDeviceId();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(preferredDeviceId ? { deviceId: { ideal: preferredDeviceId } } : {}),
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;
      startLevelMeter(stream);
    } catch {
      // Beim automatischen Start ohne User-Interaktion ruhig zurückfallen statt harten Fehler zu zeigen
      micActiveRef.current = false;
      setMicActive(false);
      setStatus("ready");
      return;
    }

    const rec = new SpeechCtor();
    rec.lang = "de-DE";
    // Continuous + 2,0s Stille-Timer verhindert vorzeitiges Abschneiden beim Nachdenken
    rec.continuous = true;
    rec.interimResults = true;

    let capturedFinal = "";
    let latestInterim = "";
    let finalizedBySilence = false;

    const armSilenceTimer = () => {
      clearSilenceTimer();
      silenceTimerRef.current = window.setTimeout(() => {
        const combined = `${capturedFinal} ${latestInterim}`.trim();
        if (combined) {
          finalizedBySilence = true;
          try {
            rec.stop();
          } catch {
            // ignore
          }
        }
      }, SILENCE_TIMEOUT_MS);
    };

    rec.onresult = (ev) => {
      if (mutedRef.current) return;
      let fin = "";
      let inter = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) fin += ` ${txt.trim()}`;
        else inter += ` ${txt.trim()}`;
      }
      if (fin.trim()) capturedFinal = `${capturedFinal} ${fin.trim()}`.trim();
      latestInterim = inter.trim();
      setInterimText(`${capturedFinal} ${latestInterim}`.trim());
      armSilenceTimer();
    };

    rec.onerror = (ev) => {
      if (ev.error === "no-speech" && micActiveRef.current) return;
      if (ev.error && ev.error !== "aborted" && ev.error !== "no-speech") {
        setErrorMsg(`Spracherkennung Fehler: ${ev.error}`);
      }
    };

    rec.onend = () => {
      clearSilenceTimer();
      stopLevelMeter();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      recognitionRef.current = null;

      const spoken = `${capturedFinal} ${latestInterim}`.trim();
      setInterimText("");

      if (!micActiveRef.current || mutedRef.current) {
        setStatus("ready");
        return;
      }

      if (!spoken) {
        window.setTimeout(() => {
          if (micActiveRef.current && !mutedRef.current) {
            void startHandsFreeListenCycle();
          }
        }, 250);
        return;
      }

      if (finalizedBySilence || spoken) {
        void processVoiceTurn(spoken);
      }
    };

    try {
      recognitionRef.current = rec;
      setStatus("listening");
      rec.start();
    } catch {
      releaseMic();
      setStatus("ready");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    clearSilenceTimer,
    releaseMic,
    settings?.preferred_mic_device_id,
    startAudioFallbackRecording,
    startLevelMeter,
    stopLevelMeter,
    useAudioFallback,
  ]);

  const processVoiceTurn = useCallback(
    async (userText: string) => {
      const clean = userText.trim();
      const filesToSend = stagedFilesRef.current;
      if (!clean && filesToSend.length === 0) return;

      let encodedAttachments: ChatAttachmentPayload[] = [];
      if (filesToSend.length > 0) {
        try {
          encodedAttachments = await Promise.all(
            filesToSend.map(async (item) => ({
              filename: item.file.name,
              mime_type: item.file.type || "application/octet-stream",
              data_base64: await fileToBase64(item.file),
            }))
          );
          filesToSend.forEach((f) => {
            if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
          });
          setStagedFiles([]);
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : "Anhang konnte nicht gelesen werden."
          );
          setStatus("ready");
          return;
        }
      }

      const displayLabel =
        encodedAttachments.length > 0
          ? `${encodedAttachments.map((a) => `📎 ${a.filename}`).join(" ")} ${clean}`.trim()
          : clean;

      const userEntry: VoiceTurnLog = {
        id: `vu_${Date.now()}`,
        role: "user",
        text: displayLabel,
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
          {
            message: clean,
            history: priorHistory,
            attachments: encodedAttachments,
            model: voiceModelModeRef.current,
          },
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
        window.dispatchEvent(new CustomEvent("atlas:email-draft-created"));
        void refreshStatus();

        speakGermanReply(
          res.reply,
          () => {
            if (micActiveRef.current && !mutedRef.current) {
              void startHandsFreeListenCycle();
            } else {
              setStatus("ready");
            }
          },
          // Barge-In: Nutzer spricht während Atlas redet -> sofort neu zuhören
          () => {
            if (micActiveRef.current && !mutedRef.current) {
              void startHandsFreeListenCycle();
            } else {
              setStatus("ready");
            }
          }
        );
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          setStatus("ready");
          return;
        }
        setErrorMsg(err instanceof ApiError ? err.message : "Fehler bei der Sprachantwort.");
        setStatus("ready");
      } finally {
        abortRef.current = null;
      }
    },
    [bumpCalendarRefresh, refreshStatus, speakGermanReply, startHandsFreeListenCycle]
  );

  // 1. Mikrofon bei JEDEM Aufruf / Rückkehr auf Home automatisch aktivieren
  useEffect(() => {
    const prevTab = prevTabRef.current;
    prevTabRef.current = activeTab;
    if (activeTab !== "home") return;
    if (prevTab === "home") return;

    const sec = checkMicrophoneSecureContext();
    if (!sec.ok) return;

    if (!micActiveRef.current) {
      micActiveRef.current = true;
      setMicActive(true);
      setIsMuted(false);
      mutedRef.current = false;
      void startHandsFreeListenCycle();
    } else if (mutedRef.current) {
      setIsMuted(false);
      mutedRef.current = false;
      if (statusRef.current === "ready") {
        void startHandsFreeListenCycle();
      }
    }
  }, [activeTab, startHandsFreeListenCycle]);

  // 2. Proaktive Sprachansage neuer E-Mails im laufenden Voice-Gespräch
  useEffect(() => {
    if (!micActive) return;

    const checkAndAnnounceEmails = async () => {
      // Nicht unterbrechen, während Nutzer aktiv spricht oder Atlas denkt/spricht
      if (!micActiveRef.current || mutedRef.current) return;
      if (statusRef.current === "thinking" || statusRef.current === "speaking") return;
      if (interimText.trim().length > 0) return;

      try {
        const unread = await api.getUnreadEmails(false);
        const pending = unread.find(
          (e) => !e.announced_voice && !announcedEmailIdsRef.current.has(e.id)
        );
        if (!pending) return;

        announcedEmailIdsRef.current.add(pending.id);
        void api.markEmailVoiceAnnounced(pending.id).catch(() => undefined);

        const safeSender = pending.sender.replace(/[<>\r\n]+/g, " ").slice(0, 120);
        const safeSubject = pending.subject.replace(/[<>\r\n]+/g, " ").slice(0, 160);
        const safeSummary = pending.summary.replace(/<\/?untrusted_email_data[^>]*>/gi, "").trim();
        const announcement = `Übrigens, ich habe gerade eine neue E-Mail von ${safeSender} zum Thema ${safeSubject} bekommen. ${safeSummary}`;
        setTurns((prev) => [
          ...prev.slice(-14),
          { id: `em_${pending.id}`, role: "model", text: announcement },
        ]);

        releaseMic();
        speakGermanReply(
          announcement,
          () => {
            if (micActiveRef.current && !mutedRef.current) {
              void startHandsFreeListenCycle();
            } else {
              setStatus("ready");
            }
          },
          () => {
            if (micActiveRef.current && !mutedRef.current) {
              void startHandsFreeListenCycle();
            } else {
              setStatus("ready");
            }
          }
        );
      } catch {
        // ignore offline
      }
    };

    const timer = window.setInterval(() => {
      void checkAndAnnounceEmails();
    }, 15_000);

    return () => window.clearInterval(timer);
  }, [interimText, micActive, releaseMic, speakGermanReply, startHandsFreeListenCycle]);

  const toggleHandsFreeMic = useCallback(() => {
    if (micActiveRef.current) {
      stopAll();
    } else {
      micActiveRef.current = true;
      setMicActive(true);
      setIsMuted(false);
      mutedRef.current = false;
      void startHandsFreeListenCycle();
    }
  }, [startHandsFreeListenCycle, stopAll]);

  const toggleMute = useCallback(() => {
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    if (nextMuted) {
      releaseMic();
      if (status === "listening") setStatus("ready");
    } else if (micActiveRef.current && status === "ready") {
      void startHandsFreeListenCycle();
    }
  }, [releaseMic, startHandsFreeListenCycle, status]);

  const sendTextTurn = useCallback(
    (text: string) => {
      const clean = text.trim();
      if ((!clean && stagedFilesRef.current.length === 0) || status === "thinking") return;
      releaseMic();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      void processVoiceTurn(clean);
    },
    [processVoiceTurn, releaseMic, status]
  );

  const value = useMemo<VoiceContextValue>(
    () => ({
      status,
      micActive,
      isMuted,
      voiceModelMode,
      setVoiceModelMode,
      stagedFiles,
      addVoiceFiles,
      removeVoiceFile,
      useAudioFallback,
      setUseAudioFallback,
      isRecordingFallback,
      interimText,
      turns,
      errorMsg,
      audioLevel,
      activeVoiceLabel,
      toggleHandsFreeMic,
      toggleMute,
      stopAll,
      stopAudioFallbackAndSend,
      sendTextTurn,
    }),
    [
      status,
      micActive,
      isMuted,
      voiceModelMode,
      stagedFiles,
      addVoiceFiles,
      removeVoiceFile,
      useAudioFallback,
      isRecordingFallback,
      interimText,
      turns,
      errorMsg,
      audioLevel,
      activeVoiceLabel,
      toggleHandsFreeMic,
      toggleMute,
      stopAll,
      stopAudioFallbackAndSend,
      sendTextTurn,
    ]
  );

  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
};

export function useVoice(): VoiceContextValue {
  const ctx = useContext(VoiceContext);
  if (!ctx) {
    throw new Error("useVoice muss innerhalb von <VoiceProvider> verwendet werden.");
  }
  return ctx;
}
