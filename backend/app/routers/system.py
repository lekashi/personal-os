from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..config import APP_TIMEZONE_NAME, APP_TZ
from ..database import get_db
from ..schemas import SystemStatusOut
from ..services.backup_service import compute_next_scheduled_backup
from ..services.calendar_service import get_upcoming_today
from ..services.gemini_service import get_api_usage_stats
from ..services.settings_service import get_raw_settings_map, resolve_gemini_api_key, set_setting

router = APIRouter(prefix="/api", tags=["System"])


def _assemble_system_status(db: Session) -> SystemStatusOut:
    raw = get_raw_settings_map(db)
    api_key, _ = resolve_gemini_api_key(db)
    usage = get_api_usage_stats(db)
    upcoming, is_now = get_upcoming_today(db)

    auto_enabled = raw.get("auto_backup_enabled", "true").lower() == "true"
    auto_time = raw.get("auto_backup_time") or "03:00"
    sync_mode = "manual" if raw.get("sync_mode") == "manual" else "auto"

    return SystemStatusOut(
        online=True,
        server_time=datetime.now(APP_TZ).isoformat(),
        timezone=APP_TIMEZONE_NAME,
        gemini_configured=bool(api_key),
        api_usage=usage,
        sync_mode=sync_mode,
        sync_status=raw.get("sync_status") or "synced",
        last_sync_at=raw.get("last_sync_at") or None,
        last_backup_at=raw.get("last_backup_at") or None,
        next_scheduled_backup=compute_next_scheduled_backup(auto_enabled, auto_time),
        upcoming_today=upcoming,
        upcoming_is_now=is_now,
    )


@router.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "personal-os-backend"}


@router.get("/status", response_model=SystemStatusOut)
def get_system_status(db: Session = Depends(get_db)) -> SystemStatusOut:
    return _assemble_system_status(db)


@router.post("/sync/trigger", response_model=SystemStatusOut)
def trigger_manual_sync(db: Session = Depends(get_db)) -> SystemStatusOut:
    # WAL-Checkpoint anstoßen, damit alle Transaktionen sauber in personal_os.db stehen
    try:
        db.execute(text("PRAGMA wal_checkpoint(PASSIVE);"))
    except Exception:
        pass

    now_iso = datetime.now(timezone.utc).isoformat()
    set_setting(db, "last_sync_at", now_iso, commit=False)
    set_setting(db, "sync_status", "synced", commit=True)
    return _assemble_system_status(db)
