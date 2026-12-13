import React, { useState } from "react";
import { AlertTriangle, Loader2, Mic, Send, Square, Volume2 } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useVoice, type VoiceStatus } from "../../context/VoiceContext";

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
}> = ({ compact = false }) => {
  const { settings } = useApp();
  const {
    status,
    micActive,
    useAudioFallback,
    setUseAudioFallback,
    isRecordingFallback,
    interimText,
    turns,
    errorMsg,
    toggleHandsFreeMic,
    stopAll,
    stopAudioFallbackAndSend,
    sendTextTurn,
  } = useVoice();

  const [quickText, setQuickText] = useState<string>("");
  const assistantName = settings?.ai_name || "Atlas";
  const meta = STATUS_META[status];
  const isBusy = micActive || status !== "ready";

  const handleManualTextTurn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim() || status === "thinking") return;
    sendTextTurn(quickText);
    setQuickText("");
  };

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
                {assistantName} Voice
              </h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}>
                {meta.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              {status === "listening" && interimText
                ? `Erkannt: „${interimText}“`
                : "Sprachchat mit vollem Gedächtnis-, Kalender-, Drive- & Live-Web-Kontext."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
              onClick={toggleHandsFreeMic}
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
