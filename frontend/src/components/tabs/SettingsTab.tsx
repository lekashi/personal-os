import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Coins,
  Database,
  Download,
  FolderSync,
  HardDrive,
  Key,
  Loader2,
  Moon,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import type { BackupStatus } from "../../types";

const AI_VOICES = [
  { id: "Puck", label: "Puck (Dynamisch & Klar)" },
  { id: "Kore", label: "Kore (Ruhig & Sachlich)" },
  { id: "Aoede", label: "Aoede (Natürlich & Warm)" },
  { id: "Charon", label: "Charon (Tief & Fokussiert)" },
  { id: "Fenrir", label: "Fenrir (Prägnant)" },
];

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTimeDe(iso: string | null | undefined): string {
  if (!iso) return "Noch nie";
  if (iso === "Deaktiviert") return "Deaktiviert";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const SettingsTab: React.FC = () => {
  const {
    themeMode,
    brightness,
    setThemeAndBrightness,
    settings,
    systemStatus,
    saveSettings,
    triggerManualSync,
    refreshStatus,
  } = useApp();

  // API & Dienste Formular
  const [apiKeyInput, setApiKeyInput] = useState<string>("");
  const [defaultModel, setDefaultModel] = useState<string>("gemini-3.5-flash-lite");
  const [gdriveClientId, setGdriveClientId] = useState<string>("");
  const [gdriveFolderId, setGdriveFolderId] = useState<string>("");
  const [aiName, setAiName] = useState<string>("Atlas");
  const [aiVoice, setAiVoice] = useState<string>("Puck");

  // Backup State
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(true);
  const [autoBackupTime, setAutoBackupTime] = useState<string>("03:00");

  // Feedback / Busy States
  const [savingApi, setSavingApi] = useState<boolean>(false);
  const [testingKey, setTestingKey] = useState<boolean>(false);
  const [syncingNow, setSyncingNow] = useState<boolean>(false);
  const [creatingBackup, setCreatingBackup] = useState<boolean>(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const showToast = (type: "ok" | "err", text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const loadBackupInfo = useCallback(async () => {
    try {
      const b = await api.getBackupStatus();
      setBackupStatus(b);
      setAutoBackupEnabled(b.auto_backup_enabled);
      setAutoBackupTime(b.auto_backup_time);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void loadBackupInfo();
  }, [loadBackupInfo]);

  useEffect(() => {
    if (!settings) return;
    setDefaultModel(settings.default_gemini_model);
    setGdriveClientId(settings.gdrive_client_id);
    setGdriveFolderId(settings.gdrive_folder_id);
    setAiName(settings.ai_name);
    setAiVoice(settings.ai_voice);
    setAutoBackupEnabled(settings.auto_backup_enabled);
    setAutoBackupTime(settings.auto_backup_time);
  }, [settings]);

  const handleSaveApiAndServices = async () => {
    setSavingApi(true);
    try {
      await saveSettings({
        gemini_api_key: apiKeyInput.trim() || undefined,
        default_gemini_model: defaultModel,
        gdrive_client_id: gdriveClientId,
        gdrive_folder_id: gdriveFolderId,
        ai_name: aiName,
        ai_voice: aiVoice,
      });
      setApiKeyInput("");
      showToast("ok", "API- & Dienst-Einstellungen erfolgreich im Backend gespeichert.");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSavingApi(false);
    }
  };

  const handleClearApiKey = async () => {
    setSavingApi(true);
    try {
      await saveSettings({ clear_gemini_api_key: true });
      setApiKeyInput("");
      showToast("ok", "Hinterlegter Gemini API Key wurde aus der Datenbank entfernt.");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Entfernen fehlgeschlagen.");
    } finally {
      setSavingApi(false);
    }
  };

  const handleTestGemini = async () => {
    setTestingKey(true);
    try {
      const res = await api.testGeminiKey(apiKeyInput.trim() || undefined);
      await refreshStatus();
      showToast(
        "ok",
        `Gemini-Verbindung aktiv (${res.model} antwortete „${res.reply}“, ${res.tokens_used} Tokens).`
      );
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Verbindungstest fehlgeschlagen.");
    } finally {
      setTestingKey(false);
    }
  };

  const handleToggleSyncMode = async (mode: "auto" | "manual") => {
    try {
      await saveSettings({ sync_mode: mode });
      showToast(
        "ok",
        mode === "auto"
          ? "Automatische Synchronisation aktiviert."
          : "Manuelle Synchronisation aktiviert."
      );
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Fehler beim Umschalten.");
    }
  };

  const handleManualSyncNow = async () => {
    setSyncingNow(true);
    try {
      await triggerManualSync();
      showToast("ok", "Datenbank & Gerätestatus erfolgreich synchronisiert.");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Synchronisation fehlgeschlagen.");
    } finally {
      setSyncingNow(false);
    }
  };

  const handleCreateServerBackup = async () => {
    setCreatingBackup(true);
    try {
      const info = await api.createManualBackup();
      await Promise.all([loadBackupInfo(), refreshStatus()]);
      showToast("ok", `SQLite-Backup gesichert: ${info.filename} (${formatBytes(info.size_bytes)})`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Backup fehlgeschlagen.");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleSaveBackupSchedule = async (enabled: boolean, timeHm: string) => {
    setAutoBackupEnabled(enabled);
    setAutoBackupTime(timeHm);
    try {
      await saveSettings({
        auto_backup_enabled: enabled,
        auto_backup_time: timeHm,
      });
      await loadBackupInfo();
      showToast("ok", "Zeitplan für das automatische Nacht-Backup aktualisiert.");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Zeitplan konnte nicht gespeichert werden.");
    }
  };

  const usage = systemStatus?.api_usage;

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 sm:p-6 dark:bg-zinc-950">
      <div className="mx-auto max-w-4xl space-y-6 pb-10">
        {/* Kopfzeile */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-zinc-100">
              System-Einstellungen
            </h1>
            <p className="text-xs text-slate-500 sm:text-sm dark:text-zinc-400">
              Anzeige, Gemini API, Synchronisation & SQLite-Datensicherung (`./data/personal_os.db`)
            </p>
          </div>

          {toast && (
            <div
              className={`rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-sm ${
                toast.type === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-200"
              }`}
            >
              {toast.text}
            </div>
          )}
        </div>

        {/* ==================== 1. ANZEIGE & HELLIGKEIT ==================== */}
        <section
          id="settings-sec-anzeige"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3 dark:border-zinc-800">
            <Sliders className="h-5 w-5 text-indigo-500" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                Anzeige & Tag-/Nachtbetrieb
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Farbschema und stufenloser Helligkeitsregler für Desktop-Monitor & Galaxy Tab S8
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Light / Dark Mode Switch */}
            <div>
              <label className="mb-2 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                Design-Modus
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setThemeAndBrightness("light", undefined, true)}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition ${
                    themeMode === "light"
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/30"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                  }`}
                >
                  <Sun className="h-4 w-4 text-amber-500" />
                  <span>Light Mode</span>
                </button>

                <button
                  type="button"
                  onClick={() => setThemeAndBrightness("dark", undefined, true)}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition ${
                    themeMode === "dark"
                      ? "border-indigo-500 bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/40"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                  }`}
                >
                  <Moon className="h-4 w-4 text-indigo-400" />
                  <span>Dark Mode</span>
                </button>
              </div>
            </div>

            {/* Stufenloser Helligkeitsregler */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="brightness-slider"
                  className="text-xs font-semibold text-slate-700 dark:text-zinc-300"
                >
                  Stufenloser Helligkeitsregler (Overlay / Filter)
                </label>
                <span className="rounded-lg bg-indigo-500/15 px-2 py-0.5 font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                  {brightness}%
                </span>
              </div>

              <input
                id="brightness-slider"
                type="range"
                min={30}
                max={115}
                step={1}
                value={brightness}
                onChange={(e) =>
                  setThemeAndBrightness(undefined, Number(e.target.value), false)
                }
                onMouseUp={() => setThemeAndBrightness(undefined, brightness, true)}
                onTouchEnd={() => setThemeAndBrightness(undefined, brightness, true)}
                className="h-2 w-full cursor-pointer accent-indigo-600"
              />

              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {[
                  { label: "Nacht (45%)", val: 45 },
                  { label: "Abend (75%)", val: 75 },
                  { label: "Standard (100%)", val: 100 },
                  { label: "Tag-Boost (110%)", val: 110 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => setThemeAndBrightness(undefined, preset.val, true)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      brightness === preset.val
                        ? "border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== 2. API & DIENSTE ==================== */}
        <section
          id="settings-sec-api"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-zinc-800">
            <div className="flex items-center gap-2.5">
              <Key className="h-5 w-5 text-indigo-500" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  API & Dienste
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Google Gemini API-Anbindung (`google-genai`) sowie Vorbereitung für Google Drive & Voice
                </p>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                settings?.gemini_api_key_configured
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              {settings?.gemini_api_key_configured
                ? `Key aktiv (${settings.gemini_api_key_masked})`
                : "Noch kein API Key hinterlegt"}
            </span>
          </div>

          {/* API-Monitor Detailkarte */}
          {usage && (
            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-950/60">
              <div>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Tokens ({usage.month_label})
                </span>
                <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {usage.month_total_tokens.toLocaleString("de-DE")}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Geschätzte Monatskosten
                </span>
                <p className="mt-0.5 flex items-center gap-1 text-sm font-bold text-indigo-600 dark:text-indigo-400">
                  <Coins className="h-3.5 w-3.5" />
                  {usage.month_cost_eur.toLocaleString("de-DE", {
                    minimumFractionDigits: 4,
                    maximumFractionDigits: 4,
                  })}{" "}
                  €
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Input / Output (Monat)
                </span>
                <p className="mt-0.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  {usage.month_input_tokens.toLocaleString("de-DE")} /{" "}
                  {usage.month_output_tokens.toLocaleString("de-DE")}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">Heute</span>
                <p className="mt-0.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  {usage.today_total_tokens.toLocaleString("de-DE")} Tok. (
                  {usage.month_requests} Req.)
                </p>
              </div>
            </div>
          )}

          <div className="mt-4 space-y-4">
            {/* Gemini API Key */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  Google Gemini API Key (wird geschützt im Backend gespeichert)
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      settings?.gemini_api_key_configured
                        ? `Gespeichert: ${settings.gemini_api_key_masked} (Neuen Key eingeben zum Überschreiben)`
                        : "AIzaSy..."
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={testingKey}
                    onClick={() => void handleTestGemini()}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    {testingKey ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                    )}
                    <span>Testen</span>
                  </button>
                  {settings?.gemini_key_source === "database" && (
                    <button
                      type="button"
                      disabled={savingApi}
                      onClick={() => void handleClearApiKey()}
                      title="Gespeicherten API Key aus der Datenbank löschen"
                      className="flex shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  Standard-Modell
                </label>
                <select
                  value={defaultModel}
                  onChange={(e) => setDefaultModel(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                >
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Standard)</option>
                  <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                  <option value="gemini-3.5-pro">gemini-3.5-pro</option>
                </select>
              </div>
            </div>

            {/* Phase 2 Vorbereitungsfelder: Google Drive & KI-Name / Stimme */}
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 dark:border-zinc-700 dark:bg-zinc-950/40">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Vorbereitete Modul-Konfiguration (Phase 2)
                </span>
                <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                  Wird bereits persistent gespeichert
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Google Drive OAuth Client-ID
                  </label>
                  <input
                    type="text"
                    value={gdriveClientId}
                    onChange={(e) => setGdriveClientId(e.target.value)}
                    placeholder="xxxx.apps.googleusercontent.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Google Drive Ziel-Ordner-ID (`PersonalOS_Sync`)
                  </label>
                  <input
                    type="text"
                    value={gdriveFolderId}
                    onChange={(e) => setGdriveFolderId(e.target.value)}
                    placeholder="z. B. 1AbCdEfGhIjKlMnOpQrStUvWxYz"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    KI-Assistenten-Name
                  </label>
                  <input
                    type="text"
                    value={aiName}
                    onChange={(e) => setAiName(e.target.value)}
                    placeholder="Atlas"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    <Volume2 className="h-3.5 w-3.5 text-indigo-500" />
                    <span>KI-Stimme (Phase 2 Voice-Agent)</span>
                  </label>
                  <select
                    value={aiVoice}
                    onChange={(e) => setAiVoice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {AI_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingApi}
                onClick={() => void handleSaveApiAndServices()}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 disabled:opacity-50 sm:text-sm"
              >
                {savingApi ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                <span>API & Dienste speichern</span>
              </button>
            </div>
          </div>
        </section>

        {/* ==================== 3. SYNCHRONISATION ==================== */}
        <section
          id="settings-sec-sync"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3 dark:border-zinc-800">
            <FolderSync className="h-5 w-5 text-indigo-500" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                Synchronisation
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Steuerung des Abgleichs zwischen Desktop-PC, Galaxy Tab S8 und Hetzner-Datenbank
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-zinc-800 dark:bg-zinc-800">
              <button
                type="button"
                onClick={() => void handleToggleSyncMode("auto")}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  (settings?.sync_mode || "auto") === "auto"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                Automatische Synchronisation
              </button>
              <button
                type="button"
                onClick={() => void handleToggleSyncMode("manual")}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  settings?.sync_mode === "manual"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                Manuelle Synchronisation
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs text-slate-500 dark:text-zinc-400">
                Letzter Sync:{" "}
                <strong className="text-slate-800 dark:text-zinc-200">
                  {formatDateTimeDe(systemStatus?.last_sync_at || settings?.last_sync_at)}
                </strong>
              </div>

              <button
                type="button"
                disabled={syncingNow}
                onClick={() => void handleManualSyncNow()}
                className="flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-500/20 disabled:opacity-50 dark:text-indigo-300"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingNow ? "animate-spin" : ""}`} />
                <span>Jetzt synchronisieren</span>
              </button>
            </div>
          </div>
        </section>

        {/* ==================== 4. BACKUP & DATENBANK ==================== */}
        <section
          id="settings-sec-backup"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-zinc-800">
            <div className="flex items-center gap-2.5">
              <Database className="h-5 w-5 text-emerald-500" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  Datenbank-Backup (`./data/personal_os.db`)
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Konsistente Online-SQLite-Sicherung (WAL-sicher) & geplantes automatisches Nacht-Backup
                </p>
              </div>
            </div>

            {backupStatus && (
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
                DB-Größe: {formatBytes(backupStatus.database_size_bytes)}
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Manuelle Backup-Aktionen */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/50">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Manuelle Sicherung
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400">
                Erstellt sofort einen atomaren Snapshot der SQLite-Datei im Docker-Volume
                (`./data/backups/`) oder lädt ihn direkt auf dein Gerät herunter.
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={creatingBackup}
                  onClick={() => void handleCreateServerBackup()}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {creatingBackup ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <HardDrive className="h-3.5 w-3.5" />
                  )}
                  <span>Auf Server sichern</span>
                </button>

                <a
                  href={api.getBackupDownloadUrl()}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <Download className="h-3.5 w-3.5 text-indigo-500" />
                  <span>SQLite (.db) herunterladen</span>
                </a>
              </div>

              <p className="mt-3 text-[11px] text-slate-500 dark:text-zinc-400">
                Letztes Backup:{" "}
                <strong className="text-slate-700 dark:text-zinc-200">
                  {formatDateTimeDe(backupStatus?.last_backup_at || settings?.last_backup_at)}
                </strong>
              </p>
            </div>

            {/* Geplantes automatisches Nacht-Backup */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/50">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Automatisches Nacht-Backup
                </h3>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={autoBackupEnabled}
                    onChange={(e) =>
                      void handleSaveBackupSchedule(e.target.checked, autoBackupTime)
                    }
                    className="h-4 w-4 rounded accent-indigo-600"
                  />
                  <span>{autoBackupEnabled ? "Aktiv" : "Pausiert"}</span>
                </label>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-indigo-500" />
                  <span className="text-xs text-slate-600 dark:text-zinc-300">Täglich um:</span>
                </div>
                <input
                  type="time"
                  value={autoBackupTime}
                  disabled={!autoBackupEnabled}
                  onChange={(e) =>
                    void handleSaveBackupSchedule(autoBackupEnabled, e.target.value)
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <span className="text-xs text-slate-500 dark:text-zinc-400">Uhr</span>
              </div>

              <div className="mt-3 rounded-lg bg-indigo-500/10 px-3 py-2 text-xs text-indigo-800 dark:text-indigo-300">
                Nächste geplante Ausführung:{" "}
                <strong>
                  {autoBackupEnabled
                    ? formatDateTimeDe(
                        backupStatus?.next_scheduled_backup ||
                          systemStatus?.next_scheduled_backup
                      )
                    : "Deaktiviert"}
                </strong>
              </div>
            </div>
          </div>

          {/* Liste der letzten gespeicherten Server-Backups */}
          {backupStatus && backupStatus.recent_backups.length > 0 && (
            <div className="mt-4">
              <h4 className="mb-2 text-xs font-semibold text-slate-600 dark:text-zinc-400">
                Gespeicherte Snapshots in `./data/backups/` ({backupStatus.backup_count} gesamt)
              </h4>
              <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
                {backupStatus.recent_backups.map((b) => (
                  <div
                    key={b.filename}
                    className="flex items-center justify-between px-3 py-2 text-xs"
                  >
                    <div className="truncate font-mono text-slate-700 dark:text-zinc-300">
                      {b.filename}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="text-slate-400 dark:text-zinc-500">
                        {formatBytes(b.size_bytes)} · {formatDateTimeDe(b.created_at)}
                      </span>
                      <a
                        href={api.getBackupDownloadUrl(b.filename)}
                        className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Download
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
