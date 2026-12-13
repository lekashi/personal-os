import React from "react";
import { Home, Loader2, Mic, MicOff, Square, Volume2 } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useVoice } from "../../context/VoiceContext";

export const MiniVoiceBar: React.FC = () => {
  const { activeTab, setActiveTab, settings } = useApp();
  const { status, micActive, isMuted, interimText, toggleMute, stopAll } = useVoice();

  // Auf Home übernimmt die große Jarvis-Bubble; auf anderen Tabs nur anzeigen wenn Voice aktiv ist
  if (activeTab === "home") return null;
  if (!micActive && status === "ready") return null;

  const assistantName = settings?.ai_name || "Atlas";
  const statusText =
    status === "listening"
      ? isMuted
        ? "Stummgeschaltet"
        : interimText
        ? `„${interimText}“`
        : "Hört zu..."
      : status === "thinking"
      ? "Denkt nach..."
      : status === "speaking"
      ? "Spricht..."
      : isMuted
      ? "Stummgeschaltet"
      : "Aktiv (Hands-Free)";

  return (
    <div className="pointer-events-none fixed bottom-10 left-1/2 z-50 w-full max-w-xl -translate-x-1/2 px-3">
      <div className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl border border-indigo-500/40 bg-zinc-900/95 px-4 py-2.5 text-white shadow-2xl shadow-indigo-500/25 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setActiveTab("home")}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          title="Zurück zur Home-Ansicht"
        >
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              status === "listening"
                ? "animate-pulse bg-emerald-500 text-white"
                : status === "thinking"
                ? "bg-indigo-600 text-white"
                : status === "speaking"
                ? "animate-pulse bg-cyan-500 text-white"
                : "bg-zinc-800 text-indigo-400"
            }`}
          >
            {status === "thinking" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : status === "speaking" ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold text-white">{assistantName} Voice</div>
            <div className="truncate text-[11px] text-zinc-300">{statusText}</div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={toggleMute}
            title={isMuted ? "Mikrofon aktivieren" : "Mikrofon stummschalten"}
            className={`flex h-8 w-8 items-center justify-center rounded-xl transition ${
              isMuted
                ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
            }`}
          >
            {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={stopAll}
            title="Voice-Session beenden"
            className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-600 text-white transition hover:bg-rose-500"
          >
            <Square className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("home")}
            title="Zurück zu Home"
            className="flex h-8 items-center gap-1 rounded-xl bg-indigo-600 px-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
          >
            <Home className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Home</span>
          </button>
        </div>
      </div>
    </div>
  );
};
