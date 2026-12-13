import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Calendar,
  Clock,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Square,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useVoice } from "../../context/VoiceContext";
import { api } from "../../services/api";
import type { CalendarOccurrence } from "../../types";

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

export const HomeTab: React.FC = () => {
  const { settings, setActiveTab, setCalendarViewMode, calendarRefreshCounter } = useApp();
  const {
    status,
    micActive,
    isMuted,
    voiceModelMode,
    setVoiceModelMode,
    stagedFiles,
    addVoiceFiles,
    removeVoiceFile,
    isRecordingFallback,
    interimText,
    turns,
    errorMsg,
    audioLevel,
    toggleHandsFreeMic,
    toggleMute,
    stopAll,
    stopAudioFallbackAndSend,
    sendTextTurn,
  } = useVoice();

  const [todayEvents, setTodayEvents] = useState<CalendarOccurrence[]>([]);
  const [quickInput, setQuickInput] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const assistantName = settings?.ai_name || "Atlas";

  useEffect(() => {
    const today = getTodayIso();
    api
      .listCalendarEvents(today, today)
      .then((list) => setTodayEvents(list))
      .catch(() => undefined);
  }, [calendarRefreshCounter]);

  const statusLabel =
    status === "listening"
      ? isMuted
        ? "Stummgeschaltet"
        : "Hört zu..."
      : status === "thinking"
      ? "Denkt nach..."
      : status === "speaking"
      ? "Spricht..."
      : micActive
      ? "Hands-Free aktiv"
      : "Bereit";

  // Dynamische Farb- & Skalierungswerte für die Jarvis-Energiekugel
  const orbScale =
    status === "listening"
      ? 1 + audioLevel * 0.24
      : status === "speaking"
      ? 1.09
      : status === "thinking"
      ? 1.04
      : 1;

  const coreGradient =
    status === "listening"
      ? "from-emerald-400 via-cyan-500 to-indigo-600 shadow-[0_0_65px_rgba(16,185,129,0.55)]"
      : status === "thinking"
      ? "from-indigo-400 via-violet-500 to-fuchsia-600 shadow-[0_0_70px_rgba(129,140,248,0.65)]"
      : status === "speaking"
      ? "from-cyan-300 via-sky-500 to-indigo-600 shadow-[0_0_75px_rgba(56,189,248,0.65)]"
      : "from-sky-500 via-indigo-600 to-violet-700 shadow-[0_0_45px_rgba(79,70,229,0.4)]";

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickInput.trim() && stagedFiles.length === 0) return;
    sendTextTurn(quickInput);
    setQuickInput("");
  };

  const upcomingEvents = todayEvents.filter((ev) => !ev.completed);

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-slate-50 px-4 py-6 dark:bg-zinc-950">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-between gap-6">
        {/* Kopfbereich: Nur „Atlas Voice“ + Status + Schnell/Tief Modell-Umschalter */}
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-zinc-100">
            {assistantName} Voice
          </h1>
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
            {statusLabel}
            {status === "listening" && interimText ? ` · „${interimText}“` : ""}
          </p>

          {/* Modell-Umschalter: Schnell vs. Tief (Denken) */}
          <div className="mt-1 inline-flex items-center rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setVoiceModelMode("fast")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                voiceModelMode === "fast"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>Schnell</span>
            </button>
            <button
              type="button"
              onClick={() => setVoiceModelMode("deep")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                voiceModelMode === "deep"
                  ? "bg-violet-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <Brain className="h-3.5 w-3.5" />
              <span>Tief / Denken</span>
            </button>
          </div>
        </div>

        {/* Zentrale Jarvis-Style Voice-Bubble / Energiekugel */}
        <div className="flex flex-col items-center gap-6 py-2">
          <button
            type="button"
            onClick={isRecordingFallback ? stopAudioFallbackAndSend : toggleHandsFreeMic}
            title={
              micActive
                ? "Hands-Free Mikrofon ausschalten"
                : "Hands-Free Mikrofon einschalten"
            }
            className="group relative flex h-56 w-56 items-center justify-center focus:outline-none sm:h-64 sm:w-64"
          >
            {/* Äußerer rotierender HUD-Ring */}
            <div
              className={`absolute inset-0 rounded-full border border-cyan-400/35 transition-all duration-300 ${
                status === "thinking"
                  ? "animate-spin border-violet-400/70"
                  : status === "listening" || status === "speaking"
                  ? "animate-ping border-cyan-400/50"
                  : "border-indigo-500/25"
              }`}
              style={{ animationDuration: status === "thinking" ? "1.6s" : "2.8s" }}
            />

            {/* Zweiter gegenläufiger Energie-Ring */}
            <div
              className={`absolute inset-4 rounded-full border-2 border-dashed transition-all duration-300 ${
                status === "listening"
                  ? "animate-spin border-emerald-400/70"
                  : status === "speaking"
                  ? "animate-spin border-sky-400/80"
                  : status === "thinking"
                  ? "animate-spin border-fuchsia-400/75"
                  : "border-indigo-400/30"
              }`}
              style={{ animationDuration: status === "thinking" ? "2.4s" : "9s" }}
            />

            {/* Reaktive Jarvis-Energiekugel */}
            <div
              className={`relative flex h-36 w-36 items-center justify-center rounded-full bg-gradient-to-br transition-transform duration-150 sm:h-40 sm:w-40 ${coreGradient}`}
              style={{ transform: `scale(${orbScale})` }}
            >
              <div className="absolute inset-2 rounded-full bg-white/15 blur-md" />
              <div className="relative flex flex-col items-center text-white">
                {status === "thinking" ? (
                  <Loader2 className="h-10 w-10 animate-spin" />
                ) : status === "speaking" ? (
                  <Volume2 className="h-10 w-10 animate-pulse" />
                ) : isMuted ? (
                  <MicOff className="h-10 w-10 opacity-85" />
                ) : (
                  <Mic className="h-10 w-10" />
                )}
              </div>
            </div>
          </button>

          {/* Gut erreichbarer Mikrofon-Toggle (An/Aus) & Steuerungs-Buttons */}
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={toggleHandsFreeMic}
              className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-semibold text-white shadow-md transition ${
                micActive
                  ? "bg-emerald-600 shadow-emerald-500/25 hover:bg-emerald-500"
                  : "bg-indigo-600 shadow-indigo-500/25 hover:bg-indigo-500"
              }`}
            >
              {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              <span>{micActive ? "Mikrofon: AN (Hands-Free)" : "Mikrofon: AUS"}</span>
            </button>

            {micActive && (
              <button
                type="button"
                onClick={toggleMute}
                className={`flex items-center gap-1.5 rounded-2xl border px-4 py-2.5 text-xs font-semibold transition ${
                  isMuted
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                }`}
              >
                {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                <span>{isMuted ? "Stumm" : "Stummschalten"}</span>
              </button>
            )}

            {isRecordingFallback && (
              <button
                type="button"
                onClick={stopAudioFallbackAndSend}
                className="flex items-center gap-1.5 rounded-2xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-cyan-500"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Senden</span>
              </button>
            )}

            {(micActive || status !== "ready") && (
              <button
                type="button"
                onClick={stopAll}
                className="flex items-center gap-1.5 rounded-2xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Stopp</span>
              </button>
            )}
          </div>

          {errorMsg && (
            <div className="flex max-w-md items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Letzte Antwort / Schnelleingabe */}
          {turns.length > 0 && (
            <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white/90 px-4 py-3 text-xs shadow-sm dark:border-zinc-800 dark:bg-zinc-900/90">
              {turns.slice(-2).map((t) => (
                <p key={t.id} className="leading-relaxed">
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
                </p>
              ))}
            </div>
          )}

          {/* Kompaktes Datei-Anhang-Widget für den nächsten Voice-Prompt */}
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                addVoiceFiles(e.target.files);
                e.target.value = "";
              }}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400">
                <Paperclip className="h-3.5 w-3.5 text-indigo-500" />
                <span>
                  {stagedFiles.length > 0
                    ? `${stagedFiles.length} Datei(en) für die nächste Sprachfrage bereit`
                    : "Dateien für Atlas Voice anhängen (PDF, Bild, Text)"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex shrink-0 items-center gap-1 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-500/20 dark:text-indigo-300"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span>+ Datei</span>
              </button>
            </div>

            {stagedFiles.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {stagedFiles.map((sf) => (
                  <div
                    key={sf.id}
                    className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-1 pl-2 pr-1 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                  >
                    {sf.previewUrl ? (
                      <img
                        src={sf.previewUrl}
                        alt={sf.file.name}
                        className="h-5 w-5 rounded object-cover"
                      />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-indigo-500" />
                    )}
                    <span className="max-w-[150px] truncate font-medium text-slate-700 dark:text-zinc-200">
                      {sf.file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeVoiceFile(sf.id)}
                      className="rounded p-0.5 text-slate-400 hover:text-rose-500"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleQuickSubmit} className="mt-2.5 flex gap-2">
              <input
                type="text"
                value={quickInput}
                onChange={(e) => setQuickInput(e.target.value)}
                placeholder={`Oder tippe eine Frage an ${assistantName}…`}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
              />
              <button
                type="submit"
                disabled={(!quickInput.trim() && stagedFiles.length === 0) || status === "thinking"}
                className="flex items-center justify-center rounded-xl bg-indigo-600 px-3 py-1.5 text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>

        {/* Kompakte Übersicht: Heutige anstehende Termine */}
        <div className="w-full rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-zinc-800">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-indigo-500" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300">
                Heutige anstehende Termine ({upcomingEvents.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setCalendarViewMode("day");
                setActiveTab("kalender");
              }}
              className="flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              <span>Kalender</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {upcomingEvents.length === 0 ? (
              <p className="py-3 text-center text-xs text-slate-400 dark:text-zinc-500">
                Heute stehen keine weiteren Termine an.
              </p>
            ) : (
              upcomingEvents.slice(0, 5).map((ev) => (
                <div
                  key={`${ev.id}_${ev.date}`}
                  onClick={() => {
                    setCalendarViewMode("day");
                    setActiveTab("kalender");
                  }}
                  className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs transition hover:border-indigo-400 dark:border-zinc-800 dark:bg-zinc-950/60"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        ev.category === "local" ? "bg-emerald-500" : "bg-indigo-500"
                      }`}
                    />
                    <span className="truncate font-semibold text-slate-800 dark:text-zinc-200">
                      {ev.title}
                    </span>
                  </div>
                  <span className="ml-2 flex shrink-0 items-center gap-1 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                    <Clock className="h-3 w-3" />
                    {ev.start_time} – {ev.end_time}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
