from __future__ import annotations

from datetime import datetime, timezone
from sqlalchemy.orm import Session

from ..config import DEFAULT_GEMINI_MODEL, ENV_GEMINI_API_KEY, normalize_gemini_model
from ..models import Setting
from ..schemas import SettingsResponse, SettingsUpdateRequest

DEFAULT_SETTINGS: dict[str, str] = {
    "theme_mode": "dark",
    "brightness": "100",
    "gemini_api_key": "",
    "default_gemini_model": DEFAULT_GEMINI_MODEL,
    "gdrive_client_id": "",
    "gdrive_folder_id": "",
    "ai_name": "Atlas",
    "ai_voice": "Puck",
    "sync_mode": "auto",
    "last_sync_at": "",
    "sync_status": "synced",
    "auto_backup_enabled": "true",
    "auto_backup_time": "03:00",
    "last_backup_at": "",
    "last_backup_filename": "",
}


def ensure_default_settings(db: Session) -> None:
    existing = {row.key for row in db.query(Setting.key).all()}
    now_iso = datetime.now(timezone.utc).isoformat()
    added = False
    for key, default_val in DEFAULT_SETTINGS.items():
        if key not in existing:
            val = now_iso if key == "last_sync_at" else default_val
            db.add(Setting(key=key, value=val))
            added = True
    if added:
        db.commit()

    # Bestehende veraltete Gemini-2.0/2.5-Defaults in der DB automatisch auf 3.5 migrieren
    model_row = db.query(Setting).filter(Setting.key == "default_gemini_model").first()
    if model_row is not None:
        normalized = normalize_gemini_model(model_row.value)
        if normalized != model_row.value:
            model_row.value = normalized
            model_row.updated_at = datetime.now(timezone.utc)
            db.commit()


def get_raw_settings_map(db: Session) -> dict[str, str]:
    rows = db.query(Setting).all()
    result = dict(DEFAULT_SETTINGS)
    for row in rows:
        result[row.key] = row.value
    return result


def set_setting(db: Session, key: str, value: str, commit: bool = True) -> None:
    row = db.query(Setting).filter(Setting.key == key).first()
    if row is None:
        row = Setting(key=key, value=value)
        db.add(row)
    else:
        row.value = value
        row.updated_at = datetime.now(timezone.utc)
    if commit:
        db.commit()


def mask_api_key(key: str) -> str:
    cleaned = key.strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "••••••••"
    return f"{cleaned[:4]}••••••••••••{cleaned[-4:]}"


def resolve_gemini_api_key(db: Session) -> tuple[str, str]:
    """Liefert (api_key, source) mit Priorität Datenbank -> Umgebungsvariable."""
    raw = get_raw_settings_map(db)
    db_key = raw.get("gemini_api_key", "").strip()
    if db_key:
        return db_key, "database"
    if ENV_GEMINI_API_KEY:
        return ENV_GEMINI_API_KEY, "env"
    return "", "none"


def build_settings_response(db: Session) -> SettingsResponse:
    raw = get_raw_settings_map(db)
    effective_key, source = resolve_gemini_api_key(db)
    try:
        brightness = int(raw.get("brightness", "100"))
    except ValueError:
        brightness = 100
    brightness = max(25, min(120, brightness))

    theme_mode = "light" if raw.get("theme_mode") == "light" else "dark"
    sync_mode = "manual" if raw.get("sync_mode") == "manual" else "auto"

    return SettingsResponse(
        theme_mode=theme_mode,
        brightness=brightness,
        gemini_api_key_configured=bool(effective_key),
        gemini_api_key_masked=mask_api_key(effective_key),
        gemini_key_source=source,  # type: ignore[arg-type]
        default_gemini_model=normalize_gemini_model(raw.get("default_gemini_model")),
        gdrive_client_id=raw.get("gdrive_client_id", ""),
        gdrive_folder_id=raw.get("gdrive_folder_id", ""),
        ai_name=raw.get("ai_name") or "Atlas",
        ai_voice=raw.get("ai_voice") or "Puck",
        sync_mode=sync_mode,
        last_sync_at=raw.get("last_sync_at") or None,
        sync_status=raw.get("sync_status") or "synced",
        auto_backup_enabled=raw.get("auto_backup_enabled", "true").lower() == "true",
        auto_backup_time=raw.get("auto_backup_time") or "03:00",
        last_backup_at=raw.get("last_backup_at") or None,
        last_backup_filename=raw.get("last_backup_filename") or None,
    )


def update_settings(db: Session, payload: SettingsUpdateRequest) -> SettingsResponse:
    if payload.theme_mode is not None:
        set_setting(db, "theme_mode", payload.theme_mode, commit=False)
    if payload.brightness is not None:
        set_setting(db, "brightness", str(payload.brightness), commit=False)
    if payload.clear_gemini_api_key:
        set_setting(db, "gemini_api_key", "", commit=False)
    elif payload.gemini_api_key is not None and payload.gemini_api_key.strip():
        set_setting(db, "gemini_api_key", payload.gemini_api_key.strip(), commit=False)
    if payload.default_gemini_model is not None:
        set_setting(db, "default_gemini_model", payload.default_gemini_model.strip(), commit=False)
    if payload.gdrive_client_id is not None:
        set_setting(db, "gdrive_client_id", payload.gdrive_client_id.strip(), commit=False)
    if payload.gdrive_folder_id is not None:
        set_setting(db, "gdrive_folder_id", payload.gdrive_folder_id.strip(), commit=False)
    if payload.ai_name is not None:
        set_setting(db, "ai_name", payload.ai_name.strip() or "Atlas", commit=False)
    if payload.ai_voice is not None:
        set_setting(db, "ai_voice", payload.ai_voice.strip() or "Puck", commit=False)
    if payload.sync_mode is not None:
        set_setting(db, "sync_mode", payload.sync_mode, commit=False)
    if payload.auto_backup_enabled is not None:
        set_setting(db, "auto_backup_enabled", "true" if payload.auto_backup_enabled else "false", commit=False)
    if payload.auto_backup_time is not None:
        set_setting(db, "auto_backup_time", payload.auto_backup_time, commit=False)

    # Wenn automatische Synchronisation aktiv ist, Sync-Zeitstempel mitschreiben
    raw = get_raw_settings_map(db)
    effective_sync_mode = payload.sync_mode or raw.get("sync_mode", "auto")
    if effective_sync_mode == "auto":
        set_setting(db, "last_sync_at", datetime.now(timezone.utc).isoformat(), commit=False)
        set_setting(db, "sync_status", "synced", commit=False)

    db.commit()
    return build_settings_response(db)


def touch_auto_sync(db: Session) -> None:
    """Aktualisiert last_sync_at bei Datenänderungen, falls Auto-Sync aktiviert ist."""
    raw = get_raw_settings_map(db)
    if raw.get("sync_mode", "auto") == "auto":
        set_setting(db, "last_sync_at", datetime.now(timezone.utc).isoformat(), commit=True)
        set_setting(db, "sync_status", "synced", commit=True)
    else:
        set_setting(db, "sync_status", "pending", commit=True)
