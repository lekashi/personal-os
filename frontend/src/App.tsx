import React from "react";
import { AppProvider, useApp } from "./context/AppContext";
import { VoiceProvider } from "./context/VoiceContext";
import { BottomStatusBar } from "./components/layout/BottomStatusBar";
import { BrightnessLayer } from "./components/layout/BrightnessLayer";
import { EmailNotificationWatcher } from "./components/layout/EmailNotificationWatcher";
import { MiniVoiceBar } from "./components/layout/MiniVoiceBar";
import { ReminderWatcher } from "./components/layout/ReminderWatcher";
import { Sidebar } from "./components/layout/Sidebar";
import { TopBar } from "./components/layout/TopBar";
import { CalendarTab } from "./components/tabs/CalendarTab";
import { ChatTab } from "./components/tabs/ChatTab";
import { DashboardTab } from "./components/tabs/DashboardTab";
import { HomeTab } from "./components/tabs/HomeTab";
import { MemoryTab } from "./components/tabs/MemoryTab";
import { SettingsTab } from "./components/tabs/SettingsTab";
import { StudyTab } from "./components/tabs/StudyTab";

const MasterShell: React.FC = () => {
  const { activeTab } = useApp();

  const renderActiveContent = () => {
    switch (activeTab) {
      case "home":
        return <HomeTab />;
      case "chat":
        return <ChatTab />;
      case "dashboard":
        return <DashboardTab />;
      case "kalender":
        return <CalendarTab />;
      case "studium":
        return <StudyTab />;
      case "gedaechtnis":
        return <MemoryTab />;
      case "einstellungen":
        return <SettingsTab />;
      default:
        return <ChatTab />;
    }
  };

  return (
    <BrightnessLayer>
      <div className="flex h-full w-full flex-col bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
        {/* 1. Obere Navigationsleiste */}
        <TopBar />

        {/* Mittlerer Bereich: 2. Linke Seitenleiste + 3. Hauptbereich */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar />
          <main className="min-w-0 flex-1 overflow-hidden">{renderActiveContent()}</main>
        </div>

        {/* 4. Untere permanente Status-Leiste + Persistente Mini-Voice-Leiste */}
        <MiniVoiceBar />
        <BottomStatusBar />
        <ReminderWatcher />
        <EmailNotificationWatcher />
      </div>
    </BrightnessLayer>
  );
};

export const App: React.FC = () => {
  return (
    <AppProvider>
      <VoiceProvider>
        <MasterShell />
      </VoiceProvider>
    </AppProvider>
  );
};

export default App;
