import React, { useEffect, useRef, useState } from "react";
import { Bell, Clock, X } from "lucide-react";
import { api } from "../../services/api";
import type { CalendarOccurrence } from "../../types";

function playReminderChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1174.66, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.48);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // AudioContext ggf. noch nicht durch Nutzerinteraktion entsperrt
  }
}

export const ReminderWatcher: React.FC = () => {
  const [popups, setPopups] = useState<CalendarOccurrence[]>([]);
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let active = true;

    const checkDueReminders = async () => {
      try {
        const dueList = await api.getDueCalendarReminders();
        if (!active || dueList.length === 0) return;

        for (const occ of dueList) {
          if (seenIdsRef.current.has(occ.id)) continue;
          seenIdsRef.current.add(occ.id);

          // 1. Echte Browser-Benachrichtigung (Web Notification API)
          if (
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            try {
              new Notification(`Erinnerung: ${occ.title}`, {
                body: `Beginnt um ${occ.start_time} Uhr${
                  occ.reminder_minutes ? ` (in ${occ.reminder_minutes} Min.)` : ""
                }`,
                icon: "/icon.svg",
              });
            } catch {
              // ignore
            }
          }

          // 2. Kurzer Signalton + In-App-Popup
          playReminderChime();
          setPopups((prev) =>
            prev.some((p) => p.id === occ.id) ? prev : [occ, ...prev].slice(0, 4)
          );

          // 3. Im Backend als benachrichtigt markieren (notified = true)
          void api.markCalendarEventNotified(occ.id).catch(() => undefined);
        }
      } catch {
        // Offline-Phase ignorieren
      }
    };

    void checkDueReminders();
    const timer = window.setInterval(() => {
      void checkDueReminders();
    }, 30_000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  if (popups.length === 0) return null;

  return (
    <div className="fixed right-4 top-16 z-[100] flex w-80 max-w-[92vw] flex-col gap-2.5">
      {popups.map((occ) => (
        <div
          key={occ.id}
          className="rounded-2xl border border-indigo-500/50 bg-white p-4 shadow-2xl ring-1 ring-indigo-500/20 dark:bg-zinc-900"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Bell className="h-4 w-4 animate-bounce" />
              <span className="text-xs font-bold uppercase tracking-wider">
                Termin-Erinnerung
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPopups((prev) => prev.filter((p) => p.id !== occ.id))}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <h3 className="mt-1.5 text-sm font-bold text-slate-900 dark:text-zinc-100">
            {occ.title}
          </h3>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
            <Clock className="h-3.5 w-3.5" />
            <span>
              Heute, {occ.start_time} – {occ.end_time} Uhr
            </span>
          </p>
        </div>
      ))}
    </div>
  );
};
