from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")

StorageMode = Literal["cloud", "local", "incognito"]
CalendarCategory = Literal["local", "external"]
RecurrenceType = Literal["none", "daily", "weekly", "biweekly", "monthly", "yearly"]


# ==============================================================================
# Settings Schemas
# ==============================================================================
class SettingsResponse(BaseModel):
    theme_mode: Literal["light", "dark"] = "dark"
    brightness: int = 100
    gemini_api_key_configured: bool = False
    gemini_api_key_masked: str = ""
    gemini_key_source: Literal["database", "env", "none"] = "none"
    default_gemini_model: str = "gemini-3.5-flash-lite"
    gdrive_client_id: str = ""
    gdrive_client_secret_configured: bool = False
    gdrive_folder_id: str = ""
    gdrive_connected: bool = False
    gdrive_user_email: str = ""
    gdrive_token_expires_at: str | None = None
    ai_name: str = "Atlas"
    ai_voice: str = "Puck"
    atlas_gmail_address: str = ""
    atlas_gmail_app_password_configured: bool = False
    atlas_gmail_app_password_masked: str = ""
    chat_mic_enabled: bool = True
    preferred_mic_device_id: str = ""
    voice_auto_listen: bool = True
    sync_mode: Literal["auto", "manual"] = "auto"
    last_sync_at: str | None = None
    sync_status: str = "synced"
    last_sync_summary: str = ""
    auto_backup_enabled: bool = True
    auto_backup_time: str = "03:00"
    last_backup_at: str | None = None
    last_backup_filename: str | None = None


class SettingsUpdateRequest(BaseModel):
    theme_mode: Literal["light", "dark"] | None = None
    brightness: int | None = Field(default=None, ge=25, le=120)
    gemini_api_key: str | None = None
    clear_gemini_api_key: bool = False
    default_gemini_model: str | None = None
    gdrive_client_id: str | None = None
    gdrive_client_secret: str | None = None
    clear_gdrive_client_secret: bool = False
    gdrive_folder_id: str | None = None
    ai_name: str | None = None
    ai_voice: str | None = None
    atlas_gmail_address: str | None = None
    atlas_gmail_app_password: str | None = None
    clear_atlas_gmail_app_password: bool = False
    chat_mic_enabled: bool | None = None
    preferred_mic_device_id: str | None = None
    voice_auto_listen: bool | None = None
    sync_mode: Literal["auto", "manual"] | None = None
    auto_backup_enabled: bool | None = None
    auto_backup_time: str | None = None

    @field_validator("auto_backup_time")
    @classmethod
    def validate_backup_time(cls, v: str | None) -> str | None:
        if v is not None and not TIME_RE.match(v):
            raise ValueError("Uhrzeit muss im Format HH:MM angegeben werden.")
        return v


# ==============================================================================
# Google Drive Sync Schemas
# ==============================================================================
class DriveTokenRegisterRequest(BaseModel):
    access_token: str = Field(..., min_length=10)
    expires_in: int = Field(default=3599, ge=60)
    user_email: str | None = None


class DriveAuthCodeExchangeRequest(BaseModel):
    code: str = Field(..., min_length=4)
    redirect_uri: str


class DriveSyncReportOut(BaseModel):
    ok: bool
    connected: bool
    folder_id: str = ""
    folder_name: str = "PersonalOS_Sync"
    uploaded: int = 0
    downloaded: int = 0
    imported_courses: int = 0
    backed_up_db: bool = False
    synced_files: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    synced_at: str


class DriveStatusOut(BaseModel):
    client_id_configured: bool
    client_id: str = ""
    client_secret_configured: bool = False
    has_refresh_token: bool = False
    connected: bool
    user_email: str = ""
    token_expires_at: str | None = None
    target_folder_spec: str = ""
    resolved_folder_id: str = ""
    tracked_files_count: int = 0
    last_sync_at: str | None = None
    last_sync_summary: str = ""


# ==============================================================================
# Chat Schemas
# ==============================================================================
class ChatHistoryTurn(BaseModel):
    role: Literal["user", "model"]
    content: str


class MessageOut(BaseModel):
    id: str
    chat_id: str
    role: str
    content: str
    model: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    created_at: datetime

    model_config = {"from_attributes": True}


class ChatSummaryOut(BaseModel):
    id: str
    title: str
    model: str
    pinned: bool
    message_count: int = 0
    created_at: datetime
    updated_at: datetime


class ChatDetailOut(BaseModel):
    id: str
    title: str
    model: str
    system_prompt: str | None = None
    pinned: bool
    created_at: datetime
    updated_at: datetime
    messages: list[MessageOut] = []

    model_config = {"from_attributes": True}


class ChatCreateRequest(BaseModel):
    title: str = "Neuer Chat"
    model: str = "gemini-3.5-flash-lite"
    system_prompt: str | None = None


class ChatUpdateRequest(BaseModel):
    title: str | None = None
    model: str | None = None
    pinned: bool | None = None
    system_prompt: str | None = None


class ChatAttachmentIn(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    mime_type: str = "application/octet-stream"
    data_base64: str = Field(..., min_length=1)


class ChatCompletionRequest(BaseModel):
    message: str = ""
    model: str = "gemini-3.5-flash-lite"
    storage_mode: StorageMode = "cloud"
    chat_id: str | None = None
    history: list[ChatHistoryTurn] = Field(default_factory=list)
    attachments: list[ChatAttachmentIn] = Field(default_factory=list)
    system_prompt: str | None = None


class ChatCompletionResponse(BaseModel):
    reply: str
    model: str
    storage_mode: StorageMode
    chat_id: str | None = None
    chat_title: str | None = None
    user_message_id: str | None = None
    assistant_message_id: str | None = None
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost_eur: float
    calendar_updated: bool = False


# ==============================================================================
# Calendar Schemas
# ==============================================================================
class CalendarEventBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    description: str = ""
    date: str
    start_time: str
    end_time: str
    category: CalendarCategory = "local"
    recurrence: RecurrenceType = "none"
    recurrence_end: str | None = None
    location: str | None = None
    completed: bool = False
    reminder_minutes: int | None = Field(default=None, ge=0, le=10080)

    @field_validator("date")
    @classmethod
    def validate_date(cls, v: str) -> str:
        if not DATE_RE.match(v):
            raise ValueError("Datum muss im Format YYYY-MM-DD vorliegen.")
        return v

    @field_validator("recurrence_end")
    @classmethod
    def validate_recurrence_end(cls, v: str | None) -> str | None:
        if v == "":
            return None
        if v is not None and not DATE_RE.match(v):
            raise ValueError("Enddatum der Wiederholung muss im Format YYYY-MM-DD vorliegen.")
        return v

    @field_validator("start_time", "end_time")
    @classmethod
    def validate_time(cls, v: str) -> str:
        if not TIME_RE.match(v):
            raise ValueError("Zeit muss im Format HH:MM (00:00 bis 23:59) vorliegen.")
        return v


class CalendarEventCreateRequest(CalendarEventBase):
    force: bool = False


class CalendarEventUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    date: str | None = None
    start_time: str | None = None
    end_time: str | None = None
    category: CalendarCategory | None = None
    recurrence: RecurrenceType | None = None
    recurrence_end: str | None = None
    location: str | None = None
    completed: bool | None = None
    reminder_minutes: int | None = Field(default=None, ge=0, le=10080)
    notified: bool | None = None
    force: bool = False


class CalendarOccurrenceOut(BaseModel):
    id: str
    title: str
    description: str
    date: str
    base_date: str
    start_time: str
    end_time: str
    category: CalendarCategory
    recurrence: RecurrenceType
    recurrence_end: str | None = None
    location: str | None = None
    completed: bool = False
    reminder_minutes: int | None = None
    notified: bool = False
    is_recurring_instance: bool = False


class ConflictCheckRequest(BaseModel):
    date: str
    start_time: str
    end_time: str
    exclude_event_id: str | None = None


class ConflictItemOut(BaseModel):
    id: str
    title: str
    date: str
    start_time: str
    end_time: str
    category: CalendarCategory
    recurrence: RecurrenceType


class ConflictCheckResponse(BaseModel):
    has_conflicts: bool
    conflicts: list[ConflictItemOut] = []


# ==============================================================================
# Studium Schemas (Kurse, Vorlesungen, Klausuren, Formeln, Quiz)
# ==============================================================================
class StudyCourseCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    short_code: str = ""
    semester: str = ""
    color: str = "indigo"


class StudyCourseUpdateRequest(BaseModel):
    name: str | None = None
    short_code: str | None = None
    semester: str | None = None
    color: str | None = None
    status_quo_page: int | None = None
    master_summary: str | None = None


class StudyCourseOut(BaseModel):
    id: str
    name: str
    short_code: str
    semester: str
    color: str
    script_filename: str | None = None
    script_page_count: int = 0
    status_quo_page: int = 0
    master_summary: str = ""
    drive_folder_id: str | None = None
    drive_scripts_folder_id: str | None = None
    drive_lectures_folder_id: str | None = None
    drive_solutions_folder_id: str | None = None
    session_count: int = 0
    formula_count: int = 0
    created_at: datetime
    updated_at: datetime


class LectureSessionOut(BaseModel):
    id: str
    course_id: str
    title: str
    session_date: str
    audio_filename: str | None = None
    session_pdf_filename: str | None = None
    transcript: str = ""
    notes: str = ""
    ai_summary: str = ""
    script_alignment: str = ""
    covered_pages: str = ""
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class StudyExamCreateRequest(BaseModel):
    course_id: str | None = None
    subject: str = Field(..., min_length=1, max_length=255)
    exam_date: str
    exam_time: str = "09:00"
    room: str = ""
    target_grade: str = "1.7"
    topics: str = ""
    add_to_calendar: bool = True


class StudyExamUpdateRequest(BaseModel):
    course_id: str | None = None
    subject: str | None = None
    exam_date: str | None = None
    exam_time: str | None = None
    room: str | None = None
    target_grade: str | None = None
    topics: str | None = None
    status: str | None = None


class StudyExamOut(BaseModel):
    id: str
    course_id: str | None = None
    subject: str
    exam_date: str
    exam_time: str
    room: str
    target_grade: str
    topics: str
    status: str
    days_remaining: int
    study_plan_md: str = ""
    mock_exam_md: str = ""
    created_at: datetime
    updated_at: datetime


class MockExamGenerateRequest(BaseModel):
    scope: Literal["status_quo", "full_script"] = "full_script"
    difficulty: Literal["standard", "challenging"] = "standard"


class ExamSubmissionOut(BaseModel):
    id: str
    exam_id: str | None = None
    course_id: str | None = None
    title: str
    filename: str
    mime_type: str
    task_context: str = ""
    ai_correction_md: str = ""
    score_estimate: str = ""
    created_at: datetime

    model_config = {"from_attributes": True}


class FormulaVariableItem(BaseModel):
    symbol: str
    meaning: str
    unit: str = ""


class FormulaCreateRequest(BaseModel):
    course_id: str
    title: str = Field(..., min_length=1)
    latex: str = Field(..., min_length=1)
    variables: list[FormulaVariableItem] = Field(default_factory=list)
    category: str = "Allgemein"
    exam_tip: str = ""
    source_page: str = ""


class FormulaItemOut(BaseModel):
    id: str
    course_id: str
    course_name: str = ""
    title: str
    latex: str
    variables: list[FormulaVariableItem] = Field(default_factory=list)
    category: str
    exam_tip: str
    source_page: str
    created_at: datetime


class QuizGenerateRequest(BaseModel):
    course_id: str
    count: int = Field(default=6, ge=3, le=15)


class QuizCardOut(BaseModel):
    id: str
    course_id: str | None = None
    course_name: str = ""
    topic: str
    question: str
    ideal_answer: str
    hint: str
    repetitions: int
    interval_days: int
    ease_factor: float
    next_review_date: str
    last_score: int | None = None
    total_reviews: int


class QuizAnswerEvaluateRequest(BaseModel):
    user_answer: str = Field(..., min_length=1)


class QuizReviewSubmitRequest(BaseModel):
    quality: int = Field(..., ge=0, le=5)  # SM-2 Bewertung 0..5


class DailyQuizStatsOut(BaseModel):
    due_today_count: int
    total_cards_count: int
    reviewed_today_count: int
    mastered_count: int
    daily_three: list[QuizCardOut] = Field(default_factory=list)


# ==============================================================================
# Briefing & Gedächtnis Schemas
# ==============================================================================
class DailyBriefingOut(BaseModel):
    briefing_date: str
    content_md: str
    highlights: dict[str, Any] = Field(default_factory=dict)
    model: str
    updated_at: datetime


class MemoryItemCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    content: str = Field(..., min_length=1)
    category: Literal["knowledge", "preference", "project", "study", "goal"] = "knowledge"
    tags: str = ""
    pinned: bool = False


class MemoryItemUpdateRequest(BaseModel):
    title: str | None = None
    content: str | None = None
    category: Literal["knowledge", "preference", "project", "study", "goal"] | None = None
    tags: str | None = None
    pinned: bool | None = None


class MemoryItemOut(BaseModel):
    id: str
    title: str
    content: str
    category: str
    tags: str
    pinned: bool
    source: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


MemoryFactCategory = Literal["person", "studium", "praeferenz", "projekt", "allgemein"]
MemoryFactSource = Literal["auto_chat", "auto_voice", "manual", "gemini_import"]


class MemoryCreateRequest(BaseModel):
    category: MemoryFactCategory = "allgemein"
    content: str = Field(..., min_length=2)
    source: MemoryFactSource = "manual"


class MemoryUpdateRequest(BaseModel):
    category: MemoryFactCategory | None = None
    content: str | None = Field(default=None, min_length=2)


class MemoryOut(BaseModel):
    id: str
    category: str
    content: str
    source: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class MemoryImportRequest(BaseModel):
    raw_text: str = Field(..., min_length=3)


class MemoryImportResponse(BaseModel):
    added: int
    updated: int
    skipped_duplicates: int
    items: list[MemoryOut] = Field(default_factory=list)


class VoiceTurnRequest(BaseModel):
    message: str = ""
    history: list[ChatHistoryTurn] = Field(default_factory=list)
    attachments: list[ChatAttachmentIn] = Field(default_factory=list)
    model: str | None = None


class VoiceTurnResponse(BaseModel):
    reply: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_cost_eur: float = 0.0
    calendar_updated: bool = False


class EmailNotificationOut(BaseModel):
    id: str
    imap_uid: str
    sender: str
    subject: str
    snippet: str
    summary: str
    notified_ui: bool
    announced_voice: bool
    is_read: bool
    received_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}


class EmailReplyRequest(BaseModel):
    to: str = Field(..., min_length=3)
    subject: str = Field(..., min_length=1)
    body: str = Field(..., min_length=1)


class EmailTestRequest(BaseModel):
    gmail_address: str | None = None
    app_password: str | None = None


class EmailDraftOut(BaseModel):
    id: str
    to_address: str
    subject: str
    body: str
    status: str
    source: str
    error_message: str = ""
    created_at: datetime
    updated_at: datetime
    sent_at: datetime | None = None

    model_config = {"from_attributes": True}


class EmailDraftApproveRequest(BaseModel):
    to_address: str | None = None
    subject: str | None = None
    body: str | None = None


class VoiceAudioTurnResponse(BaseModel):
    transcript: str
    reply: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_cost_eur: float = 0.0
    calendar_updated: bool = False


# ==============================================================================
# System, API-Monitor & Backup Schemas
# ==============================================================================
class ApiUsageStatsOut(BaseModel):
    month_label: str
    month_input_tokens: int
    month_output_tokens: int
    month_total_tokens: int
    month_cost_eur: float
    month_requests: int
    today_total_tokens: int
    today_cost_eur: float
    all_time_total_tokens: int
    all_time_cost_eur: float


class BackupFileOut(BaseModel):
    filename: str
    size_bytes: int
    created_at: str


class BackupStatusOut(BaseModel):
    auto_backup_enabled: bool
    auto_backup_time: str
    next_scheduled_backup: str
    last_backup_at: str | None = None
    last_backup_filename: str | None = None
    database_size_bytes: int
    backup_count: int
    recent_backups: list[BackupFileOut] = []


class SystemStatusOut(BaseModel):
    online: bool = True
    server_time: str
    timezone: str
    gemini_configured: bool
    gdrive_connected: bool = False
    api_usage: ApiUsageStatsOut
    sync_mode: Literal["auto", "manual"]
    sync_status: str
    last_sync_at: str | None = None
    last_sync_summary: str = ""
    last_backup_at: str | None = None
    next_scheduled_backup: str
    upcoming_today: CalendarOccurrenceOut | None = None
    upcoming_is_now: bool = False
