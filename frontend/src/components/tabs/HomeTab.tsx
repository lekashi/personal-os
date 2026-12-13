import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  Brain,
  Calendar,
  Cloud,
  GraduationCap,
  LayoutDashboard,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { api } from "../../services/api";
import type { DailyBriefing } from "../../types";
import { RichContent } from "../common/RichContent";
import { VoiceAgentPanel } from "../voice/VoiceAgentPanel";

export const HomeTab: React.FC = () => {
  const {
    settings,
    systemStatus,
    setActiveTab,
    setActiveSubSection,
    requestNewCalendarEvent,
    startNewChat,
  } = useApp();

  const [briefing, setBriefing] = useState<DailyBriefing | null>(null);

  useEffect(() => {
    api
      .getTodayBriefing(false)
      .then((b) => setBriefing(b))
      .catch(() => undefined);
  }, []);

  const hour = new Date().getHours();
  const greeting =
    hour < 11 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend";

  const h = briefing?.highlights;

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-5xl space-y-6 pb-10">
        {/* Hero Kommandozentrale */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <Sparkles className="h-3.5 w-3.5" />
                Personal OS · {settings?.ai_name || "Atlas"} Aktiv
              </span>
              <h1 className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-zinc-100">
                {greeting}! {settings?.ai_name || "Atlas"} steht bereit.
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
                Alle Module aktiv: KI-Chat, Zwei-Ebenen-Kalender, Google Drive Sync, LectureFlow
                Studium, Gedächtnis & Gemini Live Voice.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startNewChat}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 sm:text-sm"
              >
                <MessageSquare className="h-4 w-4" />
                <span>Neuer Chat</span>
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

        {/* Direkt eingebetteter Atlas Live Voice-Agent */}
        <VoiceAgentPanel compact />

        {/* Schnell-Kacheln zu allen aktiven Arbeitsbereichen */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div
            onClick={() => setActiveTab("dashboard")}
            className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-400 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-500">
                <LayoutDashboard className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" />
            </div>
            <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-zinc-100">
              KI-Tages-Briefing
            </h2>
            <div className="mt-1.5 line-clamp-3 text-xs text-slate-500 dark:text-zinc-400">
              {briefing ? (
                <RichContent content={briefing.content_md.slice(0, 180) + "…"} />
              ) : (
                "Morgenzusammenfassung deiner heutigen Termine, Routinen & Klausurziele."
              )}
            </div>
          </div>

          <div
            onClick={() => {
              setActiveTab("studium");
              setActiveSubSection("default");
            }}
            className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-emerald-400 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <GraduationCap className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {h?.due_quiz_count ?? 0} Quiz fällig
              </span>
            </div>
            <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-zinc-100">
              LectureFlow & Studium
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Vorlesungs- & Skript-KI, Klausur-Countdowns ({h?.upcoming_exams?.length ?? 0} aktiv),
              90-Min.-Probeklausuren, S-Pen-Korrektur & KaTeX-Formelsammlung.
            </p>
          </div>

          <div
            onClick={() => setActiveTab("gedaechtnis")}
            className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-purple-400 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-500/15 text-purple-500">
                <Brain className="h-5 w-5" />
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  systemStatus?.gdrive_connected
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400"
                }`}
              >
                <Cloud className="h-3 w-3" />
                {systemStatus?.gdrive_connected ? "Drive aktiv" : "Lokal"}
              </span>
            </div>
            <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-zinc-100">
              Gedächtnis & Knowledge Graph
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Interaktiver Wissensgraph, persistente Fakten für Atlas & semantische KI-Suche über
              Notizen und Studien-Zusammenfassungen.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
