from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from ..config import APP_TZ, COURSES_DIR, SESSIONS_DIR, SUBMISSIONS_DIR
from ..database import get_db
from ..models import (
    CalendarEvent,
    ExamSubmission,
    FormulaItem,
    LectureSession,
    QuizCard,
    StudyCourse,
    StudyExam,
)
from ..schemas import (
    DailyQuizStatsOut,
    ExamSubmissionOut,
    FormulaCreateRequest,
    FormulaItemOut,
    LectureSessionOut,
    MockExamGenerateRequest,
    QuizAnswerEvaluateRequest,
    QuizCardOut,
    QuizGenerateRequest,
    QuizReviewSubmitRequest,
    StudyCourseCreateRequest,
    StudyCourseOut,
    StudyCourseUpdateRequest,
    StudyExamCreateRequest,
    StudyExamOut,
    StudyExamUpdateRequest,
)
from ..services.drive_service import (
    ensure_uni_course_folders,
    rename_drive_folders,
    upload_file_to_drive_folder,
)
from ..services.gemini_service import GeminiServiceError
from ..services.settings_service import touch_auto_sync
from ..services.study_service import (
    analyze_lecture_session_with_gemini,
    apply_sm2_review,
    build_course_out,
    build_exam_out,
    build_formula_out,
    build_quiz_card_out,
    evaluate_quiz_answer_with_ai,
    extract_formulas_from_course_script,
    extract_pdf_metadata,
    generate_90min_mock_exam,
    generate_exam_study_plan,
    generate_quiz_cards_for_course,
    get_daily_quiz_overview,
    grade_handwritten_submission,
)

router = APIRouter(prefix="/api/study", tags=["Studium & LectureFlow"])


def _safe_filename(original: str, prefix: str = "") -> str:
    clean = re.sub(r"[^A-Za-z0-9äöüÄÖÜß._-]+", "_", original).strip("_") or "file"
    uid = uuid.uuid4().hex[:8]
    return f"{prefix}{uid}_{clean}"


# ==============================================================================
# KURSE & SKRIPTE
# ==============================================================================
@router.get("/courses", response_model=list[StudyCourseOut])
def list_courses(db: Session = Depends(get_db)) -> list[StudyCourseOut]:
    courses = db.query(StudyCourse).order_by(StudyCourse.updated_at.desc()).all()
    return [build_course_out(db, c) for c in courses]


@router.post("/courses", response_model=StudyCourseOut)
async def create_course(
    payload: StudyCourseCreateRequest,
    db: Session = Depends(get_db),
) -> StudyCourseOut:
    course = StudyCourse(
        name=payload.name.strip(),
        short_code=payload.short_code.strip(),
        semester=payload.semester.strip(),
        color=payload.color.strip() or "indigo",
    )
    db.add(course)
    db.commit()
    db.refresh(course)

    # Automatisch Unterordner Uni/{Skripte,Vorlesungen,Lösungen}/<Fachname> in Google Drive anlegen
    folders = await ensure_uni_course_folders(db, course.name)
    if folders:
        course.drive_scripts_folder_id = folders.get("scripts")
        course.drive_lectures_folder_id = folders.get("lectures")
        course.drive_solutions_folder_id = folders.get("solutions")
        course.drive_folder_id = folders.get("scripts")
        db.commit()
        db.refresh(course)

    touch_auto_sync(db)
    return build_course_out(db, course)


@router.patch("/courses/{course_id}", response_model=StudyCourseOut)
async def update_course(
    course_id: str,
    payload: StudyCourseUpdateRequest,
    db: Session = Depends(get_db),
) -> StudyCourseOut:
    course = db.query(StudyCourse).filter(StudyCourse.id == course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")
    old_name = course.name
    if payload.name is not None:
        course.name = payload.name.strip() or course.name
    if payload.short_code is not None:
        course.short_code = payload.short_code.strip()
    if payload.semester is not None:
        course.semester = payload.semester.strip()
    if payload.color is not None:
        course.color = payload.color.strip()
    if payload.status_quo_page is not None:
        course.status_quo_page = max(0, payload.status_quo_page)
    if payload.master_summary is not None:
        course.master_summary = payload.master_summary
    course.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(course)

    # Zugehörige Google-Drive-Unterordner automatisch mit umbenennen
    if payload.name is not None and course.name != old_name:
        await rename_drive_folders(
            db,
            [
                course.drive_scripts_folder_id,
                course.drive_lectures_folder_id,
                course.drive_solutions_folder_id,
                course.drive_folder_id,
            ],
            course.name,
        )

    touch_auto_sync(db)
    return build_course_out(db, course)


@router.delete("/courses/{course_id}")
def delete_course(course_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    course = db.query(StudyCourse).filter(StudyCourse.id == course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")
    db.delete(course)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}


@router.post("/courses/{course_id}/upload-script", response_model=StudyCourseOut)
async def upload_course_script(
    course_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> StudyCourseOut:
    course = db.query(StudyCourse).filter(StudyCourse.id == course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")

    orig_name = file.filename or "Skript.pdf"
    if not orig_name.lower().endswith(".pdf"):
        raise HTTPException(status_code=422, detail="Bitte lade ein PDF-Dokument (.pdf) hoch.")

    COURSES_DIR.mkdir(parents=True, exist_ok=True)
    saved_name = _safe_filename(orig_name, prefix="script_")
    dest_path = COURSES_DIR / saved_name
    content = await file.read()
    dest_path.write_bytes(content)

    extracted_txt, pages = extract_pdf_metadata(dest_path)
    course.script_filename = orig_name
    course.script_path = str(dest_path)
    course.script_extracted_text = extracted_txt
    course.script_page_count = pages
    course.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(course)
    target_scripts_folder = course.drive_scripts_folder_id or course.drive_folder_id
    if target_scripts_folder:
        await upload_file_to_drive_folder(db, dest_path, target_scripts_folder, orig_name)
    touch_auto_sync(db)
    return build_course_out(db, course)


# ==============================================================================
# VORLESUNGEN (AUDIO / PDF / LIVE-TRANSKRIPT + KI-ZUSAMMENFASSUNG & SKRIPT-ABGLEICH)
# ==============================================================================
@router.get("/courses/{course_id}/sessions", response_model=list[LectureSessionOut])
def list_course_sessions(
    course_id: str,
    db: Session = Depends(get_db),
) -> list[LectureSessionOut]:
    rows = (
        db.query(LectureSession)
        .filter(LectureSession.course_id == course_id)
        .order_by(LectureSession.session_date.desc(), LectureSession.created_at.desc())
        .all()
    )
    return [LectureSessionOut.model_validate(r) for r in rows]


@router.post("/courses/{course_id}/sessions", response_model=LectureSessionOut)
async def create_and_analyze_session(
    course_id: str,
    title: str = Form(...),
    session_date: str = Form(default=""),
    transcript: str = Form(default=""),
    notes: str = Form(default=""),
    auto_analyze: bool = Form(default=True),
    audio_file: UploadFile | None = File(default=None),
    pdf_file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> LectureSessionOut:
    course = db.query(StudyCourse).filter(StudyCourse.id == course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")

    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    effective_date = session_date.strip() or datetime.now(APP_TZ).date().isoformat()

    audio_fname: str | None = None
    audio_path_str: str | None = None
    audio_mime: str | None = None

    if audio_file and audio_file.filename:
        audio_fname = audio_file.filename
        target_audio = SESSIONS_DIR / _safe_filename(audio_fname, prefix="audio_")
        target_audio.write_bytes(await audio_file.read())
        audio_path_str = str(target_audio)
        audio_mime = audio_file.content_type
        if course.drive_lectures_folder_id:
            await upload_file_to_drive_folder(
                db, target_audio, course.drive_lectures_folder_id, audio_fname
            )

    pdf_fname: str | None = None
    pdf_path_str: str | None = None
    if pdf_file and pdf_file.filename:
        pdf_fname = pdf_file.filename
        target_pdf = SESSIONS_DIR / _safe_filename(pdf_fname, prefix="slides_")
        target_pdf.write_bytes(await pdf_file.read())
        pdf_path_str = str(target_pdf)
        if course.drive_lectures_folder_id:
            await upload_file_to_drive_folder(
                db, target_pdf, course.drive_lectures_folder_id, pdf_fname
            )

    session = LectureSession(
        course_id=course.id,
        title=title.strip() or "Vorlesung",
        session_date=effective_date,
        audio_filename=audio_fname,
        audio_path=audio_path_str,
        audio_mime=audio_mime,
        session_pdf_filename=pdf_fname,
        session_pdf_path=pdf_path_str,
        transcript=transcript.strip(),
        notes=notes.strip(),
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    has_input = bool(
        audio_path_str or pdf_path_str or session.transcript or session.notes
    )
    if auto_analyze and has_input:
        try:
            session = analyze_lecture_session_with_gemini(db, course, session)
        except GeminiServiceError as exc:
            # Sitzung bleibt gespeichert, Fehlerhinweis im Summary-Feld falls gewünscht oder HTTP-Fehler?
            # Wir werfen einen klaren Fehler, behalten aber die hochgeladene Datei für erneute Analyse!
            touch_auto_sync(db)
            raise HTTPException(
                status_code=exc.status_code,
                detail={"message": exc.message, "code": exc.code},
            ) from exc

    touch_auto_sync(db)
    return LectureSessionOut.model_validate(session)


@router.post("/sessions/{session_id}/reanalyze", response_model=LectureSessionOut)
def reanalyze_existing_session(
    session_id: str,
    db: Session = Depends(get_db),
) -> LectureSessionOut:
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if session is None:
        raise HTTPException(status_code=404, detail="Vorlesungssitzung nicht gefunden.")
    course = db.query(StudyCourse).filter(StudyCourse.id == session.course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Zugehöriger Kurs nicht gefunden.")

    try:
        updated = analyze_lecture_session_with_gemini(db, course, session)
        touch_auto_sync(db)
        return LectureSessionOut.model_validate(updated)
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if session is None:
        raise HTTPException(status_code=404, detail="Vorlesungssitzung nicht gefunden.")
    db.delete(session)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}


# ==============================================================================
# KLAUSUR-TRACKER, LERNPLAN, 90-MIN.-PROBEKLAUSUR & S-PEN KORREKTUR
# ==============================================================================
@router.get("/exams", response_model=list[StudyExamOut])
def list_exams(db: Session = Depends(get_db)) -> list[StudyExamOut]:
    rows = db.query(StudyExam).order_by(StudyExam.exam_date.asc()).all()
    return [build_exam_out(e) for e in rows]


@router.post("/exams", response_model=StudyExamOut)
def create_exam(
    payload: StudyExamCreateRequest,
    db: Session = Depends(get_db),
) -> StudyExamOut:
    exam = StudyExam(
        course_id=payload.course_id or None,
        subject=payload.subject.strip(),
        exam_date=payload.exam_date,
        exam_time=payload.exam_time or "09:00",
        room=payload.room.strip(),
        target_grade=payload.target_grade.strip() or "1.7",
        topics=payload.topics.strip(),
    )
    db.add(exam)

    # Optional automatisch in den Externen/Sync-Kalender eintragen
    if payload.add_to_calendar:
        h, m = [int(x) for x in (payload.exam_time or "09:00").split(":")]
        end_total = min(23 * 60 + 59, h * 60 + m + 90)
        end_hm = f"{end_total // 60:02d}:{end_total % 60:02d}"
        cal_ev = CalendarEvent(
            title=f"Klausur: {exam.subject}",
            description=f"Zielnote: {exam.target_grade}. Themen: {exam.topics}",
            date=exam.exam_date,
            start_time=exam.exam_time,
            end_time=end_hm,
            category="external",
            recurrence="none",
            location=exam.room or None,
        )
        db.add(cal_ev)

    db.commit()
    db.refresh(exam)
    touch_auto_sync(db)
    return build_exam_out(exam)


@router.patch("/exams/{exam_id}", response_model=StudyExamOut)
def update_exam(
    exam_id: str,
    payload: StudyExamUpdateRequest,
    db: Session = Depends(get_db),
) -> StudyExamOut:
    exam = db.query(StudyExam).filter(StudyExam.id == exam_id).first()
    if exam is None:
        raise HTTPException(status_code=404, detail="Klausur nicht gefunden.")
    if payload.course_id is not None:
        exam.course_id = payload.course_id or None
    if payload.subject is not None:
        exam.subject = payload.subject.strip() or exam.subject
    if payload.exam_date is not None:
        exam.exam_date = payload.exam_date
    if payload.exam_time is not None:
        exam.exam_time = payload.exam_time
    if payload.room is not None:
        exam.room = payload.room.strip()
    if payload.target_grade is not None:
        exam.target_grade = payload.target_grade.strip()
    if payload.topics is not None:
        exam.topics = payload.topics.strip()
    if payload.status is not None:
        exam.status = payload.status
    exam.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(exam)
    touch_auto_sync(db)
    return build_exam_out(exam)


@router.delete("/exams/{exam_id}")
def delete_exam(exam_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    exam = db.query(StudyExam).filter(StudyExam.id == exam_id).first()
    if exam is None:
        raise HTTPException(status_code=404, detail="Klausur nicht gefunden.")
    db.delete(exam)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}


@router.post("/exams/{exam_id}/generate-plan", response_model=StudyExamOut)
def post_generate_study_plan(
    exam_id: str,
    db: Session = Depends(get_db),
) -> StudyExamOut:
    exam = db.query(StudyExam).filter(StudyExam.id == exam_id).first()
    if exam is None:
        raise HTTPException(status_code=404, detail="Klausur nicht gefunden.")
    try:
        updated = generate_exam_study_plan(db, exam)
        touch_auto_sync(db)
        return build_exam_out(updated)
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.post("/exams/{exam_id}/generate-mock-exam", response_model=StudyExamOut)
def post_generate_mock_exam(
    exam_id: str,
    payload: MockExamGenerateRequest | None = None,
    db: Session = Depends(get_db),
) -> StudyExamOut:
    exam = db.query(StudyExam).filter(StudyExam.id == exam_id).first()
    if exam is None:
        raise HTTPException(status_code=404, detail="Klausur nicht gefunden.")
    req = payload or MockExamGenerateRequest()
    try:
        updated = generate_90min_mock_exam(
            db, exam, scope=req.scope, difficulty=req.difficulty
        )
        touch_auto_sync(db)
        return build_exam_out(updated)
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.get("/submissions", response_model=list[ExamSubmissionOut])
def list_submissions(
    exam_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[ExamSubmissionOut]:
    q = db.query(ExamSubmission)
    if exam_id:
        q = q.filter(ExamSubmission.exam_id == exam_id)
    rows = q.order_by(ExamSubmission.created_at.desc()).limit(30).all()
    return [ExamSubmissionOut.model_validate(r) for r in rows]


@router.post("/submissions", response_model=ExamSubmissionOut)
async def upload_and_grade_submission(
    title: str = Form(default="Handschriftliche Lösung"),
    exam_id: str = Form(default=""),
    course_id: str = Form(default=""),
    task_context: str = Form(default=""),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> ExamSubmissionOut:
    orig_name = file.filename or "samsung_notes_loesung.pdf"
    SUBMISSIONS_DIR.mkdir(parents=True, exist_ok=True)
    saved_name = _safe_filename(orig_name, prefix="spen_")
    dest = SUBMISSIONS_DIR / saved_name
    dest.write_bytes(await file.read())

    submission = ExamSubmission(
        exam_id=exam_id.strip() or None,
        course_id=course_id.strip() or None,
        title=title.strip() or orig_name,
        filename=orig_name,
        file_path=str(dest),
        mime_type=file.content_type or "application/pdf",
        task_context=task_context.strip(),
    )
    db.add(submission)
    db.commit()
    db.refresh(submission)

    if submission.course_id:
        linked_course = (
            db.query(StudyCourse).filter(StudyCourse.id == submission.course_id).first()
        )
        if linked_course and linked_course.drive_solutions_folder_id:
            await upload_file_to_drive_folder(
                db, dest, linked_course.drive_solutions_folder_id, orig_name
            )

    try:
        submission = grade_handwritten_submission(db, submission)
    except GeminiServiceError as exc:
        touch_auto_sync(db)
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc

    touch_auto_sync(db)
    return ExamSubmissionOut.model_validate(submission)


@router.delete("/submissions/{submission_id}")
def delete_submission(submission_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    row = db.query(ExamSubmission).filter(ExamSubmission.id == submission_id).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Einreichung nicht gefunden.")
    db.delete(row)
    db.commit()
    return {"deleted": True}


# ==============================================================================
# FORMELSAMMLUNG (LATEX / KATEX)
# ==============================================================================
@router.get("/formulas", response_model=list[FormulaItemOut])
def list_formulas(
    course_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[FormulaItemOut]:
    courses = {c.id: c.name for c in db.query(StudyCourse).all()}
    q = db.query(FormulaItem)
    if course_id:
        q = q.filter(FormulaItem.course_id == course_id)
    items = q.order_by(FormulaItem.category.asc(), FormulaItem.title.asc()).all()
    return [build_formula_out(it, courses.get(it.course_id, "")) for it in items]


@router.post("/formulas", response_model=FormulaItemOut)
def create_manual_formula(
    payload: FormulaCreateRequest,
    db: Session = Depends(get_db),
) -> FormulaItemOut:
    course = db.query(StudyCourse).filter(StudyCourse.id == payload.course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")
    item = FormulaItem(
        course_id=course.id,
        title=payload.title.strip(),
        latex=payload.latex.strip().strip("$"),
        variables_json=json.dumps(
            [v.model_dump() for v in payload.variables], ensure_ascii=False
        ),
        category=payload.category.strip() or "Allgemein",
        exam_tip=payload.exam_tip.strip(),
        source_page=payload.source_page.strip(),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    touch_auto_sync(db)
    return build_formula_out(item, course.name)


@router.post("/courses/{course_id}/extract-formulas", response_model=list[FormulaItemOut])
def post_extract_formulas(
    course_id: str,
    db: Session = Depends(get_db),
) -> list[FormulaItemOut]:
    course = db.query(StudyCourse).filter(StudyCourse.id == course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")
    try:
        items = extract_formulas_from_course_script(db, course)
        touch_auto_sync(db)
        return [build_formula_out(it, course.name) for it in items]
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.delete("/formulas/{formula_id}")
def delete_formula(formula_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    item = db.query(FormulaItem).filter(FormulaItem.id == formula_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Formel nicht gefunden.")
    db.delete(item)
    db.commit()
    return {"deleted": True}


# ==============================================================================
# QUIZ-COACH & SPACED REPETITION (SM-2)
# ==============================================================================
@router.get("/quiz/daily", response_model=DailyQuizStatsOut)
def get_daily_quiz(
    course_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> DailyQuizStatsOut:
    return get_daily_quiz_overview(db, course_id=course_id)


@router.post("/quiz/generate", response_model=list[QuizCardOut])
def post_generate_quiz_cards(
    payload: QuizGenerateRequest,
    db: Session = Depends(get_db),
) -> list[QuizCardOut]:
    course = db.query(StudyCourse).filter(StudyCourse.id == payload.course_id).first()
    if course is None:
        raise HTTPException(status_code=404, detail="Kurs nicht gefunden.")
    try:
        cards = generate_quiz_cards_for_course(db, course, count=payload.count)
        touch_auto_sync(db)
        return [build_quiz_card_out(c, {course.id: course.name}) for c in cards]
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.post("/quiz/{card_id}/evaluate")
def post_evaluate_quiz_answer(
    card_id: str,
    payload: QuizAnswerEvaluateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    card = db.query(QuizCard).filter(QuizCard.id == card_id).first()
    if card is None:
        raise HTTPException(status_code=404, detail="Quiz-Karte nicht gefunden.")
    try:
        return evaluate_quiz_answer_with_ai(db, card, payload.user_answer)
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.post("/quiz/{card_id}/review", response_model=QuizCardOut)
def post_submit_quiz_review(
    card_id: str,
    payload: QuizReviewSubmitRequest,
    db: Session = Depends(get_db),
) -> QuizCardOut:
    card = db.query(QuizCard).filter(QuizCard.id == card_id).first()
    if card is None:
        raise HTTPException(status_code=404, detail="Quiz-Karte nicht gefunden.")
    updated = apply_sm2_review(db, card, payload.quality)
    courses = {c.id: c.name for c in db.query(StudyCourse).all()}
    touch_auto_sync(db)
    return build_quiz_card_out(updated, courses)
