import React, { useState } from "react";
import { Coins, Database, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useApp } from "../../context/AppContext";

function formatShortTimestamp(iso: string | null | undefined): string {
  if (!iso || iso === "Deaktiviert") return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const time = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Heute ${time}`;
  return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${time}`;
}

function formatEur(val: number): string {
  if (val === 0) return "0,00 €";
  if (val < 0.01) {
    return `${val.toLocaleString("de-DE", {
      minimumFractionDigits: 4,
      maximumFractionDigits: 4,
    })} €`;
  }
  return `${val.toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

export const BottomStatusBar: React.FC = () => {
  const {
    backendOnline,
    latencyMs,
    systemStatus,
    setActiveTab,
    setActiveSubSection,
    triggerManualSync,
  } = useApp();

  const [syncing, setSyncing] = useState(false);

  const usage = systemStatus?.api_usage;
  const monthTokens = usage?.month_total_tokens ?? 0;
  const monthCost = usage?.month_cost_eur ?? 0;

  const handleQuickSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      await triggerManualSync();
    } catch {
      // ignore
    } finally {
      setSyncing(false);
    }
  };

  return (
    <footer className="flex h-8 shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-slate-100/90 px-3 text-[11px] text-slate-600 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-400">
      {/* 1. System-Status (Online / Offline) */}
      <div className="flex items-center gap-2">
        <span
          className={`inline-block h-2 w-2 rounded-full ${
            backendOnline
              ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]"
              : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]"
          }`}
        />
        {backendOnline ? (
          <span className="flex items-center gap-1 font-medium text-slate-700 dark:text-zinc-300">
            <Wifi className="hidden h-3 w-3 text-emerald-500 sm:inline" />
            <span>Backend Online</span>
            {latencyMs !== null && (
              <span className="hidden text-slate-400 md:inline dark:text-zinc-500">
                ({latencyMs} ms)
              </span>
            )}
          </span>
        ) : (
          <span className="flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
            <WifiOff className="h-3 w-3" />
            <span>Backend Offline</span>
          </span>
        )}
      </div>

      {/* 2. API-Monitor (Verbrauchte Gemini-Tokens & geschätzte Monatskosten in €) */}
      <button
        type="button"
        onClick={() => {
          setActiveTab("einstellungen");
          setActiveSubSection("api");
        }}
        title={
          usage
            ? `${usage.month_label}: Input ${usage.month_input_tokens.toLocaleString(
                "de-DE"
              )} / Output ${usage.month_output_tokens.toLocaleString("de-DE")} Tokens (${
                usage.month_requests
              } Anfragen)`
            : "Gemini API-Monitor"
        }
        className="flex items-center gap-1.5 truncate rounded px-1.5 py-0.5 transition hover:bg-slate-200/70 dark:hover:bg-zinc-800"
      >
        <Coins className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
        <span className="truncate">
          <span className="hidden sm:inline">Gemini API: </span>
          <strong className="font-semibold text-slate-800 dark:text-zinc-200">
            {monthTokens.toLocaleString("de-DE")}
          </strong>{" "}
          Tokens
          <span className="mx-1.5 text-slate-400 dark:text-zinc-600">·</span>
          <strong className="font-semibold text-indigo-600 dark:text-indigo-400">
            ~{formatEur(monthCost)}
          </strong>
          <span className="hidden md:inline text-slate-400 dark:text-zinc-500"> / Monat</span>
        </span>
      </button>

      {/* 3. Backup & Sync Status */}
      <div className="flex items-center gap-2 truncate">
        <button
          type="button"
          onClick={handleQuickSync}
          title={
            systemStatus?.last_sync_summary
              ? `${systemStatus.last_sync_summary} — Klicken zum Synchronisieren`
              : "Jetzt synchronisieren"
          }
          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 transition hover:bg-slate-200/70 dark:hover:bg-zinc-800"
        >
          <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin text-indigo-500" : ""}`} />
          {systemStatus?.gdrive_connected && (
            <span
              title="Google Drive (PersonalOS_Sync) verbunden"
              className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500"
            />
          )}
          <span className="hidden sm:inline">
            {systemStatus?.gdrive_connected ? "Drive-Sync" : "Sync"} (
            {systemStatus?.sync_mode === "manual" ? "Manuell" : "Auto"}):{" "}
          </span>
          <span className="font-medium text-slate-700 dark:text-zinc-300">
            {formatShortTimestamp(systemStatus?.last_sync_at)}
          </span>
        </button>

        <span className="hidden text-slate-300 lg:inline dark:text-zinc-700">|</span>

        <button
          type="button"
          onClick={() => {
            setActiveTab("einstellungen");
            setActiveSubSection("backup");
          }}
          title="Backup-Einstellungen öffnen"
          className="hidden items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-slate-200/70 lg:flex dark:hover:bg-zinc-800"
        >
          <Database className="h-3 w-3 text-emerald-500" />
          <span>
            Backup:{" "}
            <strong className="font-medium text-slate-700 dark:text-zinc-300">
              {systemStatus?.last_backup_at
                ? formatShortTimestamp(systemStatus.last_backup_at)
                : "Geplant 03:00"}
            </strong>
          </span>
        </button>
      </div>
    </footer>
  );
};
