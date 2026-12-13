import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Loader2,
  MapPin,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import type {
  CalendarCategory,
  CalendarConflictItem,
  CalendarEventInput,
  CalendarOccurrence,
  RecurrenceType,
} from "../../types";

const WEEKDAYS_DE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  none: "Keine Wiederholung",
  daily: "Täglich",
  weekly: "Wöchentlich",
  biweekly: "Alle 2 Wochen",
  monthly: "Monatlich",
  yearly: "Jährlich",
};

const QUICK_TEMPLATES: Array<{
  title: string;
  category: CalendarCategory;
  recurrence: RecurrenceType;
  durationMin: number;
}> = [
  { title: "Saugen", category: "local", recurrence: "weekly", durationMin: 30 },
  { title: "Bettwäsche wechseln", category: "local", recurrence: "biweekly", durationMin: 30 },
  { title: "Lern-Erinnerung / Skript", category: "local", recurrence: "none", durationMin: 90 },
  { title: "Vorlesung / Termin", category: "external", recurrence: "weekly", durationMin: 90 },
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function buildMonthGrid(year: number, monthIndex: number): Array<{ dateIso: string; inMonth: boolean }> {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // Montag = 0 ... Sonntag = 6
  const startWeekday = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, monthIndex, 1 - startWeekday);

  const cells: Array<{ dateIso: string; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      dateIso: toIsoDate(d),
      inMonth: d.getMonth() === monthIndex,
    });
  }
  return cells;
}

function addMinutesToHm(hm: string, minutes: number): string {
  const [h, m] = hm.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, (h || 0) * 60 + (m || 0) + minutes);
  const nh = String(Math.floor(total / 60)).padStart(2, "0");
  const nm = String(total % 60).padStart(2, "0");
  return `${nh}:${nm}`;
}

export const CalendarTab: React.FC = () => {
  const {
    calendarViewMode,
    setCalendarViewMode,
    calendarSelectedDate,
    setCalendarSelectedDate,
    showLocalCalendar,
    setShowLocalCalendar,
    showExternalCalendar,
    setShowExternalCalendar,
    newEventModalTrigger,
    calendarRefreshCounter,
    refreshStatus,
  } = useApp();

  const selectedDateObj = useMemo(() => parseIsoDate(calendarSelectedDate), [calendarSelectedDate]);
  const [visibleYear, setVisibleYear] = useState<number>(selectedDateObj.getFullYear());
  const [visibleMonth, setVisibleMonth] = useState<number>(selectedDateObj.getMonth());

  const [events, setEvents] = useState<CalendarOccurrence[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  // Modal State (Erstellen / Bearbeiten)
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [form, setForm] = useState<CalendarEventInput>({
    title: "",
    description: "",
    date: calendarSelectedDate,
    start_time: "10:00",
    end_time: "11:00",
    category: "local",
    recurrence: "none",
    recurrence_end: "",
    location: "",
    completed: false,
    reminder_minutes: null,
  });

  const [liveConflicts, setLiveConflicts] = useState<CalendarConflictItem[]>([]);
  const [blockingConflicts, setBlockingConflicts] = useState<CalendarConflictItem[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  const prevTriggerRef = useRef<number>(newEventModalTrigger);

  useEffect(() => {
    setVisibleYear(selectedDateObj.getFullYear());
    setVisibleMonth(selectedDateObj.getMonth());
  }, [selectedDateObj]);

  const monthCells = useMemo(
    () => buildMonthGrid(visibleYear, visibleMonth),
    [visibleYear, visibleMonth]
  );

  const rangeStart = monthCells[0].dateIso;
  const rangeEnd = monthCells[monthCells.length - 1].dateIso;

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listCalendarEvents(rangeStart, rangeEnd);
      setEvents(list);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [rangeEnd, rangeStart]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents, calendarRefreshCounter]);

  const openCreateModal = useCallback(
    (dateIso?: string, defaultStart = "10:00") => {
      const targetDate = dateIso || calendarSelectedDate;
      setEditingEventId(null);
      setForm({
        title: "",
        description: "",
        date: targetDate,
        start_time: defaultStart,
        end_time: addMinutesToHm(defaultStart, 60),
        category: "local",
        recurrence: "none",
        recurrence_end: "",
        location: "",
        completed: false,
        reminder_minutes: 15,
      });
      setLiveConflicts([]);
      setBlockingConflicts(null);
      setFormError(null);
      setModalOpen(true);
    },
    [calendarSelectedDate]
  );

  // Reaktion auf den "Neuer Termin"-Button in der linken Sidebar
  useEffect(() => {
    if (newEventModalTrigger !== prevTriggerRef.current) {
      prevTriggerRef.current = newEventModalTrigger;
      openCreateModal(calendarSelectedDate);
    }
  }, [calendarSelectedDate, newEventModalTrigger, openCreateModal]);

  const openEditModal = (occ: CalendarOccurrence) => {
    setEditingEventId(occ.id);
    setForm({
      title: occ.title,
      description: occ.description || "",
      date: occ.base_date,
      start_time: occ.start_time,
      end_time: occ.end_time,
      category: occ.category,
      recurrence: occ.recurrence,
      recurrence_end: occ.recurrence_end || "",
      location: occ.location || "",
      completed: occ.completed,
      reminder_minutes: occ.reminder_minutes ?? null,
    });
    setLiveConflicts([]);
    setBlockingConflicts(null);
    setFormError(null);
    setModalOpen(true);
  };

  // Automatische Live-Konflikterkennung im Backend beim Ändern von Datum/Uhrzeit im Modal
  useEffect(() => {
    if (!modalOpen) return;
    if (!form.date || !form.start_time || !form.end_time || form.end_time <= form.start_time) {
      setLiveConflicts([]);
      return;
    }

    const timer = window.setTimeout(() => {
      api
        .checkCalendarConflicts({
          date: form.date,
          start_time: form.start_time,
          end_time: form.end_time,
          exclude_event_id: editingEventId,
        })
        .then((res) => {
          setLiveConflicts(res.conflicts);
        })
        .catch(() => undefined);
    }, 220);

    return () => window.clearTimeout(timer);
  }, [modalOpen, form.date, form.start_time, form.end_time, editingEventId]);

  const filteredEvents = useMemo(
    () =>
      events.filter((ev) => {
        if (ev.category === "local" && !showLocalCalendar) return false;
        if (ev.category === "external" && !showExternalCalendar) return false;
        return true;
      }),
    [events, showLocalCalendar, showExternalCalendar]
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarOccurrence[]>();
    for (const ev of filteredEvents) {
      const arr = map.get(ev.date) || [];
      arr.push(ev);
      map.set(ev.date, arr);
    }
    return map;
  }, [filteredEvents]);

  const selectedDayEvents = useMemo(
    () => eventsByDate.get(calendarSelectedDate) || [],
    [calendarSelectedDate, eventsByDate]
  );

  const todayIso = toIsoDate(new Date());

  const handleNavigate = (direction: -1 | 1) => {
    if (calendarViewMode === "month") {
      const next = new Date(visibleYear, visibleMonth + direction, 1);
      setVisibleYear(next.getFullYear());
      setVisibleMonth(next.getMonth());
      setCalendarSelectedDate(toIsoDate(next));
    } else {
      const d = parseIsoDate(calendarSelectedDate);
      d.setDate(d.getDate() + direction);
      setCalendarSelectedDate(toIsoDate(d));
    }
  };

  const handleSubmit = async (forceSave = false) => {
    if (!form.title.trim()) {
      setFormError("Bitte gib einen Titel für den Termin ein.");
      return;
    }
    if (form.end_time <= form.start_time) {
      setFormError("Die Endzeit muss nach der Startzeit liegen.");
      return;
    }

    setSaving(true);
    setFormError(null);

    const payload: CalendarEventInput = {
      ...form,
      title: form.title.trim(),
      recurrence_end: form.recurrence !== "none" && form.recurrence_end ? form.recurrence_end : null,
      location: form.location?.trim() || null,
      force: forceSave,
    };

    try {
      if (editingEventId) {
        await api.updateCalendarEvent(editingEventId, payload);
      } else {
        await api.createCalendarEvent(payload);
      }
      setModalOpen(false);
      setBlockingConflicts(null);
      await Promise.all([loadEvents(), refreshStatus()]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.conflicts) {
        setBlockingConflicts(err.conflicts);
      } else if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError("Termin konnte nicht gespeichert werden.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (eventId: string) => {
    setSaving(true);
    try {
      await api.deleteCalendarEvent(eventId);
      setModalOpen(false);
      await Promise.all([loadEvents(), refreshStatus()]);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Löschen fehlgeschlagen.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCompleted = async (e: React.MouseEvent, occ: CalendarOccurrence) => {
    e.stopPropagation();
    try {
      await api.toggleCalendarEventComplete(occ.id);
      await Promise.all([loadEvents(), refreshStatus()]);
    } catch {
      // ignore
    }
  };

  const monthTitle = new Date(visibleYear, visibleMonth, 1).toLocaleDateString("de-DE", {
    month: "long",
    year: "numeric",
  });

  const dayTitle = selectedDateObj.toLocaleDateString("de-DE", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  const displayedConflicts = blockingConflicts || liveConflicts;

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-zinc-950">
      {/* Obere Kalender-Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleNavigate(-1)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCalendarSelectedDate(todayIso)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Heute
          </button>
          <button
            type="button"
            onClick={() => handleNavigate(1)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <h1 className="ml-1 text-sm font-bold text-slate-900 sm:text-base dark:text-zinc-100">
            {calendarViewMode === "month" ? monthTitle : dayTitle}
          </h1>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />}
        </div>

        {/* Rechts: Zwei-Ebenen-Filter-Chips, Ansichtsumschalter & Neuer Termin */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLocalCalendar(!showLocalCalendar)}
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              showLocalCalendar
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-slate-200 bg-slate-100 text-slate-400 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-500"
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span>Lokal (Routinen)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExternalCalendar(!showExternalCalendar)}
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              showExternalCalendar
                ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                : "border-slate-200 bg-slate-100 text-slate-400 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-500"
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-indigo-500" />
            <span>Extern / Sync</span>
          </button>

          <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-zinc-800 dark:bg-zinc-800">
            <button
              type="button"
              onClick={() => setCalendarViewMode("month")}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                calendarViewMode === "month"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100"
                  : "text-slate-500 dark:text-zinc-400"
              }`}
            >
              Monat
            </button>
            <button
              type="button"
              onClick={() => setCalendarViewMode("day")}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                calendarViewMode === "day"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100"
                  : "text-slate-500 dark:text-zinc-400"
              }`}
            >
              Tag
            </button>
          </div>

          <button
            type="button"
            onClick={() => openCreateModal(calendarSelectedDate)}
            className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 sm:text-sm"
          >
            <Plus className="h-4 w-4" />
            <span>Termin</span>
          </button>
        </div>
      </div>

      {/* Hauptbereich: Monatsansicht + Tages-Seitenpanel ODER Vollbild-Tagesansicht */}
      {calendarViewMode === "month" ? (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Monatsraster */}
          <div className="flex min-h-0 flex-1 flex-col p-3">
            <div className="grid grid-cols-7 pb-1.5 text-center text-xs font-semibold text-slate-500 dark:text-zinc-400">
              {WEEKDAYS_DE.map((wd) => (
                <div key={wd}>{wd}</div>
              ))}
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 gap-1.5">
              {monthCells.map((cell) => {
                const dayEvents = eventsByDate.get(cell.dateIso) || [];
                const isToday = cell.dateIso === todayIso;
                const isSelected = cell.dateIso === calendarSelectedDate;
                const dayNum = Number(cell.dateIso.slice(8, 10));

                return (
                  <div
                    key={cell.dateIso}
                    onClick={() => setCalendarSelectedDate(cell.dateIso)}
                    onDoubleClick={() => openCreateModal(cell.dateIso)}
                    className={`flex min-h-[68px] cursor-pointer flex-col rounded-xl border p-1.5 transition ${
                      isSelected
                        ? "border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/40 dark:border-indigo-500 dark:bg-indigo-500/10"
                        : cell.inMonth
                        ? "border-slate-200 bg-white hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-900/80 dark:hover:border-zinc-700"
                        : "border-slate-100 bg-slate-50/60 opacity-50 dark:border-zinc-900 dark:bg-zinc-950/60"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                          isToday
                            ? "bg-indigo-600 text-white"
                            : "text-slate-700 dark:text-zinc-300"
                        }`}
                      >
                        {dayNum}
                      </span>
                      {dayEvents.length > 0 && (
                        <span className="text-[10px] font-medium text-slate-400 dark:text-zinc-500">
                          {dayEvents.length}
                        </span>
                      )}
                    </div>

                    <div className="mt-1 space-y-0.5 overflow-hidden">
                      {dayEvents.slice(0, 3).map((ev) => (
                        <div
                          key={`${ev.id}_${ev.date}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal(ev);
                          }}
                          className={`truncate rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            ev.completed ? "line-through opacity-55 " : ""
                          }${
                            ev.category === "local"
                              ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                              : "bg-indigo-500/15 text-indigo-800 dark:text-indigo-300"
                          }`}
                        >
                          {ev.start_time} {ev.title}
                        </div>
                      ))}
                      {dayEvents.length > 3 && (
                        <div className="px-1 text-[10px] font-medium text-slate-400 dark:text-zinc-500">
                          +{dayEvents.length - 3} weitere
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Kompakte Tages-Agenda rechts neben dem Monat (für Desktop & Galaxy Tab S8 Landscape) */}
          <div className="flex w-full shrink-0 flex-col border-t border-slate-200 bg-white p-4 lg:w-80 lg:border-l lg:border-t-0 dark:border-zinc-800 dark:bg-zinc-900/70">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {selectedDateObj.toLocaleDateString("de-DE", {
                    weekday: "short",
                    day: "2-digit",
                    month: "long",
                  })}
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {selectedDayEvents.length}{" "}
                  {selectedDayEvents.length === 1 ? "Eintrag" : "Einträge"}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCalendarViewMode("day")}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Tagesansicht
                </button>
                <button
                  type="button"
                  onClick={() => openCreateModal(calendarSelectedDate)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
                  title="Termin an diesem Tag hinzufügen"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-3 flex-1 space-y-2 overflow-y-auto">
              {selectedDayEvents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400 dark:border-zinc-800 dark:text-zinc-500">
                  Keine Termine für diesen Tag.
                </div>
              ) : (
                selectedDayEvents.map((ev) => (
                  <div
                    key={`${ev.id}_${ev.date}`}
                    onClick={() => openEditModal(ev)}
                    className={`cursor-pointer rounded-xl border p-3 transition hover:shadow-sm ${
                      ev.category === "local"
                        ? "border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-500/60"
                        : "border-indigo-500/30 bg-indigo-500/5 hover:border-indigo-500/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              ev.category === "local" ? "bg-emerald-500" : "bg-indigo-500"
                            }`}
                          />
                          <span className="text-slate-600 dark:text-zinc-400">
                            {ev.start_time} – {ev.end_time}
                          </span>
                          {ev.recurrence !== "none" && (
                            <Repeat className="h-3 w-3 text-slate-400" />
                          )}
                        </div>
                        <p
                          className={`mt-0.5 truncate text-sm font-semibold text-slate-900 dark:text-zinc-100 ${
                            ev.completed ? "line-through opacity-55" : ""
                          }`}
                        >
                          {ev.title}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => void handleToggleCompleted(e, ev)}
                        title={ev.completed ? "Als offen markieren" : "Als erledigt abhaken"}
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition ${
                          ev.completed
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-slate-300 text-transparent hover:border-emerald-500 dark:border-zinc-700"
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ==================== VOLLBILD-TAGESANSICHT ==================== */
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  Tagesplan · {dayTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Lokale Routinen (Grün) & Externe/Sync-Termine (Indigo)
                </p>
              </div>
              <button
                type="button"
                onClick={() => openCreateModal(calendarSelectedDate)}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <Plus className="h-4 w-4" />
                <span>Neuer Eintrag</span>
              </button>
            </div>

            {selectedDayEvents.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 py-16 text-center dark:border-zinc-800 dark:bg-zinc-900/40">
                <CalendarIcon className="mx-auto h-10 w-10 text-slate-300 dark:text-zinc-700" />
                <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-zinc-300">
                  Keine Termine an diesem Tag
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  Lege eine interne Routine (z. B. Saugen, Lern-Block) oder einen allgemeinen Termin an.
                </p>
              </div>
            ) : (
              selectedDayEvents.map((ev) => (
                <div
                  key={`${ev.id}_${ev.date}`}
                  className={`flex items-start justify-between gap-4 rounded-2xl border bg-white p-4 shadow-sm transition dark:bg-zinc-900 ${
                    ev.category === "local"
                      ? "border-l-4 border-slate-200 border-l-emerald-500 dark:border-zinc-800 dark:border-l-emerald-500"
                      : "border-l-4 border-slate-200 border-l-indigo-500 dark:border-zinc-800 dark:border-l-indigo-500"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <button
                      type="button"
                      onClick={(e) => void handleToggleCompleted(e, ev)}
                      title={ev.completed ? "Als offen markieren" : "Als erledigt markieren"}
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition ${
                        ev.completed
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : "border-slate-300 hover:border-emerald-500 dark:border-zinc-700"
                      }`}
                    >
                      {ev.completed && <Check className="h-3.5 w-3.5" />}
                    </button>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-slate-700 dark:text-zinc-300">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {ev.start_time} – {ev.end_time}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            ev.category === "local"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                          }`}
                        >
                          {ev.category === "local"
                            ? "Lokaler App-Kalender"
                            : "Externer / Sync-Kalender"}
                        </span>
                        {ev.recurrence !== "none" && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
                            <Repeat className="h-3 w-3" />
                            {RECURRENCE_LABELS[ev.recurrence]}
                          </span>
                        )}
                      </div>

                      <h3
                        className={`mt-1 text-base font-bold text-slate-900 dark:text-zinc-100 ${
                          ev.completed ? "line-through opacity-55" : ""
                        }`}
                      >
                        {ev.title}
                      </h3>

                      {ev.location && (
                        <p className="mt-1 flex items-center gap-1 text-xs text-slate-500 dark:text-zinc-400">
                          <MapPin className="h-3.5 w-3.5" />
                          <span>{ev.location}</span>
                        </p>
                      )}

                      {ev.description && (
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                          {ev.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openEditModal(ev)}
                    className="flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Bearbeiten</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== MODAL: TERMIN ERSTELLEN / BEARBEITEN ==================== */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-zinc-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                {editingEventId ? "Termin bearbeiten" : "Neuen Termin anlegen"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Schnellvorlagen für Routinen beim Neuanlegen */}
            {!editingEventId && (
              <div className="mt-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Schnellvorlagen
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {QUICK_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.title}
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          title: tpl.title,
                          category: tpl.category,
                          recurrence: tpl.recurrence,
                          end_time: addMinutesToHm(prev.start_time, tpl.durationMin),
                        }))
                      }
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                    >
                      + {tpl.title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 space-y-3.5">
              {/* Kategorie: Zwei-Ebenen-System */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  Kalender-Ebene
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, category: "local" })}
                    className={`flex flex-col rounded-xl border p-2.5 text-left text-xs transition ${
                      form.category === "local"
                        ? "border-emerald-500 bg-emerald-500/10 text-emerald-900 ring-1 ring-emerald-500/40 dark:text-emerald-200"
                        : "border-slate-200 text-slate-600 dark:border-zinc-700 dark:text-zinc-400"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-bold">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      Lokaler App-Kalender
                    </span>
                    <span className="mt-0.5 text-[11px] opacity-80">
                      Routinen & interne Erinnerungen
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setForm({ ...form, category: "external" })}
                    className={`flex flex-col rounded-xl border p-2.5 text-left text-xs transition ${
                      form.category === "external"
                        ? "border-indigo-500 bg-indigo-500/10 text-indigo-900 ring-1 ring-indigo-500/40 dark:text-indigo-200"
                        : "border-slate-200 text-slate-600 dark:border-zinc-700 dark:text-zinc-400"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-bold">
                      <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
                      Externer / Sync-Kalender
                    </span>
                    <span className="mt-0.5 text-[11px] opacity-80">
                      Allgemeine Termine (Sync-ready)
                    </span>
                  </button>
                </div>
              </div>

              {/* Titel */}
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  Titel
                </label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="z. B. Saugen, Bettwäsche wechseln, Projekt-Meeting…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              {/* Datum & Uhrzeiten */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Datum
                  </label>
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => {
                      setForm({ ...form, date: e.target.value });
                      setBlockingConflicts(null);
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Startzeit
                  </label>
                  <input
                    type="time"
                    value={form.start_time}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        start_time: nextStart,
                        end_time:
                          prev.end_time <= nextStart
                            ? addMinutesToHm(nextStart, 60)
                            : prev.end_time,
                      }));
                      setBlockingConflicts(null);
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Endzeit
                  </label>
                  <input
                    type="time"
                    value={form.end_time}
                    onChange={(e) => {
                      setForm({ ...form, end_time: e.target.value });
                      setBlockingConflicts(null);
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
              </div>

              {/* Wiederholung */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Wiederholung
                  </label>
                  <select
                    value={form.recurrence}
                    onChange={(e) =>
                      setForm({ ...form, recurrence: e.target.value as RecurrenceType })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  >
                    {(Object.keys(RECURRENCE_LABELS) as RecurrenceType[]).map((key) => (
                      <option key={key} value={key}>
                        {RECURRENCE_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>

                {form.recurrence !== "none" && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                      Wiederholen bis (optional)
                    </label>
                    <input
                      type="date"
                      value={form.recurrence_end || ""}
                      onChange={(e) => setForm({ ...form, recurrence_end: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                    />
                  </div>
                )}
              </div>

              {/* Ort & Erinnerung */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Ort (optional)
                  </label>
                  <input
                    type="text"
                    value={form.location || ""}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    placeholder="z. B. Zuhause, Hörsaal B, Online…"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Erinnerung (Benachrichtigung)
                  </label>
                  <select
                    value={form.reminder_minutes ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        reminder_minutes: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  >
                    <option value="">Keine Erinnerung</option>
                    <option value="5">5 Minuten vorher</option>
                    <option value="10">10 Minuten vorher</option>
                    <option value="15">15 Minuten vorher</option>
                    <option value="30">30 Minuten vorher</option>
                    <option value="60">1 Stunde vorher</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  Beschreibung / Notiz (optional)
                </label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Details zum Termin…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              {/* AUTOMATISCHE BACKEND-KONFLIKTERKENNUNG WARNUNG */}
              {displayedConflicts.length > 0 && (
                <div className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-xs text-amber-950 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                    <div className="flex-1">
                      <p className="font-bold">
                        Zeitkonflikt erkannt ({displayedConflicts.length}{" "}
                        {displayedConflicts.length === 1
                          ? "kollidierender Termin"
                          : "kollidierende Termine"}
                        ):
                      </p>
                      <ul className="mt-1.5 space-y-1">
                        {displayedConflicts.map((c) => (
                          <li
                            key={`${c.id}_${c.start_time}`}
                            className="flex items-center gap-2 rounded-lg bg-amber-500/15 px-2.5 py-1.5 font-medium"
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                c.category === "local" ? "bg-emerald-500" : "bg-indigo-500"
                              }`}
                            />
                            <span>
                              {c.start_time} – {c.end_time}: <strong>{c.title}</strong> (
                              {c.category === "local" ? "Lokal" : "Extern"})
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 opacity-90">
                        Du kannst die Uhrzeit anpassen oder den Termin trotz Überschneidung bewusst
                        speichern.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {formError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {formError}
                </div>
              )}
            </div>

            {/* Modal-Footer-Buttons */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-zinc-800">
              {editingEventId ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDelete(editingEventId)}
                  className="flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Löschen</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Abbrechen
                </button>

                {displayedConflicts.length > 0 ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSubmit(true)}
                    className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-amber-500 disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>Trotz Konflikt speichern</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSubmit(false)}
                    className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>Speichern</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
