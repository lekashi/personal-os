from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import CalendarEvent
from ..schemas import (
    CalendarEventCreateRequest,
    CalendarEventUpdateRequest,
    CalendarOccurrenceOut,
    ConflictCheckRequest,
    ConflictCheckResponse,
)
from ..services.calendar_service import (
    find_conflicts,
    get_due_reminders,
    get_upcoming_today,
    list_occurrences_in_range,
)
from ..services.settings_service import touch_auto_sync

router = APIRouter(prefix="/api/calendar", tags=["Calendar"])


def _validate_time_order(start_time: str, end_time: str) -> None:
    if end_time <= start_time:
        raise HTTPException(
            status_code=422,
            detail={
                "message": "Die Endzeit muss nach der Startzeit liegen.",
                "code": "INVALID_TIME_RANGE",
            },
        )


def _event_to_base_occurrence(ev: CalendarEvent) -> CalendarOccurrenceOut:
    return CalendarOccurrenceOut(
        id=ev.id,
        title=ev.title,
        description=ev.description or "",
        date=ev.date,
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
        is_recurring_instance=False,
    )


@router.get("/events", response_model=list[CalendarOccurrenceOut])
def get_calendar_events(
    start: str = Query(..., description="Startdatum YYYY-MM-DD"),
    end: str = Query(..., description="Enddatum YYYY-MM-DD"),
    category: str | None = Query(default=None, description="local | external"),
    db: Session = Depends(get_db),
) -> list[CalendarOccurrenceOut]:
    try:
        date.fromisoformat(start)
        date.fromisoformat(end)
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail="Ungültiger Datumsbereich (erwartet YYYY-MM-DD)."
        ) from exc

    return list_occurrences_in_range(db, start, end, category=category)


@router.get("/upcoming-today")
def read_upcoming_today(db: Session = Depends(get_db)) -> dict[str, Any]:
    upcoming, is_now = get_upcoming_today(db)
    return {"event": upcoming, "is_now": is_now}


@router.post("/check-conflicts", response_model=ConflictCheckResponse)
def check_event_conflicts(
    payload: ConflictCheckRequest,
    db: Session = Depends(get_db),
) -> ConflictCheckResponse:
    if payload.end_time <= payload.start_time:
        return ConflictCheckResponse(has_conflicts=False, conflicts=[])
    conflicts = find_conflicts(
        db=db,
        target_date=payload.date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        exclude_event_id=payload.exclude_event_id,
    )
    return ConflictCheckResponse(has_conflicts=len(conflicts) > 0, conflicts=conflicts)


@router.post("/events", response_model=CalendarOccurrenceOut)
def create_calendar_event(
    payload: CalendarEventCreateRequest,
    db: Session = Depends(get_db),
) -> CalendarOccurrenceOut:
    _validate_time_order(payload.start_time, payload.end_time)

    conflicts = find_conflicts(
        db=db,
        target_date=payload.date,
        start_time=payload.start_time,
        end_time=payload.end_time,
    )
    if conflicts and not payload.force:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Zeitliche Überschneidung mit bestehenden Terminen erkannt.",
                "code": "CALENDAR_CONFLICT",
                "conflicts": [c.model_dump() for c in conflicts],
            },
        )

    ev = CalendarEvent(
        title=payload.title.strip(),
        description=payload.description.strip(),
        date=payload.date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        category=payload.category,
        recurrence=payload.recurrence,
        recurrence_end=payload.recurrence_end or None,
        location=(payload.location or "").strip() or None,
        completed=payload.completed,
        reminder_minutes=payload.reminder_minutes,
        notified=False,
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    touch_auto_sync(db)
    return _event_to_base_occurrence(ev)


@router.put("/events/{event_id}", response_model=CalendarOccurrenceOut)
def update_calendar_event(
    event_id: str,
    payload: CalendarEventUpdateRequest,
    db: Session = Depends(get_db),
) -> CalendarOccurrenceOut:
    ev = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if ev is None:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden.")

    new_date = payload.date if payload.date is not None else ev.date
    new_start = payload.start_time if payload.start_time is not None else ev.start_time
    new_end = payload.end_time if payload.end_time is not None else ev.end_time
    _validate_time_order(new_start, new_end)

    time_or_date_changed = (
        new_date != ev.date or new_start != ev.start_time or new_end != ev.end_time
    )
    if time_or_date_changed and not payload.force:
        conflicts = find_conflicts(
            db=db,
            target_date=new_date,
            start_time=new_start,
            end_time=new_end,
            exclude_event_id=ev.id,
        )
        if conflicts:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "Zeitliche Überschneidung mit bestehenden Terminen erkannt.",
                    "code": "CALENDAR_CONFLICT",
                    "conflicts": [c.model_dump() for c in conflicts],
                },
            )

    if payload.title is not None:
        ev.title = payload.title.strip()
    if payload.description is not None:
        ev.description = payload.description.strip()
    ev.date = new_date
    ev.start_time = new_start
    ev.end_time = new_end
    if payload.category is not None:
        ev.category = payload.category
    if payload.recurrence is not None:
        ev.recurrence = payload.recurrence
    if payload.recurrence_end is not None:
        ev.recurrence_end = payload.recurrence_end or None
    if payload.location is not None:
        ev.location = payload.location.strip() or None
    if payload.completed is not None:
        ev.completed = payload.completed
    if payload.reminder_minutes is not None:
        ev.reminder_minutes = payload.reminder_minutes
        ev.notified = False
    if payload.notified is not None:
        ev.notified = payload.notified

    ev.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(ev)
    touch_auto_sync(db)
    return _event_to_base_occurrence(ev)


@router.patch("/events/{event_id}/toggle-complete", response_model=CalendarOccurrenceOut)
def toggle_event_completed(
    event_id: str,
    db: Session = Depends(get_db),
) -> CalendarOccurrenceOut:
    ev = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if ev is None:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden.")
    ev.completed = not bool(ev.completed)
    ev.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(ev)
    touch_auto_sync(db)
    return _event_to_base_occurrence(ev)


@router.get("/reminders/due", response_model=list[CalendarOccurrenceOut])
def read_due_reminders(db: Session = Depends(get_db)) -> list[CalendarOccurrenceOut]:
    return get_due_reminders(db)


@router.post("/events/{event_id}/mark-notified", response_model=CalendarOccurrenceOut)
def mark_event_notified(
    event_id: str,
    db: Session = Depends(get_db),
) -> CalendarOccurrenceOut:
    ev = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if ev is None:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden.")
    ev.notified = True
    ev.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(ev)
    return _event_to_base_occurrence(ev)


@router.delete("/events/{event_id}")
def delete_calendar_event(event_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    ev = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if ev is None:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden.")
    db.delete(ev)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}
