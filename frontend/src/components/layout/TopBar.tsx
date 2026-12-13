import React, { useEffect, useState } from "react";
import {
  Brain,
  Calendar,
  Clock,
  Cpu,
  GraduationCap,
  Home,
  LayoutDashboard,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import type { MainTabId } from "../../types";

interface NavTabConfig {
  id: MainTabId;
  label: string;
  icon: React.FC<{ className?: string }>;
  phase2?: boolean;
}

const MAIN_TABS: NavTabConfig[] = [
  { id: "home", label: "Home", icon: Home, phase2: true },
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, phase2: true },
  { id: "kalender", label: "Kalender", icon: Calendar },
  { id: "studium", label: "Studium", icon: GraduationCap, phase2: true },
  { id: "gedaechtnis", label: "Gedächtnis", icon: Brain, phase2: true },
];

export const TopBar: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    sidebarCollapsed,
    toggleSidebar,
    systemStatus,
    setCalendarViewMode,
    setCalendarSelectedDate,
  } = useApp();

  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const timeFormatted = now.toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const dateFormatted = now.toLocaleDateString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const upcoming = systemStatus?.upcoming_today ?? null;
  const upcomingIsNow = systemStatus?.upcoming_is_now ?? false;

  const handleJumpToUpcoming = () => {
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;
    setCalendarSelectedDate(upcoming?.date || todayIso);
    setCalendarViewMode("day");
    setActiveTab("kalender");
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95">
      {/* Links / Mitte: Sidebar-Button, Branding & Haupttabs */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={toggleSidebar}
          title={sidebarCollapsed ? "Seitenleiste ausklappen" : "Seitenleiste einklappen"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-5 w-5" />
          ) : (
            <PanelLeftClose className="h-5 w-5" />
          )}
        </button>

        <div className="hidden items-center gap-2 pr-2 sm:flex">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm shadow-indigo-500/30">
            <Cpu className="h-4 w-4" />
          </div>
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-zinc-100">
            Personal OS
          </span>
        </div>

        {/* Haupt-Navigationstabs (touch-optimiert & scrollbar für Tablet Split-Screen) */}
        <nav
          aria-label="Hauptnavigation"
          className="flex items-center gap-1 overflow-x-auto py-1 no-scrollbar"
        >
          {MAIN_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition sm:text-sm ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/25"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Ganz rechts: Nächster Termin heute + Live-Datum & Uhrzeit */}
      <div className="flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={handleJumpToUpcoming}
          title="Zum Tageskalender springen"
          className="hidden max-w-[230px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs transition hover:border-indigo-400 hover:bg-slate-100 md:flex lg:max-w-[280px] dark:border-zinc-800 dark:bg-zinc-800/60 dark:hover:border-indigo-500/50 dark:hover:bg-zinc-800"
        >
          {upcoming ? (
            <>
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  upcomingIsNow
                    ? "animate-pulse bg-amber-500"
                    : upcoming.category === "local"
                    ? "bg-emerald-500"
                    : "bg-indigo-500"
                }`}
              />
              <div className="min-w-0 truncate">
                <span className="font-semibold text-slate-900 dark:text-zinc-100">
                  {upcomingIsNow ? "Jetzt" : upcoming.start_time}
                </span>
                <span className="mx-1 text-slate-400 dark:text-zinc-500">·</span>
                <span className="text-slate-700 dark:text-zinc-300">{upcoming.title}</span>
              </div>
            </>
          ) : (
            <>
              <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-zinc-500" />
              <span className="truncate text-slate-500 dark:text-zinc-400">
                Heute keine weiteren Termine
              </span>
            </>
          )}
        </button>

        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-800/50">
          <Clock className="hidden h-3.5 w-3.5 text-indigo-500 sm:block" />
          <div className="flex flex-col text-right leading-tight">
            <span className="font-mono text-xs font-semibold text-slate-900 sm:text-sm dark:text-zinc-100">
              {timeFormatted}
            </span>
            <span className="hidden text-[11px] text-slate-500 sm:block dark:text-zinc-400">
              {dateFormatted}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
};
