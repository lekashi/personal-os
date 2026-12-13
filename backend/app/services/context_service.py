from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from sqlalchemy.orm import Session

from ..config import APP_TZ
from ..models import LectureSession, MemoryItem, QuizCard, StudyCourse, StudyExam
from .calendar_service import list_occurrences_in_range
from .email_service import get_gmail_credentials
from .memory_service import get_memory_context
from .settings_service import get_raw_settings_map, is_gdrive_token_active


def collect_personal_os_highlights(db: Session) -> dict[str, Any]:
    """Bündelt alle tagesaktuellen Daten aus Kalender, Routinen, Studium, Quiz & Gedächtnis."""
    now_local = datetime.now(APP_TZ)
    today = now_local.date()
    today_iso = today.isoformat()
    tomorrow_iso = (today + timedelta(days=1)).isoformat()

    today_events = list_occurrences_in_range(db, today_iso, today_iso)
    tomorrow_events = list_occurrences_in_range(db, tomorrow_iso, tomorrow_iso)

    external_today = [e for e in today_events if e.category == "external"]
    routines_today = [e for e in today_events if e.category == "local"]
    open_routines = [e for e in routines_today if not e.completed]

    courses = db.query(StudyCourse).order_by(StudyCourse.updated_at.desc()).all()
    today_lectures = (
        db.query(LectureSession)
        .filter(LectureSession.session_date == today_iso)
        .order_by(LectureSession.created_at.desc())
        .all()
    )

    upcoming_exams = (
        db.query(StudyExam)
        .filter(StudyExam.exam_date >= today_iso, StudyExam.status != "completed")
        .order_by(StudyExam.exam_date.asc())
        .limit(8)
        .all()
    )

    due_quiz_count = (
        db.query(QuizCard).filter(QuizCard.next_review_date <= today_iso).count()
    )
    total_quiz_count = db.query(QuizCard).count()

    memories = (
        db.query(MemoryItem)
        .order_by(MemoryItem.pinned.desc(), MemoryItem.updated_at.desc())
        .limit(15)
        .all()
    )

    exam_list = []
    for ex in upcoming_exams:
        try:
            rem = (date.fromisoformat(ex.exam_date) - today).days
        except ValueError:
            rem = 0
        exam_list.append(
            {
                "id": ex.id,
                "subject": ex.subject,
                "exam_date": ex.exam_date,
                "exam_time": ex.exam_time,
                "days_remaining": rem,
                "topics": ex.topics,
                "target_grade": ex.target_grade,
            }
        )

    return {
        "date_iso": today_iso,
        "time_hm": now_local.strftime("%H:%M"),
        "weekday_de": [
            "Montag",
            "Dienstag",
            "Mittwoch",
            "Donnerstag",
            "Freitag",
            "Samstag",
            "Sonntag",
        ][today.weekday()],
        "appointments_today": [
            {
                "title": e.title,
                "start_time": e.start_time,
                "end_time": e.end_time,
                "location": e.location or "",
                "completed": e.completed,
            }
            for e in external_today
        ],
        "routines_today": [
            {
                "id": e.id,
                "title": e.title,
                "start_time": e.start_time,
                "end_time": e.end_time,
                "completed": e.completed,
            }
            for e in routines_today
        ],
        "open_routines_count": len(open_routines),
        "tomorrow_appointments_count": len(tomorrow_events),
        "tomorrow_preview": [
            f"{e.start_time} {e.title}" for e in tomorrow_events[:5]
        ],
        "courses": [
            {
                "id": c.id,
                "name": c.name,
                "status_quo_page": c.status_quo_page,
                "script_page_count": c.script_page_count,
            }
            for c in courses
        ],
        "today_lectures": [
            {"title": s.title, "covered_pages": s.covered_pages} for s in today_lectures
        ],
        "upcoming_exams": exam_list,
        "due_quiz_count": due_quiz_count,
        "total_quiz_count": total_quiz_count,
        "memories": [
            {"title": m.title, "content": m.content, "category": m.category}
            for m in memories
        ],
    }


def format_context_prompt_block(db: Session, memory_query: str | None = None) -> str:
    """Erstellt einen kompakten System-Kontext-Block für Atlas (Briefing & Live-Voice-Agent)."""
    raw = get_raw_settings_map(db)
    ai_name = raw.get("ai_name") or "Atlas"
    h = collect_personal_os_highlights(db)

    drive_ok = is_gdrive_token_active(raw)
    drive_email = raw.get("gdrive_user_email", "")
    drive_folder = raw.get("gdrive_folder_id", "") or "PersonalOS_Sync"
    drive_status_line = (
        f"GOOGLE DRIVE STATUS: VERBUNDEN ({drive_email or 'OAuth aktiv'}, Zielordner: {drive_folder}, Uni-Ordner: Uni). "
        "Du kannst Dateien über `search_google_drive`, `read_google_drive_file` und `create_google_drive_file` direkt suchen, lesen und erstellen!"
        if drive_ok
        else "GOOGLE DRIVE STATUS: Aktuell nicht verbunden."
    )

    gmail_addr, gmail_pw = get_gmail_credentials(db)
    gmail_line = (
        f"ATLAS GMAIL-KONTO: VERBUNDEN ({gmail_addr}). "
        "FREIGABE-PFLICHT: Nutze `send_email(to, subject, body)` ausschließlich zum Erstellen eines Entwurfs "
        "und sende erst nach ausdrücklicher Bestätigung des Nutzers via `confirm_send_email(draft_id)`."
        if (gmail_addr and gmail_pw)
        else "ATLAS GMAIL-KONTO: Noch nicht konfiguriert."
    )

    lines = [
        f"SYSTEM-IDENTITÄT: Du bist {ai_name}, der persönliche KI-Assistent im ‚Personal OS‘ des Nutzers.",
        f"AKTUELLE SYSTEMZEIT & DATUM (Europe/Berlin): {h['weekday_de']}, {h['date_iso']}, {h['time_hm']} Uhr.",
        drive_status_line,
        gmail_line,
        "INTERNET-SUCHE: Für aktuelle Nachrichten, Spielpläne, Wetter, E-Mail-Adressen oder Live-Infos nutze das Tool `web_search` (Google Search Grounding).",
        "",
        "=== HEUTIGE TERMINE & VORLESUNGEN (Externer/Sync-Kalender) ===",
    ]
    if h["appointments_today"]:
        for a in h["appointments_today"]:
            loc = f" @ {a['location']}" if a["location"] else ""
            lines.append(f"- {a['start_time']}–{a['end_time']}: {a['title']}{loc}")
    else:
        lines.append("- Keine externen Termine heute.")

    lines.append("\n=== HEUTIGE ROUTINEN & ERINNERUNGEN (Lokaler App-Kalender) ===")
    if h["routines_today"]:
        for r in h["routines_today"]:
            state = "Erledigt" if r["completed"] else "OFFEN"
            lines.append(f"- [{state}] {r['start_time']}–{r['end_time']}: {r['title']} (ID: {r['id']})")
    else:
        lines.append("- Keine lokalen Routinen für heute eingetragen.")

    if h["tomorrow_preview"]:
        lines.append(f"\n=== VORSCHAU MORGEN ===\n- " + " | ".join(h["tomorrow_preview"]))

    lines.append("\n=== STUDIUM, KLAUSUR-COUNTDOWNS & LERNZIELE ===")
    if h["upcoming_exams"]:
        for ex in h["upcoming_exams"]:
            lines.append(
                f"- Klausur ‚{ex['subject']}‘ am {ex['exam_date']} ({ex['exam_time']} Uhr) -> "
                f"noch {ex['days_remaining']} Tage (Zielnote {ex['target_grade']})"
            )
    else:
        lines.append("- Aktuell keine anstehenden Klausuren eingetragen.")

    if h["courses"]:
        for c in h["courses"]:
            lines.append(
                f"- Kurs ‚{c['name']}‘: Skript-Fortschritt Seite {c['status_quo_page']} von {c['script_page_count']}"
            )

    lines.append(
        f"- Spaced-Repetition-Quiz: {h['due_quiz_count']} Karte(n) heute zur Wiederholung fällig "
        f"(von {h['total_quiz_count']} gesamt)."
    )

    mem_block = get_memory_context(db, query=memory_query)
    if mem_block:
        lines.append("\n" + mem_block)
    elif h["memories"]:
        lines.append("\n=== GESPEICHERTE FAKTEN & NOTIZEN (GEDÄCHTNIS) ===")
        for m in h["memories"][:10]:
            lines.append(f"- [{m['category']}] {m['title']}: {m['content'][:220]}")

    return "\n".join(lines)
