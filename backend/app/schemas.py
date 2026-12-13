from __future__ import annotations

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field, field_validator
import re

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
    gdrive_folder_id: str = ""
    ai_name: str = "Atlas"
    ai_voice: str = "Puck"
    sync_mode: Literal["auto", "manual"] = "auto"
    last_sync_at: str | None = None
    sync_status: str = "synced"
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
    gdrive_folder_id: str | None = None
    ai_name: str | None = None
    ai_voice: str | None = None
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


class ChatCompletionRequest(BaseModel):
    message: str = Field(..., min_length=1)
    model: str = "gemini-3.5-flash-lite"
    storage_mode: StorageMode = "cloud"
    chat_id: str | None = None
    history: list[ChatHistoryTurn] = Field(default_factory=list)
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
    force: bool = False


class CalendarOccurrenceOut(BaseModel):
    id: str
    title: str
    description: str
    date: str  # Konkretes Datum dieses Termins (Occurrence)
    base_date: str  # Ursprüngliches Startdatum der Serie
    start_time: str
    end_time: str
    category: CalendarCategory
    recurrence: RecurrenceType
    recurrence_end: str | None = None
    location: str | None = None
    completed: bool = False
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
    api_usage: ApiUsageStatsOut
    sync_mode: Literal["auto", "manual"]
    sync_status: str
    last_sync_at: str | None = None
    last_backup_at: str | None = None
    next_scheduled_backup: str
    upcoming_today: CalendarOccurrenceOut | None = None
    upcoming_is_now: bool = False
