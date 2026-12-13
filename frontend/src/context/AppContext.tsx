import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api } from "../services/api";
import { localChatsStore } from "../services/localChats";
import type {
  AppSettings,
  CalendarViewMode,
  CloudChatSummary,
  LocalChatSession,
  MainTabId,
  SettingsUpdatePayload,
  StorageMode,
  SystemStatus,
  ThemeMode,
} from "../types";

const THEME_CACHE_KEY = "personal_os_theme";
const BRIGHTNESS_CACHE_KEY = "personal_os_brightness";
const SIDEBAR_CACHE_KEY = "personal_os_sidebar_collapsed";

interface AppContextValue {
  // Navigation & Layout
  activeTab: MainTabId;
  setActiveTab: (tab: MainTabId) => void;
  activeSubSection: string;
  setActiveSubSection: (section: string) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;

  // Theme & Helligkeit
  themeMode: ThemeMode;
  brightness: number;
  setThemeAndBrightness: (theme?: ThemeMode, brightness?: number, persistRemote?: boolean) => void;

  // Backend Settings & Live-Systemstatus
  settings: AppSettings | null;
  systemStatus: SystemStatus | null;
  backendOnline: boolean;
  latencyMs: number | null;
  refreshStatus: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  saveSettings: (payload: SettingsUpdatePayload) => Promise<AppSettings>;
  triggerManualSync: () => Promise<void>;

  // Chat-Koordination (Sidebar <-> ChatTab)
  chatStorageMode: StorageMode;
  setChatStorageMode: (mode: StorageMode) => void;
  activeCloudChatId: string | null;
  setActiveCloudChatId: (id: string | null) => void;
  activeLocalChatId: string | null;
  setActiveLocalChatId: (id: string | null) => void;
  cloudChats: CloudChatSummary[];
  localChats: LocalChatSession[];
  refreshCloudChats: () => Promise<void>;
  refreshLocalChats: () => void;
  startNewChat: () => void;
  incognitoResetCounter: number;

  // Kalender-Koordination (Sidebar <-> CalendarTab)
  calendarViewMode: CalendarViewMode;
  setCalendarViewMode: (mode: CalendarViewMode) => void;
  calendarSelectedDate: string;
  setCalendarSelectedDate: (dateIso: string) => void;
  showLocalCalendar: boolean;
  setShowLocalCalendar: (show: boolean) => void;
  showExternalCalendar: boolean;
  setShowExternalCalendar: (show: boolean) => void;
  newEventModalTrigger: number;
  requestNewCalendarEvent: () => void;
  calendarRefreshCounter: number;
  bumpCalendarRefresh: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTabState] = useState<MainTabId>("home");
  const [activeSubSection, setActiveSubSection] = useState<string>("default");

  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_CACHE_KEY);
      if (saved !== null) return saved === "true";
      // Auf kleineren Tablet-Split-Screens standardmäßig eingeklappt starten
      return typeof window !== "undefined" && window.innerWidth < 900;
    } catch {
      return false;
    }
  });

  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(THEME_CACHE_KEY) === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });

  const [brightness, setBrightnessState] = useState<number>(() => {
    try {
      const val = Number(localStorage.getItem(BRIGHTNESS_CACHE_KEY));
      return Number.isFinite(val) && val >= 25 && val <= 120 ? val : 100;
    } catch {
      return 100;
    }
  });

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  // Chat State
  const [chatStorageMode, setChatStorageMode] = useState<StorageMode>("cloud");
  const [activeCloudChatId, setActiveCloudChatId] = useState<string | null>(null);
  const [activeLocalChatId, setActiveLocalChatId] = useState<string | null>(null);
  const [cloudChats, setCloudChats] = useState<CloudChatSummary[]>([]);
  const [localChats, setLocalChats] = useState<LocalChatSession[]>(() =>
    localChatsStore.list()
  );
  const [incognitoResetCounter, setIncognitoResetCounter] = useState<number>(0);

  // Kalender State
  const [calendarViewMode, setCalendarViewMode] = useState<CalendarViewMode>("month");
  const [calendarSelectedDate, setCalendarSelectedDate] = useState<string>(getTodayLocalIso);
  const [showLocalCalendar, setShowLocalCalendar] = useState<boolean>(true);
  const [showExternalCalendar, setShowExternalCalendar] = useState<boolean>(true);
  const [newEventModalTrigger, setNewEventModalTrigger] = useState<number>(0);
  const [calendarRefreshCounter, setCalendarRefreshCounter] = useState<number>(0);

  // Dark/Light Klasse auf <html> anwenden
  useEffect(() => {
    const root = document.documentElement;
    if (themeMode === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    try {
      localStorage.setItem(THEME_CACHE_KEY, themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  useEffect(() => {
    try {
      localStorage.setItem(BRIGHTNESS_CACHE_KEY, String(brightness));
    } catch {
      // ignore
    }
  }, [brightness]);

  const setSidebarCollapsed = useCallback((collapsed: boolean) => {
    setSidebarCollapsedState(collapsed);
    try {
      localStorage.setItem(SIDEBAR_CACHE_KEY, String(collapsed));
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(!sidebarCollapsed);
  }, [sidebarCollapsed, setSidebarCollapsed]);

  const setActiveTab = useCallback((tab: MainTabId) => {
    setActiveTabState(tab);
    if (tab === "einstellungen") {
      setActiveSubSection("anzeige");
    } else {
      setActiveSubSection("default");
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const { status, latencyMs: ms } = await api.getStatus();
      setSystemStatus(status);
      setBackendOnline(true);
      setLatencyMs(ms);
    } catch {
      setBackendOnline(false);
      setLatencyMs(null);
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const s = await api.getSettings();
      setSettings(s);
      setThemeModeState(s.theme_mode);
      setBrightnessState(s.brightness);
    } catch {
      // Offline-Fallback behält gecachte Anzeige-Werte
    }
  }, []);

  const refreshCloudChats = useCallback(async () => {
    try {
      const list = await api.listCloudChats();
      setCloudChats(list);
    } catch {
      // ignore offline
    }
  }, []);

  const refreshLocalChats = useCallback(() => {
    setLocalChats(localChatsStore.list());
  }, []);

  const setThemeAndBrightness = useCallback(
    (newTheme?: ThemeMode, newBrightness?: number, persistRemote = true) => {
      if (newTheme !== undefined) {
        setThemeModeState(newTheme);
      }
      if (newBrightness !== undefined) {
        setBrightnessState(newBrightness);
      }
      if (persistRemote) {
        api
          .updateSettings({
            theme_mode: newTheme,
            brightness: newBrightness,
          })
          .then((updated) => setSettings(updated))
          .catch(() => undefined);
      }
    },
    []
  );

  const saveSettings = useCallback(
    async (payload: SettingsUpdatePayload): Promise<AppSettings> => {
      const updated = await api.updateSettings(payload);
      setSettings(updated);
      if (payload.theme_mode !== undefined) {
        setThemeModeState(updated.theme_mode);
      }
      if (payload.brightness !== undefined) {
        setBrightnessState(updated.brightness);
      }
      await refreshStatus();
      return updated;
    },
    [refreshStatus]
  );

  const triggerManualSync = useCallback(async () => {
    const status = await api.triggerSync();
    setSystemStatus(status);
    setBackendOnline(true);
    await Promise.all([refreshSettings(), refreshCloudChats()]);
  }, [refreshCloudChats, refreshSettings]);

  const startNewChat = useCallback(() => {
    setActiveTabState("chat");
    if (chatStorageMode === "cloud") {
      setActiveCloudChatId(null);
    } else if (chatStorageMode === "local") {
      setActiveLocalChatId(null);
    } else {
      setIncognitoResetCounter((c) => c + 1);
    }
  }, [chatStorageMode]);

  const requestNewCalendarEvent = useCallback(() => {
    setActiveTabState("kalender");
    setNewEventModalTrigger((c) => c + 1);
  }, []);

  const bumpCalendarRefresh = useCallback(() => {
    setCalendarRefreshCounter((c) => c + 1);
    void refreshStatus();
  }, [refreshStatus]);

  // Initialer Boot + 15-Sekunden-Status-Polling für Top Bar & Bottom Bar
  useEffect(() => {
    void refreshStatus();
    void refreshSettings();
    void refreshCloudChats();

    const interval = window.setInterval(() => {
      void refreshStatus();
    }, 15_000);

    return () => window.clearInterval(interval);
  }, [refreshCloudChats, refreshSettings, refreshStatus]);

  const value = useMemo<AppContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      activeSubSection,
      setActiveSubSection,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      themeMode,
      brightness,
      setThemeAndBrightness,
      settings,
      systemStatus,
      backendOnline,
      latencyMs,
      refreshStatus,
      refreshSettings,
      saveSettings,
      triggerManualSync,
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
      incognitoResetCounter,
      calendarViewMode,
      setCalendarViewMode,
      calendarSelectedDate,
      setCalendarSelectedDate,
      showLocalCalendar,
      setShowLocalCalendar,
      showExternalCalendar,
      setShowExternalCalendar,
      newEventModalTrigger,
      requestNewCalendarEvent,
      calendarRefreshCounter,
      bumpCalendarRefresh,
    }),
    [
      activeTab,
      setActiveTab,
      activeSubSection,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      themeMode,
      brightness,
      setThemeAndBrightness,
      settings,
      systemStatus,
      backendOnline,
      latencyMs,
      refreshStatus,
      refreshSettings,
      saveSettings,
      triggerManualSync,
      chatStorageMode,
      activeCloudChatId,
      activeLocalChatId,
      cloudChats,
      localChats,
      refreshCloudChats,
      refreshLocalChats,
      startNewChat,
      incognitoResetCounter,
      calendarViewMode,
      calendarSelectedDate,
      showLocalCalendar,
      showExternalCalendar,
      newEventModalTrigger,
      requestNewCalendarEvent,
      calendarRefreshCounter,
      bumpCalendarRefresh,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp muss innerhalb von <AppProvider> verwendet werden.");
  }
  return ctx;
}
