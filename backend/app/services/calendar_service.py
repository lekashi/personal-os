from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta
from sqlalchemy.orm import Session

from ..config import APP_TZ
from ..models import CalendarEvent
from ..schemas import CalendarOccurrenceOut, ConflictItemOut


def _parse_date(d_str: str) -> date:
    return date.fromisoformat(d_str)


def _add_months(base: date, months: int) -> date:
    month_index = base.month - 1 + months
    year = base.year + month_index // 12
    month = month_index % 12 + 1
    max_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(base.day, max_day))


def _event_occurs_on_range(
    ev: CalendarEvent,
    range_start: date,
    range_end: date,
) -> list[date]:
    """Berechnet alle konkreten Auftrittsdaten eines Termins im Zeitraum [range_start, range_end]."""
    try:
        ev_start = _parse_date(ev.date)
    except ValueError:
        return []

    if ev_start > range_end:
        return []

    effective_end = range_end
    if ev.recurrence_end:
        try:
            rec_end = _parse_date(ev.recurrence_end)
            if rec_end < effective_end:
                effective_end = rec_end
        except ValueError:
            pass

    if effective_end < range_start or ev_start > effective_end:
        return []

    rec = ev.recurrence or "none"
    if rec == "none":
        if range_start <= ev_start <= effective_end:
            return [ev_start]
        return []

    occurrences: list[date] = []

    if rec == "daily":
        current = max(ev_start, range_start)
        while current <= effective_end:
            occurrences.append(current)
            current += timedelta(days=1)

    elif rec in ("weekly", "biweekly"):
        step_days = 7 if rec == "weekly" else 14
        if range_start > ev_start:
            diff = (range_start - ev_start).days
            jumps = diff // step_days
            current = ev_start + timedelta(days=jumps * step_days)
            if current < range_start:
                current += timedelta(days=step_days)
        else:
            current = ev_start
        while current <= effective_end:
            occurrences.append(current)
            current += timedelta(days=step_days)

    elif rec == "monthly":
        months_offset = max(
            0,
            (range_start.year - ev_start.year) * 12 + (range_start.month - ev_start.month) - 1,
        )
        while True:
            candidate = _add_months(ev_start, months_offset)
            if candidate > effective_end:
                break
            if candidate >= range_start and candidate >= ev_start:
                occurrences.append(candidate)
            months_offset += 1

    elif rec == "yearly":
        years_offset = max(0, range_start.year - ev_start.year)
        while True:
            candidate = _add_months(ev_start, years_offset * 12)
            if candidate > effective_end:
                break
            if candidate >= range_start and candidate >= ev_start:
                occurrences.append(candidate)
            years_offset += 1

    return occurrences


def _to_occurrence(ev: CalendarEvent, occ_date: date) -> CalendarOccurrenceOut:
    occ_iso = occ_date.isoformat()
    return CalendarOccurrenceOut(
        id=ev.id,
        title=ev.title,
        description=ev.description or "",
        date=occ_iso,
        base_date=ev.date,
        start_time=ev.start_time,
        end_time=ev.end_time,
        category="external" if ev.category == "external" else "local",
        recurrence=ev.recurrence,  # type: ignore[arg-type]
        recurrence_end=ev.recurrence_end,
        location=ev.location,
        completed=bool(ev.completed),
        reminder_minutes=ev.reminder_minutes,
        notified=bool(ev.notified),
        is_recurring_instance=(ev.recurrence != "none" and occ_iso != ev.date),
    )


def list_occurrences_in_range(
    db: Session,
    start_str: str,
    end_str: str,
    category: str | None = None,
) -> list[CalendarOccurrenceOut]:
    range_start = _parse_date(start_str)
    range_end = _parse_date(end_str)
    if range_end < range_start:
        range_start, range_end = range_end, range_start

    query = db.query(CalendarEvent)
    if category in ("local", "external"):
        query = query.filter(CalendarEvent.category == category)

    all_events = query.all()
    results: list[CalendarOccurrenceOut] = []

    for ev in all_events:
        for occ_date in _event_occurs_on_range(ev, range_start, range_end):
            results.append(_to_occurrence(ev, occ_date))

    results.sort(key=lambda item: (item.date, item.start_time, item.end_time, item.title.lower()))
    return results


def times_overlap(start_a: str, end_a: str, start_b: str, end_b: str) -> bool:
    """Prüft echte Zeitüberschneidung zweier HH:MM-Intervalle am selben Tag."""
    return start_a < end_b and end_a > start_b


def find_conflicts(
    db: Session,
    target_date: str,
    start_time: str,
    end_time: str,
    exclude_event_id: str | None = None,
) -> list[ConflictItemOut]:
    day_occurrences = list_occurrences_in_range(db, target_date, target_date)
    conflicts: list[ConflictItemOut] = []

    for occ in day_occurrences:
        if exclude_event_id and occ.id == exclude_event_id:
            continue
        if times_overlap(start_time, end_time, occ.start_time, occ.end_time):
            conflicts.append(
                ConflictItemOut(
                    id=occ.id,
                    title=occ.title,
                    date=occ.date,
                    start_time=occ.start_time,
                    end_time=occ.end_time,
                    category=occ.category,
                    recurrence=occ.recurrence,
                )
            )
    return conflicts


def get_upcoming_today(db: Session) -> tuple[CalendarOccurrenceOut | None, bool]:
    """Ermittelt den aktuell laufenden oder nächsten anstehenden Termin des heutigen Tages."""
    now_local = datetime.now(APP_TZ)
    today_str = now_local.date().isoformat()
    now_hm = now_local.strftime("%H:%M")

    today_events = list_occurrences_in_range(db, today_str, today_str)
    # 1. Aktuell laufender Termin?
    for occ in today_events:
        if not occ.completed and occ.start_time <= now_hm < occ.end_time:
            return occ, True

    # 2. Nächster anstehender Termin heute?
    for occ in today_events:
        if not occ.completed and occ.start_time >= now_hm:
            return occ, False

    return None, False


def get_due_reminders(db: Session) -> list[CalendarOccurrenceOut]:
    """
    Liefert alle heutigen Termine, die eine Erinnerung (reminder_minutes) haben,
    noch nicht benachrichtigt wurden (notified=False) und deren Erinnerungszeitpunkt erreicht ist.
    """
    now_local = datetime.now(APP_TZ)
    today_str = now_local.date().isoformat()
    today_events = list_occurrences_in_range(db, today_str, today_str)
    due: list[CalendarOccurrenceOut] = []

    for occ in today_events:
        if occ.completed or occ.notified or occ.reminder_minutes is None:
            continue
        try:
            sh, sm = [int(x) for x in occ.start_time.split(":")]
            eh, em = [int(x) for x in occ.end_time.split(":")]
            start_dt = now_local.replace(hour=sh, minute=sm, second=0, microsecond=0)
            end_dt = now_local.replace(hour=eh, minute=em, second=0, microsecond=0)
            trigger_dt = start_dt - timedelta(minutes=max(0, occ.reminder_minutes))
            if trigger_dt <= now_local <= end_dt:
                due.append(occ)
        except Exception:
            continue

    return due
