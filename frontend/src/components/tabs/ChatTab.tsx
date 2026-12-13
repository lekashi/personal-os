import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Cloud,
  Cpu,
  EyeOff,
  FileText,
  HardDrive,
  Key,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import { localChatsStore } from "../../services/localChats";
import {
  type BrowserSpeechRecognitionInstance,
  getCachedMicDeviceId,
  getCachedMicEnabled,
  getSpeechRecognitionCtor,
} from "../../services/microphone";
import {
  DEFAULT_OLLAMA_MODELS,
  checkOllamaAvailable,
  streamOllamaChat,
} from "../../services/ollama";
import type {
  ChatAttachmentPayload,
  ChatMessageItem,
  GeminiModelInfo,
  StorageMode,
} from "../../types";
import { RichContent } from "../common/RichContent";

interface StagedAttachment {
  id: string;
  file: File;
  previewUrl?: string;
}

const FALLBACK_MODELS: GeminiModelInfo[] = [
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    badge: "Standard · Ultra-Schnell & Günstig",
    description: "Minimale Latenz und geringste Token-Kosten – Standard-Modell.",
    input_eur_per_1m: 0.092,
    output_eur_per_1m: 0.37,
  },
  {
    id: "gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    badge: "Schnell & Smart",
    description: "Optimale Balance aus Geschwindigkeit, Qualität und niedrigen Kosten.",
    input_eur_per_1m: 0.28,
    output_eur_per_1m: 2.3,
  },
  {
    id: "gemini-3.5-pro",
    label: "Gemini 3.5 Pro",
    badge: "Deep Reasoning",
    description: "Maximale Intelligenz für komplexe Analysen, Coding & Studium.",
    input_eur_per_1m: 1.15,
    output_eur_per_1m: 9.2,
  },
];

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

function formatSizeShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ChatTab: React.FC = () => {
  const {
    settings,
    systemStatus,
    setActiveTab,
    setActiveSubSection,
    chatStorageMode,
    setChatStorageMode,
    activeCloudChatId,
    setActiveCloudChatId,
    activeLocalChatId,
    setActiveLocalChatId,
    refreshCloudChats,
    refreshLocalChats,
    refreshStatus,
    bumpCalendarRefresh,
    incognitoResetCounter,
  } = useApp();

  const [models, setModels] = useState<GeminiModelInfo[]>(FALLBACK_MODELS);
  const [selectedModel, setSelectedModel] = useState<string>(
    settings?.default_gemini_model || "gemini-3.5-flash-lite"
  );
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState<string>("");
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<{ message: string; code?: string } | null>(
    null
  );

  // 4. Modus: Lokal (Geheim) via direktem lokalem Ollama (Zero-Cloud)
  const [ollamaStatus, setOllamaStatus] = useState<"idle" | "checking" | "available" | "locked">(
    "idle"
  );
  const [ollamaModels, setOllamaModels] = useState<string[]>(DEFAULT_OLLAMA_MODELS);
  const [selectedOllamaModel, setSelectedOllamaModel] = useState<string>(
    DEFAULT_OLLAMA_MODELS[0]
  );

  // Voice-to-Text Diktierfunktion State
  const [isDictating, setIsDictating] = useState<boolean>(false);
  const [interimTranscript, setInterimTranscript] = useState<string>("");
  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const micHoldStreamRef = useRef<MediaStream | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const skipNextCloudFetchRef = useRef<string | null>(null);

  const micEnabled =
    settings?.chat_mic_enabled !== undefined
      ? settings.chat_mic_enabled
      : getCachedMicEnabled();

  useEffect(() => {
    api
      .getGeminiModels()
      .then((list) => {
        if (list.length > 0) setModels(list);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (settings?.default_gemini_model && messages.length === 0) {
      setSelectedModel(settings.default_gemini_model);
    }
  }, [settings?.default_gemini_model, messages.length]);

  const probeLocalOllama = async () => {
    setOllamaStatus("checking");
    const res = await checkOllamaAvailable(2000);
    if (res.available) {
      setOllamaModels(res.models);
      setSelectedOllamaModel((prev) =>
        res.models.includes(prev) ? prev : res.models[0] || DEFAULT_OLLAMA_MODELS[0]
      );
      setOllamaStatus("available");
    } else {
      setOllamaStatus("locked");
    }
  };

  useEffect(() => {
    setErrorBanner(null);

    if (chatStorageMode === "secret_local") {
      setMessages([]);
      void probeLocalOllama();
      return;
    }

    if (chatStorageMode === "incognito") {
      setMessages([]);
      return;
    }

    if (chatStorageMode === "local") {
      if (!activeLocalChatId) {
        setMessages([]);
      } else {
        const localSession = localChatsStore.get(activeLocalChatId);
        setMessages(localSession?.messages || []);
        if (localSession?.model) setSelectedModel(localSession.model);
      }
      return;
    }

    if (!activeCloudChatId) {
      setMessages([]);
      return;
    }

    if (skipNextCloudFetchRef.current === activeCloudChatId) {
      skipNextCloudFetchRef.current = null;
      return;
    }

    let cancelled = false;
    setLoadingHistory(true);
    api
      .getCloudChat(activeCloudChatId)
      .then((detail) => {
        if (cancelled) return;
        setMessages(detail.messages);
        if (detail.model) setSelectedModel(detail.model);
      })
      .catch((err: ApiError) => {
        if (!cancelled) setErrorBanner({ message: err.message, code: err.code });
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [chatStorageMode, activeCloudChatId, activeLocalChatId, incognitoResetCounter]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  // Aufräumen beim Verlassen des Tabs
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      micHoldStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const geminiConfigured = systemStatus?.gemini_configured ?? true;

  const handleModeSwitch = (mode: StorageMode) => {
    if (isStreaming) return;
    setChatStorageMode(mode);
  };

  const handleClearIncognito = () => {
    if (isStreaming) return;
    setMessages([]);
    setErrorBanner(null);
  };

  const handleStopStream = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  // ==================== DATEI-ANHÄNGE (+) ====================
  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: StagedAttachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f.size > 25 * 1024 * 1024) {
        setErrorBanner({
          message: `Datei „${f.name}“ ist größer als 25 MB. Bitte wähle eine kleinere Datei.`,
        });
        continue;
      }
      const isImg = f.type.startsWith("image/");
      added.push({
        id: `${Date.now()}_${i}_${f.name}`,
        file: f,
        previewUrl: isImg ? URL.createObjectURL(f) : undefined,
      });
    }
    setStagedAttachments((prev) => [...prev, ...added]);
  };

  const removeAttachment = (id: string) => {
    setStagedAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  };

  // ==================== MIKROFON-DIKTIERFUNKTION (de-DE, MANUELLES ABSENDEN) ====================
  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    micHoldStreamRef.current?.getTracks().forEach((t) => t.stop());
    micHoldStreamRef.current = null;
    setIsDictating(false);
    setInterimTranscript("");
  };

  const toggleDictation = async () => {
    if (isDictating) {
      stopDictation();
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      setErrorBanner({
        message:
          "Dein Browser unterstützt keine integrierte Spracherkennung (Web Speech API). Bitte nutze Chrome, Edge oder Samsung Internet.",
      });
      return;
    }

    setErrorBanner(null);

    // Gewähltes Mikrofon-Gerät aus Einstellungen aktivieren (fordert ggf. Berechtigung an)
    const preferredDeviceId =
      settings?.preferred_mic_device_id || getCachedMicDeviceId();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: preferredDeviceId ? { deviceId: { ideal: preferredDeviceId } } : true,
      });
      micHoldStreamRef.current = stream;
    } catch {
      setErrorBanner({
        message:
          "Mikrofon-Berechtigung fehlt oder blockiert. Prüfe ‚Einstellungen → Mikrofon & Sprache‘.",
      });
      return;
    }

    const rec = new SpeechCtor();
    rec.lang = "de-DE";
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (ev) => {
      let finalChunk = "";
      let interimChunk = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          finalChunk += txt;
        } else {
          interimChunk += txt;
        }
      }
      if (finalChunk.trim()) {
        setInput((prev) => {
          const spacer = prev.trim().length > 0 && !prev.endsWith(" ") ? " " : "";
          return `${prev}${spacer}${finalChunk.trim()}`;
        });
      }
      setInterimTranscript(interimChunk.trim());
    };

    rec.onerror = (ev) => {
      if (ev.error && ev.error !== "aborted" && ev.error !== "no-speech") {
        setErrorBanner({
          message: `Spracherkennung meldete einen Fehler (${ev.error}).`,
        });
      }
      stopDictation();
    };

    rec.onend = () => {
      micHoldStreamRef.current?.getTracks().forEach((t) => t.stop());
      micHoldStreamRef.current = null;
      setIsDictating(false);
      setInterimTranscript("");
    };

    try {
      recognitionRef.current = rec;
      rec.start();
      setIsDictating(true);
    } catch {
      stopDictation();
    }
  };

  const handleSend = async (customPrompt?: string) => {
    if (isDictating) stopDictation();

    const promptText = (customPrompt ?? input).trim();
    const filesToSend = customPrompt ? [] : stagedAttachments;
    if ((!promptText && filesToSend.length === 0) || isStreaming) return;

    setErrorBanner(null);
    setInput("");

    let encodedAttachments: ChatAttachmentPayload[] = [];
    try {
      encodedAttachments = await Promise.all(
        filesToSend.map(async (item) => ({
          filename: item.file.name,
          mime_type: item.file.type || "application/octet-stream",
          data_base64: await fileToBase64(item.file),
        }))
      );
    } catch (err) {
      setErrorBanner({
        message: err instanceof Error ? err.message : "Anhang konnte nicht gelesen werden.",
      });
      setInput(promptText);
      return;
    }

    // Preview-URLs freigeben und Chips leeren
    filesToSend.forEach((a) => {
      if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    });
    if (!customPrompt) setStagedAttachments([]);

    const attachmentLabel =
      encodedAttachments.length > 0
        ? `${encodedAttachments.map((a) => `📎 ${a.filename}`).join("  ")}${
            promptText ? "\n\n" : ""
          }`
        : "";
    const displayUserContent = `${attachmentLabel}${promptText}`.trim();

    const nowIso = new Date().toISOString();
    const tempUserId = `u_${Date.now()}`;
    const tempModelId = `m_${Date.now() + 1}`;

    const priorHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsg: ChatMessageItem = {
      id: tempUserId,
      role: "user",
      content: displayUserContent,
      model: selectedModel,
      created_at: nowIso,
    };

    const assistantPlaceholder: ChatMessageItem = {
      id: tempModelId,
      role: "model",
      content: "",
      model: selectedModel,
      created_at: nowIso,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    let streamedText = "";

    // ==================== ZERO-CLOUD MODUS: LOKAL (GEHEIM) VIA OLLAMA ====================
    if (chatStorageMode === "secret_local") {
      try {
        const ollamaHistory = [
          ...priorHistory.map((h) => ({
            role: (h.role === "user" ? "user" : "assistant") as "user" | "assistant",
            content: h.content,
          })),
          { role: "user" as const, content: promptText },
        ];
        await streamOllamaChat(
          selectedOllamaModel,
          ollamaHistory,
          (delta) => {
            streamedText += delta;
            const snapshot = streamedText;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempModelId
                  ? { ...m, content: snapshot, model: selectedOllamaModel }
                  : m
              )
            );
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          setErrorBanner({
            message:
              err instanceof Error
                ? err.message
                : "Lokale Ollama-Instanz (localhost:11434) nicht erreichbar.",
          });
          if (!streamedText) {
            setMessages((prev) => prev.filter((m) => m.id !== tempModelId));
            setInput(promptText);
          }
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
      return;
    }

    try {
      await api.streamChatMessage(
        {
          message: promptText,
          model: selectedModel,
          storage_mode: chatStorageMode,
          chat_id: chatStorageMode === "cloud" ? activeCloudChatId : null,
          history: chatStorageMode === "cloud" ? [] : priorHistory,
          attachments: encodedAttachments,
        },
        {
          onSession: (newChatId) => {
            if (chatStorageMode === "cloud" && !activeCloudChatId) {
              skipNextCloudFetchRef.current = newChatId;
              setActiveCloudChatId(newChatId);
            }
          },
          onCalendarUpdated: () => {
            bumpCalendarRefresh();
          },
          onDelta: (delta) => {
            streamedText += delta;
            const snapshot = streamedText;
            setMessages((prev) =>
              prev.map((m) => (m.id === tempModelId ? { ...m, content: snapshot } : m))
            );
          },
          onDone: (meta) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id === tempUserId) {
                  return { ...m, input_tokens: meta.input_tokens };
                }
                if (m.id === tempModelId) {
                  return {
                    ...m,
                    content: streamedText || m.content,
                    output_tokens: meta.output_tokens,
                  };
                }
                return m;
              })
            );

            if (chatStorageMode === "local") {
              const targetLocalId = activeLocalChatId || "";
              const savedSession = localChatsStore.appendMessages(
                targetLocalId,
                selectedModel,
                [
                  {
                    role: "user",
                    content: displayUserContent,
                    model: selectedModel,
                    input_tokens: meta.input_tokens,
                  },
                  {
                    role: "model",
                    content: streamedText,
                    model: selectedModel,
                    output_tokens: meta.output_tokens,
                  },
                ]
              );
              if (!activeLocalChatId) {
                setActiveLocalChatId(savedSession.id);
              }
              refreshLocalChats();
            }

            if (meta.calendar_updated) {
              bumpCalendarRefresh();
            }
            if (chatStorageMode === "cloud") {
              void refreshCloudChats();
            }
            void refreshStatus();
          },
        },
        controller.signal
      );
    } catch (err) {
      const apiErr =
        err instanceof ApiError
          ? err
          : new ApiError("Unbekannter Fehler bei der Anfrage.");
      setErrorBanner({ message: apiErr.message, code: apiErr.code });
      if (!streamedText) {
        setMessages((prev) => prev.filter((m) => m.id !== tempModelId));
        setInput(promptText);
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const activeModelInfo = models.find((m) => m.id === selectedModel) || models[0];

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-zinc-950">
      {/* Obere Chat-Steuerleiste: Modell-Dropdown & 3 Speicher-Modi */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex items-center gap-2">
          <label
            htmlFor="gemini-model-select"
            className="hidden text-xs font-medium text-slate-500 sm:inline dark:text-zinc-400"
          >
            {chatStorageMode === "secret_local" ? "Ollama:" : "Modell:"}
          </label>
          {chatStorageMode === "secret_local" ? (
            <select
              id="gemini-model-select"
              value={selectedOllamaModel}
              onChange={(e) => setSelectedOllamaModel(e.target.value)}
              disabled={isStreaming || ollamaStatus !== "available"}
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-900 outline-none sm:text-sm dark:text-rose-200"
            >
              {ollamaModels.map((om) => (
                <option key={om} value={om}>
                  {om} (Lokal PC-GPU)
                </option>
              ))}
            </select>
          ) : (
            <select
              id="gemini-model-select"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              disabled={isStreaming}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 outline-none transition focus:border-indigo-500 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.badge})
                </option>
              ))}
            </select>
          )}
          {chatStorageMode !== "secret_local" && activeModelInfo && (
            <span className="hidden rounded-lg bg-indigo-500/10 px-2 py-1 text-[11px] font-medium text-indigo-600 xl:inline-block dark:text-indigo-400">
              In {activeModelInfo.input_eur_per_1m} € · Out {activeModelInfo.output_eur_per_1m} € / 1M
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-zinc-800 dark:bg-zinc-800/80">
            <button
              type="button"
              onClick={() => handleModeSwitch("cloud")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                chatStorageMode === "cloud"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>Cloud-Chat</span>
            </button>

            <button
              type="button"
              onClick={() => handleModeSwitch("local")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                chatStorageMode === "local"
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>Lokaler Chat</span>
            </button>

            <button
              type="button"
              onClick={() => handleModeSwitch("incognito")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                chatStorageMode === "incognito"
                  ? "bg-amber-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" />
              <span>Nicht speichern</span>
            </button>

            <button
              type="button"
              onClick={() => handleModeSwitch("secret_local")}
              title="100 % Offline über lokale PC-GPU (Ollama localhost:11434), keine Speicherung"
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                chatStorageMode === "secret_local"
                  ? "bg-rose-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Lokal (Geheim)</span>
            </button>
          </div>

          {(chatStorageMode === "incognito" || chatStorageMode === "secret_local") &&
            messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearIncognito}
              className="flex items-center gap-1 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Verwerfen</span>
            </button>
          )}
        </div>
      </div>

      {!geminiConfigured && (
        <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <Key className="h-4 w-4 shrink-0 text-amber-500" />
            <span>
              <strong>Kein Gemini API Key hinterlegt:</strong> Bitte speichere deinen Google Gemini
              API Key in den Einstellungen.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveTab("einstellungen");
              setActiveSubSection("api");
            }}
            className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-500"
          >
            Zu API & Dienste
          </button>
        </div>
      )}

      {errorBanner && (
        <div className="mx-4 mt-3 flex items-start justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-900 dark:text-rose-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            <div>
              <p className="font-semibold">Hinweis</p>
              <p className="mt-0.5 opacity-90">{errorBanner.message}</p>
              {(errorBanner.code === "MISSING_API_KEY" ||
                errorBanner.code === "INVALID_API_KEY") && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("einstellungen");
                    setActiveSubSection("api");
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  <Key className="h-3.5 w-3.5" />
                  <span>API Key jetzt prüfen</span>
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="rounded-lg p-1 text-rose-500 hover:bg-rose-500/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Nachrichten-Verlauf ODER Geräte-Sperre für Lokal (Geheim) */}
      {chatStorageMode === "secret_local" && ollamaStatus !== "available" ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md rounded-2xl border border-rose-500/35 bg-white p-6 shadow-sm dark:bg-zinc-900">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-500">
              {ollamaStatus === "checking" ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : (
                <Lock className="h-6 w-6" />
              )}
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              {ollamaStatus === "checking"
                ? "Prüfe lokale PC-KI (Ollama)…"
                : "Lokal (Geheim) gesperrt"}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
              {ollamaStatus === "checking"
                ? "Verbinde mit http://localhost:11434/api/tags (Timeout 2s)…"
                : "Dieser Modus ist nur lokal auf deinem PC verfügbar (lokale KI nicht erreichbar)."}
            </p>
            {ollamaStatus === "locked" && (
              <button
                type="button"
                onClick={() => void probeLocalOllama()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Erneut prüfen</span>
              </button>
            )}
          </div>
        </div>
      ) : (
      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto max-w-3xl space-y-4">
          {loadingHistory ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500 dark:text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
              <span>Lade Konversation…</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div
                className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl shadow-sm ${
                  chatStorageMode === "cloud"
                    ? "bg-indigo-500/15 text-indigo-500"
                    : chatStorageMode === "local"
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-amber-500/15 text-amber-500"
                }`}
              >
                {chatStorageMode === "cloud" ? (
                  <Sparkles className="h-7 w-7" />
                ) : chatStorageMode === "local" ? (
                  <HardDrive className="h-7 w-7" />
                ) : (
                  <EyeOff className="h-7 w-7" />
                )}
              </div>

              <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                {settings?.ai_name || "Atlas"} ·{" "}
                {chatStorageMode === "cloud"
                  ? "Cloud-Chat mit Auto-Gedächtnis"
                  : chatStorageMode === "local"
                  ? "Lokaler Geräte-Chat"
                  : "Inkognito-Modus (Nicht speichern)"}
              </h2>

              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 sm:text-sm dark:text-zinc-400">
                Nutze <strong>+</strong> links für PDFs, Fotos, Audio & Code-Dateien oder das{" "}
                <strong>Mikrofon</strong> rechts zum Diktieren (de-DE).
              </p>

              <div className="mt-6 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  "Strukturiere meinen heutigen Lern- und Arbeitsplan",
                  "Merk dir, dass ich dieses Semester intensiv für meine Klausuren lerne",
                  "Analysiere eine angehängte PDF-Datei oder ein Foto",
                  "Fasse mir die wichtigsten Konzepte eines Themas zusammen",
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void handleSend(suggestion)}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-indigo-500/50 dark:hover:bg-zinc-800/80"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[80%] ${
                      isUser
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-200 bg-white text-slate-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                    }`}
                  >
                    {!isUser && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                        <Cpu className="h-3.5 w-3.5" />
                        <span>{settings?.ai_name || "Atlas"}</span>
                        {msg.model && (
                          <span className="font-normal text-slate-400 dark:text-zinc-500">
                            · {msg.model}
                          </span>
                        )}
                      </div>
                    )}

                    {msg.content ? (
                      isUser ? (
                        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                          {msg.content}
                        </div>
                      ) : (
                        <RichContent content={msg.content} />
                      )
                    ) : (
                      <div className="flex items-center gap-2 py-1 text-xs text-slate-400 dark:text-zinc-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                        <span>Denkt nach…</span>
                      </div>
                    )}

                    {msg.input_tokens || msg.output_tokens ? (
                      <div
                        className={`mt-2 text-right text-[10px] ${
                          isUser
                            ? "text-indigo-200"
                            : "text-slate-400 dark:text-zinc-500"
                        }`}
                      >
                        {isUser && msg.input_tokens
                          ? `${msg.input_tokens.toLocaleString("de-DE")} Input-Tokens`
                          : null}
                        {!isUser && msg.output_tokens
                          ? `${msg.output_tokens.toLocaleString("de-DE")} Output-Tokens`
                          : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>
      )}

      {/* Eingabebereich unten: Vorschau-Chips + Links (+) Anhänge | Textfeld | Rechts Mikrofon & Senden */}
      {!(chatStorageMode === "secret_local" && ollamaStatus !== "available") && (
      <div className="border-t border-slate-200 bg-white p-3 sm:px-4 dark:border-zinc-800 dark:bg-zinc-900/90">
        <div className="mx-auto max-w-3xl space-y-2">
          {/* Ausgewählte Datei-Anhänge als Chips über dem Eingabefeld */}
          {stagedAttachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {stagedAttachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 py-1 pl-2 pr-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.file.name}
                      className="h-6 w-6 rounded object-cover"
                    />
                  ) : (
                    <FileText className="h-4 w-4 text-indigo-500" />
                  )}
                  <div className="max-w-[160px] truncate font-medium text-slate-700 dark:text-zinc-200">
                    {att.file.name}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {formatSizeShort(att.file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    title="Anhang entfernen"
                    className="rounded-lg p-0.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Live-Diktat Zwischenanzeige */}
          {isDictating && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
              <span className="font-semibold">Diktierfunktion aktiv (de-DE)</span>
              {interimTranscript && (
                <span className="truncate italic opacity-85">„{interimTranscript}…“</span>
              )}
              <span className="ml-auto text-[11px] opacity-80">
                Klicke erneut aufs Mikrofon zum Stoppen
              </span>
            </div>
          )}

          <div className="flex items-end gap-2">
            {/* Verstecktes Datei-Input für beliebige Anhänge */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = "";
              }}
            />

            {/* Ganz links: +-Button für Datei-Anhänge (PDF, Foto, Audio, Text/Code) */}
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => fileInputRef.current?.click()}
              title="Dateien anhängen (PDF, Fotos, Audio, Code/Text)"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-600 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-indigo-500 dark:hover:text-indigo-400"
            >
              {stagedAttachments.length > 0 ? (
                <Paperclip className="h-5 w-5 text-indigo-500" />
              ) : (
                <Plus className="h-5 w-5" />
              )}
            </button>

            <div className="relative flex-1">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={`Nachricht an ${settings?.ai_name || "Atlas"} (${selectedModel})…`}
                className="max-h-36 min-h-[44px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white dark:border-zinc-700 dark:bg-zinc-800/90 dark:text-zinc-100 dark:focus:border-indigo-500 dark:focus:bg-zinc-800"
              />
            </div>

            {/* Rechts neben Senden: Mikrofon-Diktierbutton (Start/Stopp, manuelles Absenden) */}
            {micEnabled && (
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => void toggleDictation()}
                title={
                  isDictating
                    ? "Diktat stoppen (Text bleibt zum Prüfen im Eingabefeld)"
                    : "Spracheingabe starten (de-DE, wird ins Textfeld diktiert)"
                }
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition disabled:opacity-50 ${
                  isDictating
                    ? "animate-pulse border-rose-500 bg-rose-600 text-white shadow-md shadow-rose-500/30"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-indigo-500 dark:hover:text-indigo-400"
                }`}
              >
                {isDictating ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={handleStopStream}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-500"
              >
                <X className="h-4 w-4" />
                <span>Stopp</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!input.trim() && stagedAttachments.length === 0}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Senden</span>
              </button>
            )}
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
