import React from "react";
import {
  ArrowRight,
  Calendar,
  MessageSquare,
  Mic,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import { useApp } from "../../context/AppContext";

export const HomeTab: React.FC = () => {
  const {
    activeSubSection,
    settings,
    systemStatus,
    setActiveTab,
    requestNewCalendarEvent,
    startNewChat,
  } = useApp();

  const hour = new Date().getHours();
  const greeting =
    hour < 11 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend";

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Hero Begrüßung + Schnellzugriff auf Phase 1 */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <Sparkles className="h-3.5 w-3.5" />
                Personal OS · Phase 1 Aktiv
              </span>
              <h1 className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-zinc-100">
                {greeting}! {settings?.ai_name || "Atlas"} ist bereit.
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
                Dein zentrales Kommandozentrum für KI-Chat, Zwei-Ebenen-Kalender, Studium und Wissen.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startNewChat}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 sm:text-sm"
              >
                <MessageSquare className="h-4 w-4" />
                <span>Chat öffnen</span>
              </button>
              <button
                type="button"
                onClick={requestNewCalendarEvent}
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <Calendar className="h-4 w-4 text-emerald-500" />
                <span>Termin anlegen</span>
              </button>
            </div>
          </div>

          {systemStatus?.upcoming_today && (
            <div className="mt-4 flex items-center justify-between rounded-xl border border-indigo-500/25 bg-indigo-500/5 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-zinc-200">
                <span className="h-2 w-2 rounded-full bg-indigo-500" />
                <span>
                  {systemStatus.upcoming_is_now ? "Aktuell läuft:" : "Nächster Termin heute:"}{" "}
                  <strong>
                    {systemStatus.upcoming_today.start_time} – {systemStatus.upcoming_today.end_time} ·{" "}
                    {systemStatus.upcoming_today.title}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("kalender")}
                className="flex items-center gap-1 font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                <span>Kalender</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Vorbereitete Phase-2-Platzhalter-Karten */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm transition dark:bg-zinc-900 ${
              activeSubSection === "voice"
                ? "border-indigo-500 ring-1 ring-indigo-500/40"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-500">
                <Mic className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Voice-Agent
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Bidirektionaler Sprach-Assistent über die Gemini Live API mit konfigurierbarer Stimme
              (aktuell gewählt: <strong>{settings?.ai_voice || "Puck"}</strong>) und direktem
              Zugriff auf Termine & Erinnerungen.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm transition dark:bg-zinc-900 ${
              activeSubSection === "default"
                ? "border-indigo-500/50"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <Sun className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: KI-Tages-Briefing
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Automatische Morgenzusammenfassung deiner heutigen Vorlesungen, anstehenden
              Haushalts-Routinen und offenen Lernziele auf einen Blick.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm transition dark:bg-zinc-900 ${
              activeSubSection === "quick"
                ? "border-indigo-500 ring-1 ring-indigo-500/40"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-500/15 text-purple-500">
                <Settings className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                Bereit
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Modulare System-Basis
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Alle Einstellungen für KI-Name, Stimme und Google Drive OAuth sind bereits unter{" "}
              <button
                type="button"
                onClick={() => setActiveTab("einstellungen")}
                className="font-semibold text-indigo-600 underline dark:text-indigo-400"
              >
                Einstellungen
              </button>{" "}
              persistent angebunden.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
