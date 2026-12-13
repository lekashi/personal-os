from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


# ==============================================================================
# PHASE 1 MODELLE (UNVERÄNDERT KOMPATIBEL)
# ==============================================================================
class Chat(Base):
    __tablename__ = "chats"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="Neuer Chat")
    model: Mapped[str] = mapped_column(String(100), nullable=False, default="gemini-3.5-flash-lite")
    system_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    pinned: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )

    messages: Mapped[list["Message"]] = relationship(
        "Message",
        back_populates="chat",
        cascade="all, delete-orphan",
        order_by="Message.created_at.asc()",
    )


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    chat_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False)  # "user" | "model"
    content: Mapped[str] = mapped_column(Text, nullable=False)
    model: Mapped[str | None] = mapped_column(String(100), nullable=True)
    input_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    chat: Mapped["Chat"] = relationship("Chat", back_populates="messages")


class CalendarEvent(Base):
    __tablename__ = "calendar_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    start_time: Mapped[str] = mapped_column(String(5), nullable=False)  # HH:MM
    end_time: Mapped[str] = mapped_column(String(5), nullable=False)  # HH:MM
    category: Mapped[str] = mapped_column(
        String(30), nullable=False, default="local", index=True
    )  # "local" | "external"
    recurrence: Mapped[str] = mapped_column(
        String(20), nullable=False, default="none"
    )  # "none" | "daily" | "weekly" | "biweekly" | "monthly" | "yearly"
    recurrence_end: Mapped[str | None] = mapped_column(String(10), nullable=True)
    location: Mapped[str | None] = mapped_column(String(255), nullable=True)
    completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reminder_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    notified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    external_sync_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class ApiUsage(Base):
    __tablename__ = "api_usage"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, index=True
    )
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    storage_mode: Mapped[str] = mapped_column(
        String(20), nullable=False, default="cloud"
    )  # "cloud" | "local" | "incognito"
    input_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cost_eur: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)


# ==============================================================================
# PHASE 2 MODELLE (STUDIUM, GOOGLE DRIVE SYNC, BRIEFING, GEDÄCHTNIS)
# ==============================================================================
class SchemaMigration(Base):
    __tablename__ = "schema_migrations"

    version: Mapped[str] = mapped_column(String(64), primary_key=True)
    description: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class StudyCourse(Base):
    __tablename__ = "study_courses"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    short_code: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    semester: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    color: Mapped[str] = mapped_column(String(30), nullable=False, default="indigo")
    script_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    script_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    script_extracted_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    script_page_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status_quo_page: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    master_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    drive_file_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    drive_folder_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    drive_scripts_folder_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    drive_lectures_folder_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    drive_solutions_folder_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )

    sessions: Mapped[list["LectureSession"]] = relationship(
        "LectureSession",
        back_populates="course",
        cascade="all, delete-orphan",
        order_by="LectureSession.session_date.desc()",
    )
    formulas: Mapped[list["FormulaItem"]] = relationship(
        "FormulaItem",
        back_populates="course",
        cascade="all, delete-orphan",
        order_by="FormulaItem.created_at.asc()",
    )


class LectureSession(Base):
    __tablename__ = "lecture_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    course_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("study_courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    session_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    audio_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    audio_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    audio_mime: Mapped[str | None] = mapped_column(String(100), nullable=True)
    session_pdf_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    session_pdf_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    transcript: Mapped[str] = mapped_column(Text, nullable=False, default="")
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ai_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    script_alignment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    covered_pages: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    drive_file_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )

    course: Mapped["StudyCourse"] = relationship("StudyCourse", back_populates="sessions")


class StudyExam(Base):
    __tablename__ = "study_exams"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("study_courses.id", ondelete="SET NULL"), nullable=True, index=True
    )
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    exam_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    exam_time: Mapped[str] = mapped_column(String(5), nullable=False, default="09:00")
    room: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    target_grade: Mapped[str] = mapped_column(String(20), nullable=False, default="1.7")
    topics: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="upcoming")
    study_plan_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    mock_exam_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class ExamSubmission(Base):
    __tablename__ = "exam_submissions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    exam_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("study_exams.id", ondelete="SET NULL"), nullable=True, index=True
    )
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("study_courses.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_path: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    task_context: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ai_correction_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    score_estimate: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    drive_file_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class FormulaItem(Base):
    __tablename__ = "formula_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    course_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("study_courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    latex: Mapped[str] = mapped_column(Text, nullable=False)
    variables_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    category: Mapped[str] = mapped_column(String(120), nullable=False, default="Allgemein")
    exam_tip: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source_page: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    course: Mapped["StudyCourse"] = relationship("StudyCourse", back_populates="formulas")


class QuizCard(Base):
    __tablename__ = "quiz_cards"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("study_courses.id", ondelete="CASCADE"), nullable=True, index=True
    )
    topic: Mapped[str] = mapped_column(String(150), nullable=False, default="Allgemein")
    question: Mapped[str] = mapped_column(Text, nullable=False)
    ideal_answer: Mapped[str] = mapped_column(Text, nullable=False)
    hint: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # SM-2 Spaced Repetition Felder
    repetitions: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    interval_days: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    ease_factor: Mapped[float] = mapped_column(Float, nullable=False, default=2.5)
    next_review_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    last_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_reviews: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class DailyBriefing(Base):
    __tablename__ = "daily_briefings"

    briefing_date: Mapped[str] = mapped_column(String(10), primary_key=True)  # YYYY-MM-DD
    content_md: Mapped[str] = mapped_column(Text, nullable=False)
    highlights_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    model: Mapped[str] = mapped_column(String(100), nullable=False, default="gemini-3.5-flash-lite")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class MemoryItem(Base):
    __tablename__ = "memory_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(
        String(50), nullable=False, default="knowledge", index=True
    )  # "knowledge" | "preference" | "project" | "study" | "goal"
    tags: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    related_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    pinned: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source: Mapped[str] = mapped_column(String(50), nullable=False, default="manual")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class Memory(Base):
    """Phase 3: Automatisches Langzeitgedächtnis (memories Tabelle)."""

    __tablename__ = "memories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    category: Mapped[str] = mapped_column(
        String(50), nullable=False, default="allgemein", index=True
    )  # "person" | "studium" | "praeferenz" | "projekt" | "allgemein"
    content: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(
        String(30), nullable=False, default="manual", index=True
    )  # "auto_chat" | "auto_voice" | "manual" | "gemini_import"
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class DriveSyncItem(Base):
    __tablename__ = "drive_sync_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    local_rel_path: Mapped[str] = mapped_column(String(512), nullable=False, unique=True, index=True)
    drive_file_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    drive_name: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(50), nullable=False, default="file")
    mime_type: Mapped[str] = mapped_column(String(120), nullable=False, default="application/octet-stream")
    local_mtime: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    drive_modified_time: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class EmailNotification(Base):
    """Eingehende E-Mails auf dem eigenen Gmail-Konto von Atlas (IMAP Polling)."""

    __tablename__ = "email_notifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    imap_uid: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    sender: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    subject: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    snippet: Mapped[str] = mapped_column(Text, nullable=False, default="")
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    notified_ui: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    announced_voice: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class EmailDraft(Base):
    """Human-in-the-Loop Freigabe-Entwürfe vor dem tatsächlichen E-Mail-Versand."""

    __tablename__ = "email_drafts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    to_address: Mapped[str] = mapped_column(String(255), nullable=False)
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(
        String(30), nullable=False, default="pending_approval", index=True
    )  # "pending_approval" | "sent" | "rejected" | "failed"
    source: Mapped[str] = mapped_column(String(30), nullable=False, default="chat")
    error_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
