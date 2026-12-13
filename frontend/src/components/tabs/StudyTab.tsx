import React from "react";
import { BookOpen, GraduationCap, Layers, Sparkles } from "lucide-react";
import { useApp } from "../../context/AppContext";

export const StudyTab: React.FC = () => {
  const { activeSubSection } = useApp();

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <GraduationCap className="h-3.5 w-3.5" />
              Studium & Hörsaal-Integration
            </span>
            <h1 className="mt-2 text-xl font-bold text-slate-900 dark:text-zinc-100">
              Studium Workspace (Vorbereitet für Phase 2)
            </h1>
            <p className="text-xs text-slate-500 sm:text-sm dark:text-zinc-400">
              Modulare Schnittstelle für LectureFlow, S-Pen-Workflows auf dem Galaxy Tab S8 und
              Klausurvorbereitung.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "default"
                ? "border-indigo-500 ring-1 ring-indigo-500/30"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-500">
                <BookOpen className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: LectureFlow & Skript-KI
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Nahtlose Einbindung deiner Vorlesungs-PDFs, Audio-Transkripte, Seiten-Fortschritt
              („Status Quo“) und wachsender Semester-Master-Zusammenfassungen.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "exams"
                ? "border-indigo-500 ring-1 ring-indigo-500/30"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/15 text-rose-500">
                <Layers className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: LectureFlow & Klausur-Tracker
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Klausur-Countdowns, Lernplan-Generator, 90-Minuten-Probeklausuren und
              Schritt-für-Schritt-Korrektur handschriftlicher S-Pen-Lösungswege aus Samsung Notes.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "formulas"
                ? "border-indigo-500 ring-1 ring-indigo-500/30"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <Sparkles className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Formelsammlung & Quiz-Coach
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Automatisch extrahierte Formelsammlungen inkl. SI-Einheiten sowie tägliches
              3-Fragen-Nacharbeitungs-Quiz mit Spaced Repetition.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
