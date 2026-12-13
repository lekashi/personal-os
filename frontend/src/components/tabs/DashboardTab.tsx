import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Calendar,
  Check,
  Coins,
  Cpu,
  GraduationCap,
  Loader2,
  RefreshCw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import type { DailyBriefing } from "../../types";
import { RichContent } from "../common/RichContent";
import { VoiceAgentPanel } from "../voice/VoiceAgentPanel";

export const DashboardTab: React.FC = () => {
  const {
    settings,
    systemStatus,
    backendOnline,
    latencyMs,
    setActiveTab,
    setActiveSubSection,
    refreshStatus,
  } = useApp();

  const [briefing, setBriefing] = useState<DailyBriefing | null>(null);
  const [loadingBriefing, setLoadingBriefing] = useState<boolean>(true);
  const [regenerating, setRegenerating] = useState<boolean>(false);
  const [speakingTts, setSpeakingTts] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const loadBriefing = useCallback(async () => {
    setLoadingBriefing(true);
    try {
      const b = await api.getTodayBriefing(true);
      setBriefing(b);
      setErrorMsg("");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Briefing konnte nicht geladen werden.");
    } finally {
      setLoadingBriefing(false);
    }
  }, []);

  useEffect(() => {
    void loadBriefing();
  }, [loadBriefing]);

  const handleRegenerateBriefing = async () => {
    setRegenerating(true);
    setErrorMsg("");
    try {
      const fresh = await api.regenerateBriefing();
      setBriefing(fresh);
      await refreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Aktualisierung fehlgeschlagen.");
    } finally {
      setRegenerating(false);
    }
  };

  const handleReadAloud = () => {
    if (!("speechSynthesis" in window) || !briefing) return;
    if (speakingTts) {
      window.speechSynthesis.cancel();
      setSpeakingTts(false);
      return;
    }
    const plain = briefing.content_md.replace(/[#*_`~>-]/g, " ");
    const utter = new SpeechSynthesisUtterance(plain);
    utter.lang = "de-DE";
    utter.onend = () => setSpeakingTts(false);
    utter.onerror = () => setSpeakingTts(false);
    setSpeakingTts(true);
    window.speechSynthesis.speak(utter);
  };

  const handleToggleRoutine = async (routineId: string) => {
    try {
      await api.toggleCalendarEventComplete(routineId);
      await Promise.all([loadBriefing(), refreshStatus()]);
    } catch {
      // ignore
    }
  };

  const usage = systemStatus?.api_usage;
  const h = briefing?.highlights;

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-5xl space-y-6 pb-10">
        {/* Echtzeit Voice-Agent (Gemini Live API mit Stimme Puck) */}
        <VoiceAgentPanel onToolAction={() => void loadBriefing()} />

        {/* KI-Tages-Briefing von Atlas */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-zinc-800">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-500">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900 sm:text-lg dark:text-zinc-100">
                  {settings?.ai_name || "Atlas"} · KI-Tages-Briefing
                </h1>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {h?.weekday_de ? `${h.weekday_de}, ` : ""}
                  {briefing?.briefing_date || ""} · Gebündelt aus Kalender, Routinen & Studium
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {briefing && "speechSynthesis" in window && (
                <button
                  type="button"
                  onClick={handleReadAloud}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  <Volume2 className="h-3.5 w-3.5 text-indigo-500" />
                  <span>{speakingTts ? "Stopp" : "Vorlesen"}</span>
                </button>
              )}

              <button
                type="button"
                disabled={regenerating}
                onClick={() => void handleRegenerateBriefing()}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? "animate-spin" : ""}`} />
                <span>Briefing aktualisieren</span>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div className="mt-4">
            {loadingBriefing ? (
              <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                <span>{settings?.ai_name || "Atlas"} stellt dein Tages-Briefing zusammen…</span>
              </div>
            ) : briefing ? (
              <RichContent content={briefing.content_md} />
            ) : null}
          </div>
        </div>

        {/* Interaktive Tages-Karten: Heutige Routinen, Klausur-Countdowns & Quiz-Ziel */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* 1. Heutige Routinen & Termine */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                Heutige Routinen & Termine
              </h2>
              <Calendar className="h-4 w-4 text-emerald-500" />
            </div>

            <div className="mt-3 space-y-2">
              {(h?.routines_today || []).map((r) => (
                <div
                  key={r.id}
                  onClick={() => void handleToggleRoutine(r.id)}
                  className="flex cursor-pointer items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs transition hover:border-emerald-500/50"
                >
                  <div className={r.completed ? "line-through opacity-55" : ""}>
                    <span className="font-mono text-[11px] text-slate-500">{r.start_time}</span>{" "}
                    <strong className="text-slate-800 dark:text-zinc-200">{r.title}</strong>
                  </div>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-md border ${
                      r.completed
                        ? "border-emerald-500 bg-emerald-500 text-white"
                        : "border-slate-300 dark:border-zinc-700"
                    }`}
                  >
                    {r.completed && <Check className="h-3 w-3" />}
                  </span>
                </div>
              ))}

              {(h?.appointments_today || []).map((a, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 px-3 py-2 text-xs"
                >
                  <span className="font-mono text-[11px] text-slate-500">
                    {a.start_time}–{a.end_time}
                  </span>{" "}
                  <strong className="text-slate-800 dark:text-zinc-200">{a.title}</strong>
                </div>
              ))}

              {!(h?.routines_today?.length || h?.appointments_today?.length) && (
                <p className="py-4 text-center text-xs text-slate-400">
                  Heute keine Termine oder Routinen offen.
                </p>
              )}
            </div>
          </div>

          {/* 2. Nächste Klausur-Countdowns */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                Klausur-Countdowns
              </h2>
              <GraduationCap className="h-4 w-4 text-indigo-500" />
            </div>

            <div className="mt-3 space-y-2">
              {(h?.upcoming_exams || []).length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-400">
                  Keine anstehenden Klausuren eingetragen.
                </p>
              ) : (
                (h?.upcoming_exams || []).slice(0, 4).map((ex) => (
                  <div
                    key={ex.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950/60"
                  >
                    <div className="truncate pr-2">
                      <div className="truncate font-semibold text-slate-800 dark:text-zinc-200">
                        {ex.subject}
                      </div>
                      <div className="text-[11px] text-slate-400">{ex.exam_date}</div>
                    </div>
                    <span className="shrink-0 rounded-full bg-indigo-500/15 px-2.5 py-0.5 font-bold text-indigo-700 dark:text-indigo-300">
                      {ex.days_remaining} T.
                    </span>
                  </div>
                ))
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveTab("studium");
                  setActiveSubSection("exams");
                }}
                className="flex w-full items-center justify-center gap-1 pt-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                <span>Zum Klausur-Tracker</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* 3. Spaced-Repetition Lernziel & System-Telemetrie */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  Lernziel & System-Status
                </h2>
                <Cpu className="h-4 w-4 text-emerald-500" />
              </div>

              <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                <div className="font-bold text-amber-900 dark:text-amber-200">
                  Tägliches 3-Fragen-Quiz
                </div>
                <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                  {h?.due_quiz_count
                    ? `${h.due_quiz_count} Wiederholungs-Frage(n) heute fällig.`
                    : "Alle fälligen Karten für heute erledigt!"}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("studium");
                    setActiveSubSection("formulas");
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-500"
                >
                  <span>Quiz starten</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-zinc-800 dark:text-zinc-400">
              <span>
                Backend: <strong>{backendOnline ? `Online (${latencyMs ?? 1} ms)` : "Offline"}</strong>
              </span>
              <span className="flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                <Coins className="h-3 w-3" />
                ~{(usage?.month_cost_eur ?? 0).toLocaleString("de-DE", { maximumFractionDigits: 4 })} €
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
