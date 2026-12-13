import React from "react";
import { Activity, Coins, Cpu, Database, LayoutDashboard, Server } from "lucide-react";
import { useApp } from "../../context/AppContext";

export const DashboardTab: React.FC = () => {
  const { activeSubSection, systemStatus, backendOnline, latencyMs } = useApp();
  const usage = systemStatus?.api_usage;

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-zinc-100">
            Personal Dashboard
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm dark:text-zinc-400">
            Live-Systemkennzahlen (Phase 1) & vorbereitete Analyse-Widgets für Phase 2
          </p>
        </div>

        {/* Live-Kennzahlen aus Phase 1 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>Container-Backend</span>
              <Cpu className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-lg font-bold text-slate-900 dark:text-zinc-100">
              {backendOnline ? "Online" : "Offline"}
            </p>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-zinc-500">
              {latencyMs !== null ? `Antwortzeit: ${latencyMs} ms` : "Keine Verbindung"}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>Gemini-Tokens (Monat)</span>
              <Coins className="h-4 w-4 text-indigo-500" />
            </div>
            <p className="mt-2 text-lg font-bold text-slate-900 dark:text-zinc-100">
              {(usage?.month_total_tokens ?? 0).toLocaleString("de-DE")}
            </p>
            <p className="mt-0.5 text-xs text-indigo-600 dark:text-indigo-400">
              ~
              {(usage?.month_cost_eur ?? 0).toLocaleString("de-DE", {
                minimumFractionDigits: 4,
                maximumFractionDigits: 4,
              })}{" "}
              € geschätzt
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>SQLite Datenhaltung</span>
              <Database className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-lg font-bold text-slate-900 dark:text-zinc-100">
              Docker-Volume aktiv
            </p>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-zinc-500">
              `./data/personal_os.db` (Code-isoliert)
            </p>
          </div>
        </div>

        {/* Phase-2-Platzhalter-Karten */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "default"
                ? "border-indigo-500/60"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-500">
                <LayoutDashboard className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Fokus- & Tages-Widgets
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Frei konfigurierbares Kachel-Dashboard mit Pomodoro-Timer, Wochen-Fortschritt und
              direkten Schnellnotizen für Tablet & Desktop.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "routines"
                ? "border-indigo-500 ring-1 ring-indigo-500/40"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <Activity className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Gewohnheiten & Routinen-Streaks
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Auswertung erledigter Routinen aus dem lokalen App-Kalender (z. B. Haushalt, Sport,
              tägliches Lernen) als übersichtliche Heatmap.
            </p>
          </div>

          <div
            className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-zinc-900 ${
              activeSubSection === "server"
                ? "border-indigo-500 ring-1 ring-indigo-500/40"
                : "border-slate-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500">
                <Server className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Phase 2
              </span>
            </div>
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-zinc-100">
              Phase 2: Hetzner & Raspberry Pi Monitor
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              CPU-Last, RAM, SSD-Speicherplatz, Tailscale-Verbindungsstatus und Temperaturanzeige
              deines 24/7-Hosts.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
