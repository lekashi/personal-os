import React from "react";
import { Brain, Database, Network, Search } from "lucide-react";
import { useApp } from "../../context/AppContext";

export const MemoryTab: React.FC = () => {
  const { activeSubSection } = useApp();

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
            <Brain className="h-3.5 w-3.5" />
            Langzeit-Wissensbasis
          </span>
          <h1 className="mt-2 text-xl font-bold text-slate-900 dark:text-zinc-100">
            Gedächtnis & Second Brain (Vorbereitet für Phase 2)
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm dark:text-zinc-400">
            Strukturiertes Langzeitgedächtnis deiner KI, verknüpft mit Cloud-Chats, Projekten und
            Studiennotizen.
          </p>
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
                <Network className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Knowledge Graph
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Interaktive Knoten-Ansicht deiner Themen, Konzepte, Personen und Projekte – direkt auf
              dem Tablet per Touch & S-Pen navigierbar.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "notes"
                ? "border-indigo-500 ring-1 ring-indigo-500/30"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <Database className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Automatisches Fakten-Gedächtnis
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Speichert auf Wunsch wichtige Präferenzen, Erkenntnisse und Fakten aus Cloud-Chats
              lokal in SQLite (mit voller Transparenz und Editierbarkeit).
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "search"
                ? "border-indigo-500 ring-1 ring-indigo-500/30"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-500/15 text-purple-500">
                <Search className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Semantische Suche (Embeddings)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Durchsucht deine eigenen Notizen, Vorlesungsskripte und Chat-Archive nach Bedeutung
              über Gemini Text-Embeddings.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
