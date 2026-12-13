from __future__ import annotations

import asyncio
import re
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm import Session

from ..config import (
    DEFAULT_GEMINI_MODEL,
    ENV_ATLAS_GMAIL_ADDRESS,
    ENV_GEMINI_API_KEY,
    normalize_gemini_model,
)
from ..models import Setting
from ..schemas import SettingsResponse, SettingsUpdateRequest
from .secrets_service import (
    SECRET_SETTING_KEYS,
    get_secret,
    get_secret_source,
    migrate_plaintext_secrets_from_db,
    set_secret,
)

DEFAULT_SETTINGS: dict[str, str] = {
    "theme_mode": "dark",
    "brightness": "100",
    "gemini_api_key": "",
    "default_gemini_model": DEFAULT_GEMINI_MODEL,
    "gdrive_client_id": "",
    "gdrive_client_secret": "",
    "gdrive_folder_id": "",
    "gdrive_resolved_folder_id": "",
    "gdrive_access_token": "",
    "gdrive_refresh_token": "",
    "gdrive_token_expires_at": "",
    "gdrive_user_email": "",
    "ai_name": "Atlas",
    "ai_voice": "Puck",
    "atlas_gmail_address": "",
    "atlas_gmail_app_password": "",
    "chat_mic_enabled": "true",
    "preferred_mic_device_id": "",
    "voice_auto_listen": "true",
    "sync_mode": "auto",
    "last_sync_at": "",
    "sync_status": "synced",
    "last_sync_summary": "",
    "auto_backup_enabled": "true",
    "auto_backup_time": "03:00",
    "last_backup_at": "",
    "last_backup_filename": "",
}

_auto_sync_hook: Callable[[], None] | None = None


def register_auto_sync_hook(hook: Callable[[], None]) -> None:
    global _auto_sync_hook
    _auto_sync_hook = hook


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

    # Sicherheits-Migration: Eventuelle Klartext-Secrets aus personal_os.db in /app/secrets auslagern
    migrate_plaintext_secrets_from_db(db)


def get_raw_settings_map(db: Session) -> dict[str, str]:
    rows = db.query(Setting).all()
    result = dict(DEFAULT_SETTINGS)
    for row in rows:
        if row.key not in SECRET_SETTING_KEYS:
            result[row.key] = row.value
    # Alle sensiblen Schlüssel ausschließlich aus dem externen Secret-Store (.env / /app/secrets) laden
    for secret_key in SECRET_SETTING_KEYS:
        result[secret_key] = get_secret(secret_key)
    if not result.get("atlas_gmail_address", "").strip() and ENV_ATLAS_GMAIL_ADDRESS:
        result["atlas_gmail_address"] = ENV_ATLAS_GMAIL_ADDRESS
    return result


def set_setting(db: Session, key: str, value: str, commit: bool = True) -> None:
    if key in SECRET_SETTING_KEYS:
        # Secrets NIEMALS im Klartext in SQLite schreiben — nur extern speichern & SQLite leer halten
        set_secret(key, value)
        row = db.query(Setting).filter(Setting.key == key).first()
        if row is not None and row.value:
            row.value = ""
            row.updated_at = datetime.now(timezone.utc)
            if commit:
                db.commit()
        return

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
    """Liefert (api_key, source) aus dem externen Secret-Store / Umgebungsvariable."""
    key = get_secret("gemini_api_key").strip()
    if key:
        src = get_secret_source("gemini_api_key")
        return key, ("env" if src == "env" else "database")
    if ENV_GEMINI_API_KEY:
        return ENV_GEMINI_API_KEY, "env"
    return "", "none"


def is_gdrive_token_active(raw: dict[str, str]) -> bool:
    """Einheitliche systemweite Prüfung, ob ein gültiger Google-Drive-OAuth-Token vorliegt."""
    if raw.get("gdrive_refresh_token", "").strip() and raw.get("gdrive_client_secret", "").strip():
        return True
    token = raw.get("gdrive_access_token", "").strip()
    if not token:
        return False
    exp_str = raw.get("gdrive_token_expires_at", "").strip()
    if not exp_str:
        return True
    try:
        exp_dt = datetime.fromisoformat(exp_str)
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        # 60s Toleranz gegen leichte Uhrzeitabweichungen
        return exp_dt > (datetime.now(timezone.utc) - timedelta(seconds=60))
    except ValueError:
        return True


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
    drive_connected = is_gdrive_token_active(raw)

    return SettingsResponse(
        theme_mode=theme_mode,
        brightness=brightness,
        gemini_api_key_configured=bool(effective_key),
        gemini_api_key_masked=mask_api_key(effective_key),
        gemini_key_source=source,  # type: ignore[arg-type]
        default_gemini_model=normalize_gemini_model(raw.get("default_gemini_model")),
        gdrive_client_id=raw.get("gdrive_client_id", ""),
        gdrive_client_secret_configured=bool(raw.get("gdrive_client_secret", "").strip()),
        gdrive_folder_id=raw.get("gdrive_folder_id", ""),
        gdrive_connected=drive_connected,
        gdrive_user_email=raw.get("gdrive_user_email", ""),
        gdrive_token_expires_at=raw.get("gdrive_token_expires_at") or None,
        ai_name=raw.get("ai_name") or "Atlas",
        ai_voice=raw.get("ai_voice") or "Puck",
        atlas_gmail_address=raw.get("atlas_gmail_address", ""),
        atlas_gmail_app_password_configured=bool(
            raw.get("atlas_gmail_app_password", "").strip()
        ),
        atlas_gmail_app_password_masked=mask_api_key(
            raw.get("atlas_gmail_app_password", "")
        ),
        chat_mic_enabled=raw.get("chat_mic_enabled", "true").lower() == "true",
        preferred_mic_device_id=raw.get("preferred_mic_device_id", ""),
        voice_auto_listen=raw.get("voice_auto_listen", "true").lower() == "true",
        sync_mode=sync_mode,
        last_sync_at=raw.get("last_sync_at") or None,
        sync_status=raw.get("sync_status") or "synced",
        last_sync_summary=raw.get("last_sync_summary", ""),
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
    if payload.clear_gdrive_client_secret:
        set_setting(db, "gdrive_client_secret", "", commit=False)
    elif payload.gdrive_client_secret is not None and payload.gdrive_client_secret.strip():
        set_setting(db, "gdrive_client_secret", payload.gdrive_client_secret.strip(), commit=False)
    if payload.gdrive_folder_id is not None:
        old_folder = get_raw_settings_map(db).get("gdrive_folder_id", "")
        new_folder = payload.gdrive_folder_id.strip()
        set_setting(db, "gdrive_folder_id", new_folder, commit=False)
        if new_folder != old_folder:
            set_setting(db, "gdrive_resolved_folder_id", "", commit=False)
    if payload.ai_name is not None:
        set_setting(db, "ai_name", payload.ai_name.strip() or "Atlas", commit=False)
    if payload.ai_voice is not None:
        set_setting(db, "ai_voice", payload.ai_voice.strip() or "Puck", commit=False)
    if payload.atlas_gmail_address is not None:
        set_setting(
            db,
            "atlas_gmail_address",
            payload.atlas_gmail_address.strip(),
            commit=False,
        )
    if payload.clear_atlas_gmail_app_password:
        set_setting(db, "atlas_gmail_app_password", "", commit=False)
    elif (
        payload.atlas_gmail_app_password is not None
        and payload.atlas_gmail_app_password.strip()
    ):
        clean_pw = re.sub(r"\s+", "", payload.atlas_gmail_app_password)
        # Maskierungszeichen niemals über echtes Passwort speichern
        if not any(ch in clean_pw for ch in ("•", "*", "●", "…")) and "gespeichert" not in clean_pw.lower():
            set_setting(db, "atlas_gmail_app_password", clean_pw, commit=False)
    if payload.chat_mic_enabled is not None:
        set_setting(
            db,
            "chat_mic_enabled",
            "true" if payload.chat_mic_enabled else "false",
            commit=False,
        )
    if payload.preferred_mic_device_id is not None:
        set_setting(
            db,
            "preferred_mic_device_id",
            payload.preferred_mic_device_id.strip(),
            commit=False,
        )
    if payload.voice_auto_listen is not None:
        set_setting(
            db,
            "voice_auto_listen",
            "true" if payload.voice_auto_listen else "false",
            commit=False,
        )
    if payload.sync_mode is not None:
        set_setting(db, "sync_mode", payload.sync_mode, commit=False)
    if payload.auto_backup_enabled is not None:
        set_setting(db, "auto_backup_enabled", "true" if payload.auto_backup_enabled else "false", commit=False)
    if payload.auto_backup_time is not None:
        set_setting(db, "auto_backup_time", payload.auto_backup_time, commit=False)

    raw = get_raw_settings_map(db)
    effective_sync_mode = payload.sync_mode or raw.get("sync_mode", "auto")
    if effective_sync_mode == "auto":
        set_setting(db, "last_sync_at", datetime.now(timezone.utc).isoformat(), commit=False)
        set_setting(db, "sync_status", "synced", commit=False)

    db.commit()
    return build_settings_response(db)


def touch_auto_sync(db: Session) -> None:
    """Aktualisiert last_sync_at und stößt bei aktivem Auto-Sync + Drive-Verbindung den Hintergrund-Sync an."""
    raw = get_raw_settings_map(db)
    if raw.get("sync_mode", "auto") == "auto":
        set_setting(db, "last_sync_at", datetime.now(timezone.utc).isoformat(), commit=False)
        set_setting(db, "sync_status", "synced", commit=True)
        if is_gdrive_token_active(raw) and _auto_sync_hook is not None:
            try:
                _auto_sync_hook()
            except Exception:
                pass
    else:
        set_setting(db, "sync_status", "pending", commit=True)
