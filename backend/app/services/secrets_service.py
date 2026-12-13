from __future__ import annotations

import base64
import hashlib
import logging
import os
import threading
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from ..config import (
    ENV_ATLAS_GMAIL_APP_PASSWORD,
    ENV_ATLAS_SECRET_KEY,
    ENV_GDRIVE_CLIENT_SECRET,
    ENV_GEMINI_API_KEY,
    SECRETS_DIR,
    SECRETS_ENV_FILE,
)
from ..models import Setting

logger = logging.getLogger("personal_os.secrets")

# Alle sensiblen Schlüssel, die NIEMALS im Klartext in personal_os.db liegen dürfen
SECRET_SETTING_KEYS: frozenset[str] = frozenset(
    {
        "gemini_api_key",
        "atlas_gmail_app_password",
        "gdrive_client_secret",
        "gdrive_access_token",
        "gdrive_refresh_token",
    }
)

_SETTING_TO_ENV_NAME: dict[str, str] = {
    "gemini_api_key": "GEMINI_API_KEY",
    "atlas_gmail_app_password": "ATLAS_GMAIL_APP_PASSWORD",
    "gdrive_client_secret": "GDRIVE_CLIENT_SECRET",
    "gdrive_access_token": "GDRIVE_ACCESS_TOKEN",
    "gdrive_refresh_token": "GDRIVE_REFRESH_TOKEN",
}

_PROCESS_ENV_FALLBACKS: dict[str, str] = {
    "gemini_api_key": ENV_GEMINI_API_KEY,
    "atlas_gmail_app_password": ENV_ATLAS_GMAIL_APP_PASSWORD,
    "gdrive_client_secret": ENV_GDRIVE_CLIENT_SECRET,
}

_ENC_PREFIX = "enc:v1:"
_MASTER_KEY_FILE = SECRETS_DIR / ".master.key"
_LOCK = threading.RLock()


def _safe_chmod(path: Path, mode: int) -> None:
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def _ensure_secrets_dir() -> None:
    SECRETS_DIR.mkdir(parents=True, exist_ok=True)
    _safe_chmod(SECRETS_DIR, 0o700)


def _derive_fernet_key(raw_key: str) -> bytes:
    """Akzeptiert einen gültigen Fernet-Key oder leitet per SHA-256 einen 32-Byte-Key ab."""
    candidate = raw_key.strip().encode("utf-8")
    try:
        Fernet(candidate)
        return candidate
    except Exception:
        digest = hashlib.sha256(candidate).digest()
        return base64.urlsafe_b64encode(digest)


def _get_fernet() -> Fernet:
    """
    Liefert den Fernet-Verschlüsseler:
    1. Bevorzugt ATLAS_SECRET_KEY aus .env (serverseitige Umgebungsvariable).
    2. Fallback: Automatisch erzeugter chmod-600 Master-Key unter /app/secrets/.master.key
       (außerhalb von ./data/ und ./data/backups/).
    """
    env_key = os.getenv("ATLAS_SECRET_KEY", "").strip() or ENV_ATLAS_SECRET_KEY
    if env_key:
        return Fernet(_derive_fernet_key(env_key))

    with _LOCK:
        _ensure_secrets_dir()
        if _MASTER_KEY_FILE.exists():
            stored = _MASTER_KEY_FILE.read_text(encoding="utf-8").strip()
            if stored:
                return Fernet(_derive_fernet_key(stored))

        generated = Fernet.generate_key()
        _MASTER_KEY_FILE.write_bytes(generated + b"\n")
        _safe_chmod(_MASTER_KEY_FILE, 0o600)
        logger.info("Serverseitiger Master-Key unter %s erstellt (chmod 600).", _MASTER_KEY_FILE)
        return Fernet(generated)


def _read_secrets_env_file() -> dict[str, str]:
    if not SECRETS_ENV_FILE.exists():
        return {}
    result: dict[str, str] = {}
    try:
        for line in SECRETS_ENV_FILE.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            k, v = stripped.split("=", 1)
            k = k.strip()
            v = v.strip()
            if len(v) >= 2 and ((v[0] == '"' and v[-1] == '"') or (v[0] == "'" and v[-1] == "'")):
                v = v[1:-1]
            result[k] = v
    except OSError as exc:
        logger.warning("Konnte %s nicht lesen: %s", SECRETS_ENV_FILE, exc)
    return result


def _write_secrets_env_file(entries: dict[str, str]) -> None:
    _ensure_secrets_dir()
    lines = [
        "# Atlas Personal OS - Serverseitige Secrets (chmod 600, verschlüsselt, außerhalb von ./data/ & Backups)",
        "# Niemals committen oder in Google Drive synchronisieren!",
    ]
    for k in sorted(entries.keys()):
        v = entries[k]
        if v:
            lines.append(f'{k}="{v}"')
    payload = "\n".join(lines) + "\n"

    tmp_file = SECRETS_ENV_FILE.with_suffix(".env.tmp")
    tmp_file.write_text(payload, encoding="utf-8")
    _safe_chmod(tmp_file, 0o600)
    tmp_file.replace(SECRETS_ENV_FILE)
    _safe_chmod(SECRETS_ENV_FILE, 0o600)


def _decrypt_value(stored: str) -> str:
    if not stored:
        return ""
    if not stored.startswith(_ENC_PREFIX):
        return stored
    token = stored[len(_ENC_PREFIX) :].encode("ascii")
    try:
        return _get_fernet().decrypt(token).decode("utf-8")
    except InvalidToken:
        logger.error(
            "Secret konnte nicht entschlüsselt werden — stimmt ATLAS_SECRET_KEY in .env noch?"
        )
        return ""


def _encrypt_value(plaintext: str) -> str:
    if not plaintext:
        return ""
    token = _get_fernet().encrypt(plaintext.encode("utf-8")).decode("ascii")
    return f"{_ENC_PREFIX}{token}"


def get_secret(setting_key: str) -> str:
    """
    Liest einen sensiblen Schlüssel außerhalb von SQLite:
    1. Serverseitige secrets.env (/app/secrets/atlas_secrets.env, Fernet-verschlüsselt, chmod 600)
    2. Fallback auf Prozess-Umgebungsvariable (.env, z. B. GEMINI_API_KEY / ATLAS_GMAIL_APP_PASSWORD)
    """
    env_name = _SETTING_TO_ENV_NAME.get(setting_key)
    if not env_name:
        return ""

    with _LOCK:
        entries = _read_secrets_env_file()
        stored = entries.get(env_name, "")
        if stored:
            val = _decrypt_value(stored)
            if val:
                return val

    # Fallback auf .env / Container-Environment
    live_env = os.getenv(env_name, "").strip()
    if live_env:
        return live_env
    return _PROCESS_ENV_FALLBACKS.get(setting_key, "")


def get_secret_source(setting_key: str) -> str:
    env_name = _SETTING_TO_ENV_NAME.get(setting_key)
    if not env_name:
        return "none"
    with _LOCK:
        entries = _read_secrets_env_file()
        if entries.get(env_name):
            return "secrets_env"
    if os.getenv(env_name, "").strip() or _PROCESS_ENV_FALLBACKS.get(setting_key, ""):
        return "env"
    return "none"


def set_secret(setting_key: str, plaintext: str) -> None:
    """Speichert oder löscht ein Secret verschlüsselt in /app/secrets/atlas_secrets.env (chmod 600)."""
    env_name = _SETTING_TO_ENV_NAME.get(setting_key)
    if not env_name:
        return
    cleaned = (plaintext or "").strip()
    with _LOCK:
        entries = _read_secrets_env_file()
        if cleaned:
            entries[env_name] = _encrypt_value(cleaned)
        else:
            entries.pop(env_name, None)
        _write_secrets_env_file(entries)


def migrate_plaintext_secrets_from_db(db: Session) -> int:
    """
    Einmalige automatische Sicherheits-Migration beim Serverstart:
    Verschiebt eventuell noch vorhandene Klartext-Secrets aus personal_os.db (settings-Tabelle)
    in /app/secrets/atlas_secrets.env (Fernet-verschlüsselt, chmod 600) und löscht sie aus SQLite.
    """
    migrated = 0
    rows = db.query(Setting).filter(Setting.key.in_(SECRET_SETTING_KEYS)).all()
    dirty = False
    for row in rows:
        raw_val = (row.value or "").strip()
        if raw_val:
            # Nur migrieren, falls im externen Secret-Store noch kein Wert existiert
            if not get_secret(row.key):
                set_secret(row.key, raw_val)
            row.value = ""
            dirty = True
            migrated += 1
    if dirty:
        db.commit()
        logger.info(
            "Sicherheits-Migration: %d Klartext-Secret(s) aus personal_os.db in %s ausgelagert & bereinigt.",
            migrated,
            SECRETS_ENV_FILE,
        )
    return migrated
