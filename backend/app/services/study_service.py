from __future__ import annotations

import json
import mimetypes
import re
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from google import genai
from google.genai import types
from pypdf import PdfReader
from sqlalchemy.orm import Session

from ..config import (
    APP_TZ,
    COURSES_DIR,
    SESSIONS_DIR,
    SUBMISSIONS_DIR,
    normalize_gemini_model,
)
from ..models import (
    ExamSubmission,
    FormulaItem,
    LectureSession,
    QuizCard,
    StudyCourse,
    StudyExam,
)
from ..schemas import (
    DailyQuizStatsOut,
    FormulaItemOut,
    FormulaVariableItem,
    QuizCardOut,
    StudyCourseOut,
    StudyExamOut,
)
from .gemini_service import (
    GeminiServiceError,
    _extract_usage_tokens,
    _translate_sdk_error,
    get_client_and_system_prompt,
    log_api_usage,
)
from .settings_service import get_raw_settings_map

INLINE_BYTES_LIMIT = 14 * 1024 * 1024  # 14 MB Grenze für Inline-Bytes vs. Gemini File API


def extract_pdf_metadata(pdf_path: Path) -> tuple[str, int]:
    """Liest Seitenzahl und Text (bis 150 Seiten) aus einem Vorlesungsskript."""
    try:
        reader = PdfReader(str(pdf_path))
        page_count = len(reader.pages)
        parts: list[str] = []
        for idx, page in enumerate(reader.pages[:150]):
            txt = (page.extract_text() or "").strip()
            if txt:
                parts.append(f"--- [Skript Seite {idx + 1}] ---\n{txt}")
        return "\n\n".join(parts)[:300_000], page_count
    except Exception:
        return "", 0


def _guess_mime(path: Path, explicit_mime: str | None = None) -> str:
    if explicit_mime and explicit_mime != "application/octet-stream":
        return explicit_mime
    ext = path.suffix.lower()
    mime_Overrides = {
        ".pdf": "application/pdf",
        ".webm": "audio/webm",
        ".mp3": "audio/mpeg",
        ".m4a": "audio/mp4",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }
    if ext in mime_Overrides:
        return mime_Overrides[ext]
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def _make_multimodal_part(
    client: genai.Client,
    file_path: Path,
    explicit_mime: str | None = None,
) -> tuple[Any, Any | None]:
    """
    Erzeugt ein google-genai Part für PDF, Audio oder Bild.
    Kleine Dateien (<=14 MB) werden direkt als Bytes übergeben, größere über die Gemini File API.
    Liefert (part, uploaded_file_handle_or_None).
    """
    mime_type = _guess_mime(file_path, explicit_mime)
    size = file_path.stat().st_size
    if size <= INLINE_BYTES_LIMIT:
        data = file_path.read_bytes()
        return types.Part.from_bytes(data=data, mime_type=mime_type), None

    uploaded = client.files.upload(
        file=str(file_path),
        config={"mime_type": mime_type, "display_name": file_path.name},
    )
    # Warten falls Audio/PDF noch kurz von Google verarbeitet wird
    for _ in range(25):
        state_obj = getattr(uploaded, "state", None)
        state_name = getattr(state_obj, "name", str(state_obj or "")).upper()
        if "PROCESSING" not in state_name:
            break
        time.sleep(1.5)
        uploaded = client.files.get(name=uploaded.name)
    return uploaded, uploaded


def _cleanup_uploaded_handle(client: genai.Client, handle: Any | None) -> None:
    if handle is not None and getattr(handle, "name", None):
        try:
            client.files.delete(name=handle.name)
        except Exception:
            pass


def _resolve_study_model(db: Session, prefer_reasoning: bool = False) -> str:
    raw = get_raw_settings_map(db)
    base = normalize_gemini_model(raw.get("default_gemini_model"))
    if prefer_reasoning and base == "gemini-3.5-flash-lite":
        return "gemini-3.5-flash"
    return base


def _parse_json_from_llm(raw_text: str) -> Any:
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence:
        cleaned = fence.group(1).strip()
    return json.loads(cleaned)


def build_course_out(db: Session, course: StudyCourse) -> StudyCourseOut:
    session_count = (
        db.query(LectureSession).filter(LectureSession.course_id == course.id).count()
    )
    formula_count = (
        db.query(FormulaItem).filter(FormulaItem.course_id == course.id).count()
    )
    return StudyCourseOut(
        id=course.id,
        name=course.name,
        short_code=course.short_code,
        semester=course.semester,
        color=course.color,
        script_filename=course.script_filename,
        script_page_count=course.script_page_count,
        status_quo_page=course.status_quo_page,
        master_summary=course.master_summary,
        drive_folder_id=course.drive_folder_id,
        drive_scripts_folder_id=course.drive_scripts_folder_id,
        drive_lectures_folder_id=course.drive_lectures_folder_id,
        drive_solutions_folder_id=course.drive_solutions_folder_id,
        session_count=session_count,
        formula_count=formula_count,
        created_at=course.created_at,
        updated_at=course.updated_at,
    )


def build_exam_out(exam: StudyExam) -> StudyExamOut:
    today = datetime.now(APP_TZ).date()
    try:
        target = date.fromisoformat(exam.exam_date)
        days_rem = (target - today).days
    except ValueError:
        days_rem = 0

    return StudyExamOut(
        id=exam.id,
        course_id=exam.course_id,
        subject=exam.subject,
        exam_date=exam.exam_date,
        exam_time=exam.exam_time,
        room=exam.room,
        target_grade=exam.target_grade,
        topics=exam.topics,
        status=exam.status,
        days_remaining=days_rem,
        study_plan_md=exam.study_plan_md,
        mock_exam_md=exam.mock_exam_md,
        created_at=exam.created_at,
        updated_at=exam.updated_at,
    )


def build_formula_out(item: FormulaItem, course_name: str = "") -> FormulaItemOut:
    try:
        raw_vars = json.loads(item.variables_json or "[]")
        variables = [FormulaVariableItem(**v) for v in raw_vars if isinstance(v, dict)]
    except Exception:
        variables = []

    return FormulaItemOut(
        id=item.id,
        course_id=item.course_id,
        course_name=course_name or (item.course.name if item.course else ""),
        title=item.title,
        latex=item.latex,
        variables=variables,
        category=item.category,
        exam_tip=item.exam_tip,
        source_page=item.source_page,
        created_at=item.created_at,
    )


def build_quiz_card_out(card: QuizCard, course_map: dict[str, str]) -> QuizCardOut:
    return QuizCardOut(
        id=card.id,
        course_id=card.course_id,
        course_name=course_map.get(card.course_id or "", "Allgemein"),
        topic=card.topic,
        question=card.question,
        ideal_answer=card.ideal_answer,
        hint=card.hint,
        repetitions=card.repetitions,
        interval_days=card.interval_days,
        ease_factor=round(card.ease_factor, 2),
        next_review_date=card.next_review_date,
        last_score=card.last_score,
        total_reviews=card.total_reviews,
    )


# ==============================================================================
# 1. VORLESUNGS-ANALYSE & SKRIPT-ABGLEICH
# ==============================================================================
def analyze_lecture_session_with_gemini(
    db: Session,
    course: StudyCourse,
    session: LectureSession,
) -> LectureSession:
    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=True)

    parts: list[Any] = []
    handles: list[Any] = []

    try:
        if session.audio_path and Path(session.audio_path).exists():
            p, h = _make_multimodal_part(client, Path(session.audio_path), session.audio_mime)
            parts.append(p)
            if h:
                handles.append(h)

        if session.session_pdf_path and Path(session.session_pdf_path).exists():
            p, h = _make_multimodal_part(
                client, Path(session.session_pdf_path), "application/pdf"
            )
            parts.append(p)
            if h:
                handles.append(h)

        script_context = ""
        if course.script_extracted_text:
            script_context = (
                f"\n\nAUSZUG AUS DEM HINTERLEGTEN KURSSKRIPT ({course.script_filename}, "
                f"{course.script_page_count} Seiten, bisheriger Stand S. {course.status_quo_page}):\n"
                f"{course.script_extracted_text[:65_000]}"
            )
        elif course.script_path and Path(course.script_path).exists():
            p, h = _make_multimodal_part(client, Path(course.script_path), "application/pdf")
            parts.append(p)
            if h:
                handles.append(h)

        prompt = (
            f"Du bist Atlas, akademischer Vorlesungs-Analyst für das Fach ‚{course.name}‘.\n"
            f"Vorlesungstitel: {session.title} ({session.session_date}).\n"
            f"Vorhandenes Live-Transkript / Notizen des Studenten:\n{session.transcript or '(kein Text-Transkript, nutze Audio/PDF)'}\n"
            f"Zusatznotizen:\n{session.notes or '—'}"
            f"{script_context}\n\n"
            "Erstelle eine präzise Auswertung als valides JSON-Objekt mit GENAU diesen Schlüsseln:\n"
            "{\n"
            '  "transcript": "Bereinigtes Transkript bzw. Kernaussagen aus Audio/Vorlesung (ohne Füllwörter wie ähm/halt)",\n'
            '  "ai_summary": "Strukturierte Markdown-Zusammenfassung der Vorlesung (nutze LaTeX mit $...$ und $$...$$ für alle Formeln)",\n'
            '  "script_alignment": "Konkreter Abgleich mit dem Kursskript: Welche Kapitel/Folien wurden behandelt, was hat der Dozent zusätzlich erklärt oder betont?",\n'
            '  "covered_pages": "Behandelter Seitenbereich im Skript, z. B. \'S. 25–38\' oder \'\'",\n'
            '  "highest_page_number": 38\n'
            "}\n"
            "Antworte ausschließlich mit dem JSON-Objekt."
        )
        parts.append(prompt)

        response = client.models.generate_content(
            model=model,
            contents=parts,
            config=types.GenerateContentConfig(
                temperature=0.3,
                response_mime_type="application/json",
            ),
        )
    except GeminiServiceError:
        raise
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc
    finally:
        for h in handles:
            _cleanup_uploaded_handle(client, h)

    raw_reply = (response.text or "{}").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(response, "usage_metadata", None), len(prompt), raw_reply
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    try:
        parsed = _parse_json_from_llm(raw_reply)
    except Exception:
        parsed = {
            "transcript": session.transcript,
            "ai_summary": raw_reply,
            "script_alignment": "Automatischer Textabgleich durchgeführt.",
            "covered_pages": "",
            "highest_page_number": 0,
        }

    if parsed.get("transcript") and not session.transcript.strip():
        session.transcript = str(parsed["transcript"])
    session.ai_summary = str(parsed.get("ai_summary") or "")
    session.script_alignment = str(parsed.get("script_alignment") or "")
    session.covered_pages = str(parsed.get("covered_pages") or "")

    highest_page = int(parsed.get("highest_page_number") or 0)
    if highest_page > course.status_quo_page:
        if course.script_page_count > 0:
            course.status_quo_page = min(course.script_page_count, highest_page)
        else:
            course.status_quo_page = highest_page

    # Chronologisch in das Master-Dokument des Kurses einpflegen
    if session.ai_summary.strip():
        entry_header = (
            f"## {session.session_date} — {session.title}"
            + (f" ({session.covered_pages})" if session.covered_pages else "")
        )
        addition = f"{entry_header}\n\n{session.ai_summary.strip()}"
        if course.master_summary.strip():
            course.master_summary = f"{course.master_summary.strip()}\n\n---\n\n{addition}"
        else:
            course.master_summary = addition

    session.updated_at = datetime.now(timezone.utc)
    course.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(session)
    return session


# ==============================================================================
# 2. KLAUSUR-LERNPLAN & 90-MINUTEN-PROBEKLAUSUR
# ==============================================================================
def generate_exam_study_plan(db: Session, exam: StudyExam) -> StudyExam:
    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=True)
    today_str = datetime.now(APP_TZ).date().isoformat()

    course: StudyCourse | None = None
    if exam.course_id:
        course = db.query(StudyCourse).filter(StudyCourse.id == exam.course_id).first()

    other_exams = (
        db.query(StudyExam)
        .filter(StudyExam.id != exam.id, StudyExam.exam_date >= today_str)
        .order_by(StudyExam.exam_date.asc())
        .all()
    )
    other_info = (
        ", ".join(f"{e.subject} am {e.exam_date}" for e in other_exams)
        if other_exams
        else "Keine parallelen Klausuren eingetragen"
    )

    script_excerpt = ""
    if course:
        script_excerpt = (
            f"\nVerknüpfter Kurs: {course.name} (Skript: {course.script_filename or '—'}, "
            f"Fortschritt: Seite {course.status_quo_page} von {course.script_page_count}).\n"
            f"Skript-/Vorlesungsauszug:\n{(course.master_summary or course.script_extracted_text)[:35_000]}"
        )

    prompt = (
        f"Heutiges Datum: {today_str}.\n"
        f"Erstelle einen strukturierten, realistischen KI-Lernplan bis zur Klausur:\n"
        f"- Fach: {exam.subject}\n"
        f"- Klausurtermin: {exam.exam_date} um {exam.exam_time} Uhr\n"
        f"- Zielnote: {exam.target_grade}\n"
        f"- Schwerpunkte/Themen: {exam.topics or 'Gesamter Vorlesungsstoff'}\n"
        f"- Parallele Klausuren zur Lastverteilung: {other_info}\n"
        f"{script_excerpt}\n\n"
        "Gliedere den Lernplan übersichtlich in Phasen / Wochen & konkrete Tages-Meilensteine, "
        "inkl. Wiederholungsschleifen, Altklausur-/Probeklausur-Tagen und Puffer vor dem Prüfungstag. "
        "Nutze sauberes Markdown (und LaTeX $...$ für relevante Kernformeln)."
    )

    try:
        resp = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(temperature=0.4),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc

    text_out = (resp.text or "").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), text_out
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    exam.study_plan_md = text_out
    exam.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(exam)
    return exam


def generate_90min_mock_exam(
    db: Session,
    exam: StudyExam,
    scope: str = "full_script",
    difficulty: str = "standard",
) -> StudyExam:
    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=True)

    course: StudyCourse | None = None
    if exam.course_id:
        course = db.query(StudyCourse).filter(StudyCourse.id == exam.course_id).first()

    parts: list[Any] = []
    handle = None
    context_text = ""

    try:
        if course:
            if scope == "status_quo" and course.status_quo_page > 0 and course.script_extracted_text:
                # Nur Seiten bis Status Quo heranziehen
                marker = f"[Skript Seite {course.status_quo_page + 1}]"
                idx = course.script_extracted_text.find(marker)
                sliced = (
                    course.script_extracted_text[:idx]
                    if idx > 0
                    else course.script_extracted_text[:50_000]
                )
                context_text = f"\nSKRIPT-INHALT (bis Seite {course.status_quo_page}):\n{sliced}"
            elif course.script_extracted_text:
                context_text = f"\nSKRIPT-INHALT:\n{course.script_extracted_text[:70_000]}"
            elif course.script_path and Path(course.script_path).exists():
                p, handle = _make_multimodal_part(
                    client, Path(course.script_path), "application/pdf"
                )
                parts.append(p)

        diff_desc = (
            "anspruchsvolles Hochschul-Prüfungsniveau mit Transfer-Aufgaben"
            if difficulty == "challenging"
            else "reguläres Hochschul-Klausurniveau"
        )
        prompt = (
            f"Erstelle eine vollständige, realistische **90-Minuten-Probeklausur** (Gesamtpunktzahl: 90 Punkte, "
            f"1 Punkt ≈ 1 Minute Bearbeitungszeit) für das Fach **{exam.subject}**.\n"
            f"Schwierigkeitsgrad: {diff_desc}.\n"
            f"Themenfokus: {exam.topics or 'Alle behandelten Vorlesungsthemen'}.\n"
            f"{context_text}\n\n"
            "Struktur der Ausgabe in Markdown:\n"
            "1. **Deckblatt-Kopf** (Bearbeitungszeit: 90 Min., Hilfsmittelhinweis, Punkteübersicht)\n"
            "2. **Aufgaben 1 bis 5** (Mischung aus Verständnis-, Herleitungs- und konkreten Rechenaufgaben mit Teilaufgaben a/b/c und klaren Punktangaben; alle Gleichungen in LaTeX mit `$...$` bzw. `$$...$$`)\n"
            "3. Trennlinie `---` gefolgt von **Ausführlicher Musterlösung & Bewertungsschema** mit allen Zwischenschritten und Einheiten zum späteren Selbst- oder S-Pen-Abgleich."
        )
        parts.append(prompt)

        resp = client.models.generate_content(
            model=model,
            contents=parts,
            config=types.GenerateContentConfig(temperature=0.45),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc
    finally:
        _cleanup_uploaded_handle(client, handle)

    text_out = (resp.text or "").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), text_out
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    exam.mock_exam_md = text_out
    exam.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(exam)
    return exam


# ==============================================================================
# 3. HANDSCHRIFTLICHE LÖSUNGEN (SAMSUNG NOTES / S-PEN) KI-KORREKTUR
# ==============================================================================
def grade_handwritten_submission(
    db: Session,
    submission: ExamSubmission,
) -> ExamSubmission:
    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=True)

    file_path = Path(submission.file_path)
    if not file_path.exists():
        raise GeminiServiceError("Hochgeladene Lösungsdatei wurde nicht gefunden.", status_code=404)

    exam_context = ""
    if submission.exam_id:
        exam = db.query(StudyExam).filter(StudyExam.id == submission.exam_id).first()
        if exam and exam.mock_exam_md:
            exam_context = f"\nZUGEHÖRIGE PROBEKLAUSUR / MUSTERLÖSUNG:\n{exam.mock_exam_md[:25_000]}"

    handle = None
    try:
        file_part, handle = _make_multimodal_part(client, file_path, submission.mime_type)
        prompt = (
            "Du bist ein präziser, wohlwollender Hochschul-Korrektor. Der Student hat seinen "
            "handschriftlichen Lösungsweg (z. B. mit S-Pen aus Samsung Notes als PDF oder Bild) eingereicht.\n"
            f"Titel: {submission.title}\n"
            f"Aufgabenkontext: {submission.task_context or '(siehe Dokument / Probeklausur)'}\n"
            f"{exam_context}\n\n"
            "Prüfe die handschriftliche Lösung Schritt für Schritt:\n"
            "1. **Erkannter Rechenweg:** Transkribiere kurz die erkannten Ansätze und Gleichungen (in LaTeX `$...$` / `$$...$$`).\n"
            "2. **Schritt-für-Schritt-Korrektur:** Markiere genau, welche Schritte korrekt sind (✅) und wo sich Vorzeichen-, Einheiten-, Umformungs- oder Denkfehler (⚠️/❌) eingeschlichen haben.\n"
            "3. **Korrekter Lösungsweg:** Zeige bei Fehlern die saubere Herleitung inkl. SI-Einheiten.\n"
            "4. **Punkte-Einschätzung & Klausur-Tipps:** Gib am Ende eine realistische Bewertung in einer Zeile im Format `BEWERTUNG: XX / YY Punkte (Note Z.Z)`.\n"
        )
        resp = client.models.generate_content(
            model=model,
            contents=[file_part, prompt],
            config=types.GenerateContentConfig(temperature=0.25),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc
    finally:
        _cleanup_uploaded_handle(client, handle)

    correction = (resp.text or "").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), correction
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    score_match = re.search(r"BEWERTUNG:\s*([^\n]+)", correction)
    submission.ai_correction_md = correction
    submission.score_estimate = score_match.group(1).strip()[:60] if score_match else "Korrigiert"
    db.commit()
    db.refresh(submission)
    return submission


# ==============================================================================
# 4. FORMELSAMMLUNG (AUTOMATISCHE EXTRAKTION MIT LATEX & EINHEITEN)
# ==============================================================================
def extract_formulas_from_course_script(db: Session, course: StudyCourse) -> list[FormulaItem]:
    if not course.script_extracted_text and (
        not course.script_path or not Path(course.script_path).exists()
    ):
        raise GeminiServiceError(
            "Für diesen Kurs wurde noch kein Skript-PDF hochgeladen.",
            status_code=400,
        )

    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=True)

    parts: list[Any] = []
    handle = None
    try:
        if course.script_extracted_text:
            script_block = f"SKRIPT-TEXT ({course.name}):\n{course.script_extracted_text[:80_000]}"
            parts.append(script_block)
        elif course.script_path:
            p, handle = _make_multimodal_part(client, Path(course.script_path), "application/pdf")
            parts.append(p)

        prompt = (
            f"Extrahiere die wichtigsten prüfungsrelevanten Formeln und Gesetze aus dem Skript für ‚{course.name}‘.\n"
            "Liefere ein valides JSON-Array von Objekten im exakt folgenden Format (KEINE Dollarzeichen um das Feld `latex`, reiner KaTeX-kompatibler LaTeX-Code!):\n"
            "[\n"
            "  {\n"
            '    "title": "Erster Hauptsatz der Thermodynamik (geschlossenes System)",\n'
            '    "latex": "\\\\Delta U = Q + W",\n'
            '    "category": "Hauptsätze",\n'
            '    "source_page": "S. 18",\n'
            '    "exam_tip": "Vorzeichenkonvention beachten: Dem System zugeführte Arbeit/Wärme ist positiv.",\n'
            '    "variables": [\n'
            '      {"symbol": "\\\\Delta U", "meaning": "Änderung der inneren Energie", "unit": "J"},\n'
            '      {"symbol": "Q", "meaning": "Wärmemenge", "unit": "J"},\n'
            '      {"symbol": "W", "meaning": "Arbeit", "unit": "J"}\n'
            "    ]\n"
            "  }\n"
            "]\n"
            "Extrahiere bis zu 15 zentrale Formeln inklusive SI-Einheiten."
        )
        parts.append(prompt)

        resp = client.models.generate_content(
            model=model,
            contents=parts,
            config=types.GenerateContentConfig(
                temperature=0.2,
                response_mime_type="application/json",
            ),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc
    finally:
        _cleanup_uploaded_handle(client, handle)

    raw_text = (resp.text or "[]").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), raw_text
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    try:
        parsed_list = _parse_json_from_llm(raw_text)
        if isinstance(parsed_list, dict):
            parsed_list = parsed_list.get("formulas", [])
    except Exception as exc:
        raise GeminiServiceError(
            f"Formel-Antwort konnte nicht geparst werden: {exc}", status_code=502
        ) from exc

    existing_titles = {
        f.title.strip().lower()
        for f in db.query(FormulaItem).filter(FormulaItem.course_id == course.id).all()
    }

    created_items: list[FormulaItem] = []
    for entry in parsed_list:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title") or "").strip()
        latex = str(entry.get("latex") or "").strip().strip("$")
        if not title or not latex or title.lower() in existing_titles:
            continue

        vars_raw = entry.get("variables")
        vars_clean = vars_raw if isinstance(vars_raw, list) else []

        item = FormulaItem(
            course_id=course.id,
            title=title[:255],
            latex=latex,
            variables_json=json.dumps(vars_clean, ensure_ascii=False),
            category=str(entry.get("category") or "Allgemein")[:120],
            exam_tip=str(entry.get("exam_tip") or ""),
            source_page=str(entry.get("source_page") or "")[:40],
        )
        db.add(item)
        existing_titles.add(title.lower())
        created_items.append(item)

    db.commit()
    return (
        db.query(FormulaItem)
        .filter(FormulaItem.course_id == course.id)
        .order_by(FormulaItem.category.asc(), FormulaItem.title.asc())
        .all()
    )


# ==============================================================================
# 5. SPACED-REPETITION QUIZ-COACH (TÄGLICHES 3-FRAGEN-QUIZ NACH SM-2)
# ==============================================================================
def generate_quiz_cards_for_course(
    db: Session,
    course: StudyCourse,
    count: int = 6,
) -> list[QuizCard]:
    source_material = (course.master_summary or course.script_extracted_text).strip()
    if not source_material and (not course.script_path or not Path(course.script_path).exists()):
        raise GeminiServiceError(
            "Bitte lade zuerst ein Skript oder eine Vorlesung für diesen Kurs hoch.",
            status_code=400,
        )

    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=False)

    parts: list[Any] = []
    handle = None
    try:
        if source_material:
            parts.append(f"LERNSTOFF ({course.name}):\n{source_material[:55_000]}")
        elif course.script_path:
            p, handle = _make_multimodal_part(client, Path(course.script_path), "application/pdf")
            parts.append(p)

        prompt = (
            f"Generiere genau {count} abwechslungsreiche, prüfungsnahe Verständnis- und kurze Rechenfragen "
            f"für das tägliche Wiederholungs-Quiz im Fach ‚{course.name}‘.\n"
            "Nutze LaTeX ($...$) für mathematische Ausdrücke und Einheiten.\n"
            "Antworte als valides JSON-Array mit Objekten:\n"
            "[\n"
            "  {\n"
            '    "topic": "Kurzes Teilgebiet",\n'
            '    "question": "Klare Prüfungsfrage",\n'
            '    "hint": "Kurzer Denk-Anstoß ohne die Lösung zu verraten",\n'
            '    "ideal_answer": "Präzise Musterantwort mit Herleitung / Erklärung"\n'
            "  }\n"
            "]"
        )
        parts.append(prompt)

        resp = client.models.generate_content(
            model=model,
            contents=parts,
            config=types.GenerateContentConfig(
                temperature=0.45,
                response_mime_type="application/json",
            ),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc
    finally:
        _cleanup_uploaded_handle(client, handle)

    raw_text = (resp.text or "[]").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), raw_text
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    parsed = _parse_json_from_llm(raw_text)
    if isinstance(parsed, dict):
        parsed = parsed.get("cards") or parsed.get("questions") or []

    today_iso = datetime.now(APP_TZ).date().isoformat()
    added: list[QuizCard] = []

    for row in parsed:
        if not isinstance(row, dict):
            continue
        q = str(row.get("question") or "").strip()
        a = str(row.get("ideal_answer") or "").strip()
        if not q or not a:
            continue
        card = QuizCard(
            course_id=course.id,
            topic=str(row.get("topic") or course.name)[:150],
            question=q,
            ideal_answer=a,
            hint=str(row.get("hint") or ""),
            next_review_date=today_iso,
        )
        db.add(card)
        added.append(card)

    db.commit()
    for c in added:
        db.refresh(c)
    return added


def get_daily_quiz_overview(db: Session, course_id: str | None = None) -> DailyQuizStatsOut:
    today_local = datetime.now(APP_TZ).date()
    today_iso = today_local.isoformat()
    today_start_utc = datetime(
        today_local.year, today_local.month, today_local.day, tzinfo=APP_TZ
    ).astimezone(timezone.utc)

    courses = {c.id: c.name for c in db.query(StudyCourse).all()}

    base_q = db.query(QuizCard)
    if course_id:
        base_q = base_q.filter(QuizCard.course_id == course_id)

    total_count = base_q.count()
    due_cards = (
        base_q.filter(QuizCard.next_review_date <= today_iso)
        .order_by(QuizCard.next_review_date.asc(), QuizCard.ease_factor.asc())
        .all()
    )
    reviewed_today = (
        base_q.filter(
            QuizCard.last_reviewed_at.is_not(None),
            QuizCard.last_reviewed_at >= today_start_utc,
        ).count()
    )
    mastered = base_q.filter(QuizCard.interval_days >= 14).count()

    daily_three = [build_quiz_card_out(c, courses) for c in due_cards[:3]]

    return DailyQuizStatsOut(
        due_today_count=len(due_cards),
        total_cards_count=total_count,
        reviewed_today_count=reviewed_today,
        mastered_count=mastered,
        daily_three=daily_three,
    )


def apply_sm2_review(db: Session, card: QuizCard, quality: int) -> QuizCard:
    """Klassischer SuperMemo-2 (SM-2) Algorithmus für Spaced Repetition."""
    q = max(0, min(5, quality))
    if q < 3:
        card.repetitions = 0
        card.interval_days = 1
    else:
        if card.repetitions == 0:
            card.interval_days = 1
        elif card.repetitions == 1:
            card.interval_days = 3
        else:
            card.interval_days = max(1, round(card.interval_days * card.ease_factor))
        card.repetitions += 1

    new_ef = card.ease_factor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    card.ease_factor = max(1.3, round(new_ef, 3))

    today_local = datetime.now(APP_TZ).date()
    card.next_review_date = (today_local + timedelta(days=card.interval_days)).isoformat()
    card.last_score = q
    card.total_reviews += 1
    card.last_reviewed_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(card)
    return card


def evaluate_quiz_answer_with_ai(
    db: Session,
    card: QuizCard,
    user_answer: str,
) -> dict[str, Any]:
    client, _ = get_client_and_system_prompt(db)
    model = _resolve_study_model(db, prefer_reasoning=False)

    prompt = (
        f"Prüfungsfrage ({card.topic}): {card.question}\n"
        f"Musterlösung: {card.ideal_answer}\n"
        f"Antwort des Studenten: {user_answer}\n\n"
        "Bewerte die Antwort knapp, konstruktiv und mit LaTeX ($...$) falls nötig. "
        "Liefere JSON:\n"
        '{"feedback": "Kurzes Feedback (2-4 Sätze)", "suggested_quality": 4}\n'
        "(suggested_quality: 5=perfekt, 4=korrekt mit kleiner Unschärfe, 3=knapp richtig, 2=teilweise falsch, 1=falsch)"
    )
    try:
        resp = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.2,
                response_mime_type="application/json",
            ),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc

    raw_text = (resp.text or "{}").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), raw_text
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    try:
        data = _parse_json_from_llm(raw_text)
        return {
            "feedback": str(data.get("feedback") or raw_text),
            "suggested_quality": max(1, min(5, int(data.get("suggested_quality", 4)))),
        }
    except Exception:
        return {"feedback": raw_text, "suggested_quality": 3}
