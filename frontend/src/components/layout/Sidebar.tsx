import React from "react";
import {
  Activity,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  Cloud,
  Database,
  EyeOff,
  FolderSync,
  HardDrive,
  Home,
  Key,
  Layers,
  LayoutDashboard,
  Lock,
  Mail,
  MessageSquare,
  Mic,
  Network,
  Plus,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { api } from "../../services/api";
import { localChatsStore } from "../../services/localChats";
import type { StorageMode } from "../../types";

interface StaticSubItem {
  id: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  badge?: string;
}

const STATIC_SUB_NAV: Record<string, StaticSubItem[]> = {
  home: [
    { id: "default", label: "Kommandozentrale", icon: Home },
    { id: "voice", label: "Atlas Voice-Agent", icon: Mic },
    { id: "quick", label: "Studium & Fokus", icon: Sparkles },
  ],
  dashboard: [
    { id: "default", label: "KI-Tages-Briefing", icon: LayoutDashboard },
    { id: "voice", label: "Voice-Agent (Live)", icon: Mic },
    { id: "routines", label: "Routinen & Klausuren", icon: Activity },
  ],
  studium: [
    { id: "default", label: "Vorlesungen & Skript-KI", icon: BookOpen },
    { id: "exams", label: "Klausur-Tracker & S-Pen", icon: Layers },
    { id: "formulas", label: "Formelsammlung & Quiz", icon: Sparkles },
  ],
  gedaechtnis: [
    { id: "notes", label: "Erinnerungen & Import", icon: Database },
    { id: "graph", label: "Knowledge Graph", icon: Network },
    { id: "search", label: "Semantische KI-Suche", icon: Search },
  ],
  einstellungen: [
    { id: "anzeige", label: "Anzeige & Helligkeit", icon: Sliders },
    { id: "mikrofon", label: "Mikrofon & Sprache", icon: Mic },
    { id: "api", label: "API, Drive & Stimme", icon: Key },
    { id: "gmail", label: "Atlas E-Mail-Konto", icon: Mail },
    { id: "sync", label: "Google Drive Sync", icon: FolderSync },
    { id: "backup", label: "Backup & Datenbank", icon: Database },
  ],
};

export const Sidebar: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    activeSubSection,
    setActiveSubSection,
    sidebarCollapsed,
    setSidebarCollapsed,
    systemStatus,
    // Chat
    chatStorageMode,
    setChatStorageMode,
    activeCloudChatId,
    setActiveCloudChatId,
    activeLocalChatId,
    setActiveLocalChatId,
    cloudChats,
    localChats,
    refreshCloudChats,
    refreshLocalChats,
    startNewChat,
    // Kalender
    calendarViewMode,
    setCalendarViewMode,
    setCalendarSelectedDate,
    showLocalCalendar,
    setShowLocalCalendar,
    showExternalCalendar,
    setShowExternalCalendar,
    requestNewCalendarEvent,
  } = useApp();

  const geminiConfigured = systemStatus?.gemini_configured ?? true;

  const handleDeleteCloudChat = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      await api.deleteCloudChat(id);
      if (activeCloudChatId === id) {
        setActiveCloudChatId(null);
      }
      await refreshCloudChats();
    } catch {
      // ignore
    }
  };

  const handleDeleteLocalChat = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    localChatsStore.remove(id);
    if (activeLocalChatId === id) {
      setActiveLocalChatId(null);
    }
    refreshLocalChats();
  };

  const handleJumpToday = () => {
    const now = new Date();
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;
    setCalendarSelectedDate(iso);
  };

  const switchStorageMode = (mode: StorageMode) => {
    setChatStorageMode(mode);
  };

  return (
    <aside
      className={`flex shrink-0 flex-col justify-between border-r border-slate-200 bg-white transition-all duration-200 dark:border-zinc-800 dark:bg-zinc-900/90 ${
        sidebarCollapsed ? "w-16" : "w-64 sm:w-72"
      }`}
    >
      {/* Dynamische Unter-Navigation je nach aktivem Haupttab */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5">
        {/* ==================== SUB-NAV: CHAT ==================== */}
        {activeTab === "chat" && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <button
              type="button"
              onClick={startNewChat}
              title="Neuer Chat"
              className={`flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 ${
                sidebarCollapsed ? "px-0" : ""
              }`}
            >
              <Plus className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Neuer Chat</span>}
            </button>

            {!sidebarCollapsed && (
              <>
                {/* Speicher-Modus Schnellauswahl */}
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-zinc-800/80">
                  <button
                    type="button"
                    onClick={() => switchStorageMode("cloud")}
                    className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                      chatStorageMode === "cloud"
                        ? "bg-white text-indigo-600 shadow-sm dark:bg-zinc-900 dark:text-indigo-400"
                        : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    <span>Cloud</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchStorageMode("local")}
                    className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                      chatStorageMode === "local"
                        ? "bg-white text-emerald-600 shadow-sm dark:bg-zinc-900 dark:text-emerald-400"
                        : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    <span>Lokal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchStorageMode("incognito")}
                    className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                      chatStorageMode === "incognito"
                        ? "bg-white text-amber-600 shadow-sm dark:bg-zinc-900 dark:text-amber-400"
                        : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Privat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchStorageMode("secret_local")}
                    className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                      chatStorageMode === "secret_local"
                        ? "bg-white text-rose-600 shadow-sm dark:bg-zinc-900 dark:text-rose-400"
                        : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Geheim</span>
                  </button>
                </div>

                {/* Konversationsliste passend zum aktiven Speicher-Modus */}
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    {chatStorageMode === "cloud"
                      ? "Cloud-Chats (SQLite)"
                      : chatStorageMode === "local"
                      ? "Lokale Browser-Chats"
                      : chatStorageMode === "secret_local"
                      ? "Lokal (Geheim · Zero-Cloud)"
                      : "Inkognito-Modus"}
                  </div>

                  {chatStorageMode === "secret_local" ? (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-900 dark:text-rose-200">
                      <p className="font-semibold">100 % Offline (PC-GPU)</p>
                      <p className="mt-1 opacity-90">
                        Direktverbindung zu lokalem Ollama (`localhost:11434`). Kein Cloud-Traffic,
                        keine Speicherung, kein Memory.
                      </p>
                    </div>
                  ) : chatStorageMode === "incognito" ? (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                      <p className="font-semibold">Nicht speichern aktiv</p>
                      <p className="mt-1 opacity-90">
                        Nachrichten existieren nur flüchtig im Arbeitsspeicher und werden beim
                        Neuladen oder Schließen komplett verworfen.
                      </p>
                    </div>
                  ) : chatStorageMode === "cloud" ? (
                    <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
                      {cloudChats.length === 0 ? (
                        <p className="px-2 py-4 text-center text-xs text-slate-400 dark:text-zinc-500">
                          Noch keine Cloud-Chats gespeichert.
                        </p>
                      ) : (
                        cloudChats.map((c) => {
                          const selected = activeCloudChatId === c.id;
                          return (
                            <div
                              key={c.id}
                              onClick={() => setActiveCloudChatId(c.id)}
                              className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
                                selected
                                  ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                                  : "text-slate-700 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                <span className="truncate font-medium">{c.title}</span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => handleDeleteCloudChat(e, c.id)}
                                title="Chat löschen"
                                className="rounded p-1 text-slate-400 opacity-0 transition hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100 dark:text-zinc-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
                      {localChats.length === 0 ? (
                        <p className="px-2 py-4 text-center text-xs text-slate-400 dark:text-zinc-500">
                          Noch keine lokalen Chats auf diesem Gerät.
                        </p>
                      ) : (
                        localChats.map((c) => {
                          const selected = activeLocalChatId === c.id;
                          return (
                            <div
                              key={c.id}
                              onClick={() => setActiveLocalChatId(c.id)}
                              className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
                                selected
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                  : "text-slate-700 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <HardDrive className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                <span className="truncate font-medium">{c.title}</span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => handleDeleteLocalChat(e, c.id)}
                                title="Lokalen Chat löschen"
                                className="rounded p-1 text-slate-400 opacity-0 transition hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100 dark:text-zinc-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {sidebarCollapsed && (
              <div className="flex flex-col items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    switchStorageMode("cloud");
                    setSidebarCollapsed(false);
                  }}
                  title="Cloud-Chats"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    chatStorageMode === "cloud"
                      ? "bg-indigo-500/15 text-indigo-500"
                      : "text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Cloud className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    switchStorageMode("local");
                    setSidebarCollapsed(false);
                  }}
                  title="Lokale Chats"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    chatStorageMode === "local"
                      ? "bg-emerald-500/15 text-emerald-500"
                      : "text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  }`}
                >
                  <HardDrive className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => switchStorageMode("incognito")}
                  title="Inkognito-Modus"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    chatStorageMode === "incognito"
                      ? "bg-amber-500/15 text-amber-500"
                      : "text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  }`}
                >
                  <EyeOff className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* ==================== SUB-NAV: KALENDER ==================== */}
        {activeTab === "kalender" && (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={requestNewCalendarEvent}
              title="Neuer Termin"
              className={`flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 ${
                sidebarCollapsed ? "px-0" : ""
              }`}
            >
              <Plus className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Neuer Termin</span>}
            </button>

            {!sidebarCollapsed ? (
              <>
                <div className="space-y-1">
                  <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    Ansicht
                  </div>
                  <button
                    type="button"
                    onClick={() => setCalendarViewMode("month")}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                      calendarViewMode === "month"
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                        : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <CalendarIcon className="h-4 w-4" />
                    <span>Monatsansicht</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarViewMode("day")}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                      calendarViewMode === "day"
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                        : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    }`}
                  >
                    <Layers className="h-4 w-4" />
                    <span>Tagesansicht</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleJumpToday}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    <Sparkles className="h-4 w-4 text-indigo-500" />
                    <span>Zu Heute springen</span>
                  </button>
                </div>

                <div className="space-y-1.5 pt-2">
                  <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    Zwei-Ebenen-Filter
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowLocalCalendar(!showLocalCalendar)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                      showLocalCalendar
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                        : "border-slate-200 bg-slate-50 text-slate-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      <div>
                        <div className="font-semibold">Lokaler App-Kalender</div>
                        <div className="text-[11px] opacity-75">Routinen & Erinnerungen</div>
                      </div>
                    </div>
                    {showLocalCalendar && <Check className="h-4 w-4 text-emerald-500" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowExternalCalendar(!showExternalCalendar)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                      showExternalCalendar
                        ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-900 dark:text-indigo-200"
                        : "border-slate-200 bg-slate-50 text-slate-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
                      <div>
                        <div className="font-semibold">Externer / Sync-Kalender</div>
                        <div className="text-[11px] opacity-75">Allgemeine Termine & Sync</div>
                      </div>
                    </div>
                    {showExternalCalendar && <Check className="h-4 w-4 text-indigo-500" />}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCalendarViewMode("month")}
                  title="Monatsansicht"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    calendarViewMode === "month"
                      ? "bg-indigo-500/15 text-indigo-500"
                      : "text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  }`}
                >
                  <CalendarIcon className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarViewMode("day")}
                  title="Tagesansicht"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    calendarViewMode === "day"
                      ? "bg-indigo-500/15 text-indigo-500"
                      : "text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Layers className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* ==================== SUB-NAV: WEITERE TABS ==================== */}
        {activeTab !== "chat" && activeTab !== "kalender" && (
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <div className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                {activeTab === "einstellungen" ? "Konfiguration" : "Modul-Navigation"}
              </div>
            )}
            {(STATIC_SUB_NAV[activeTab] || []).map((item) => {
              const Icon = item.icon;
              const selected = activeSubSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => {
                    setActiveSubSection(item.id);
                    if (activeTab === "einstellungen") {
                      const el = document.getElementById(`settings-sec-${item.id}`);
                      el?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    sidebarCollapsed ? "justify-center px-0" : ""
                  } ${
                    selected
                      ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <Icon className="h-4 w-4 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </div>
                  {!sidebarCollapsed && item.badge && (
                    <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Ganz unten fest verankert: Einstellungen */}
      <div className="border-t border-slate-200 p-2.5 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setActiveTab("einstellungen")}
          title="Einstellungen"
          className={`relative flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            sidebarCollapsed ? "justify-center px-0" : ""
          } ${
            activeTab === "einstellungen"
              ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/25"
              : "text-slate-700 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          }`}
        >
          <Settings className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span>Einstellungen</span>}
          {!geminiConfigured && (
            <span
              title="Gemini API Key noch nicht hinterlegt"
              className="ml-auto h-2 w-2 rounded-full bg-amber-500"
            />
          )}
        </button>
      </div>
    </aside>
  );
};
