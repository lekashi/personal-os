from __future__ import annotations

import asyncio
import logging
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from ..config import APP_TZ, BACKUP_DIR, DATABASE_PATH
from ..database import SessionLocal
from ..schemas import BackupFileOut, BackupStatusOut
from .secrets_service import SECRET_SETTING_KEYS
from .settings_service import get_raw_settings_map, set_setting

logger = logging.getLogger("personal_os.backup")

MAX_AUTO_BACKUPS = 14


def _atomic_sqlite_backup(source_db: Path, target_db: Path) -> None:
    """Erstellt ein konsistentes Online-Backup der SQLite-Datenbank und bereinigt sicherheitshalber alle Secret-Keys."""
    target_db.parent.mkdir(parents=True, exist_ok=True)
    src_conn = sqlite3.connect(str(source_db), timeout=30)
    dst_conn = sqlite3.connect(str(target_db), timeout=30)
    try:
        with dst_conn:
            src_conn.backup(dst_conn)
            placeholders = ",".join("?" for _ in SECRET_SETTING_KEYS)
            dst_conn.execute(
                f"UPDATE settings SET value = '' WHERE key IN ({placeholders})",
                tuple(SECRET_SETTING_KEYS),
            )
    finally:
        dst_conn.close()
        src_conn.close()


def _rotate_auto_backups() -> None:
    auto_files = sorted(
        BACKUP_DIR.glob("personal_os_auto_*.db"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for old_file in auto_files[MAX_AUTO_BACKUPS:]:
        try:
            old_file.unlink()
        except OSError:
            pass


def list_backup_files(limit: int = 10) -> list[BackupFileOut]:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(
        BACKUP_DIR.glob("*.db"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    out: list[BackupFileOut] = []
    for f in files[:limit]:
        stat = f.stat()
        created_iso = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
        out.append(
            BackupFileOut(
                filename=f.name,
                size_bytes=stat.st_size,
                created_at=created_iso,
            )
        )
    return out


def compute_next_scheduled_backup(auto_enabled: bool, time_hm: str) -> str:
    if not auto_enabled:
        return "Deaktiviert"
    try:
        hour, minute = [int(part) for part in time_hm.split(":")]
    except Exception:
        hour, minute = 3, 0

    now_local = datetime.now(APP_TZ)
    candidate = now_local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if candidate <= now_local:
        candidate += timedelta(days=1)
    return candidate.isoformat()


def create_database_backup(db: Session, kind: str = "manual") -> BackupFileOut:
    now_local = datetime.now(APP_TZ)
    stamp = now_local.strftime("%Y%m%d_%H%M%S")
    filename = f"personal_os_{kind}_{stamp}.db"
    target_path = BACKUP_DIR / filename

    _atomic_sqlite_backup(DATABASE_PATH, target_path)

    now_utc_iso = datetime.now(timezone.utc).isoformat()
    set_setting(db, "last_backup_at", now_utc_iso, commit=False)
    set_setting(db, "last_backup_filename", filename, commit=True)

    if kind == "auto":
        _rotate_auto_backups()

    stat = target_path.stat()
    return BackupFileOut(
        filename=filename,
        size_bytes=stat.st_size,
        created_at=now_utc_iso,
    )


def get_backup_status(db: Session) -> BackupStatusOut:
    raw = get_raw_settings_map(db)
    auto_enabled = raw.get("auto_backup_enabled", "true").lower() == "true"
    auto_time = raw.get("auto_backup_time") or "03:00"
    db_size = DATABASE_PATH.stat().st_size if DATABASE_PATH.exists() else 0
    all_backups = list(BACKUP_DIR.glob("*.db")) if BACKUP_DIR.exists() else []

    return BackupStatusOut(
        auto_backup_enabled=auto_enabled,
        auto_backup_time=auto_time,
        next_scheduled_backup=compute_next_scheduled_backup(auto_enabled, auto_time),
        last_backup_at=raw.get("last_backup_at") or None,
        last_backup_filename=raw.get("last_backup_filename") or None,
        database_size_bytes=db_size,
        backup_count=len(all_backups),
        recent_backups=list_backup_files(limit=8),
    )


async def nightly_backup_scheduler(stop_event: asyncio.Event) -> None:
    """Hintergrund-Loop für das geplante automatische Nacht-Backup (standardmäßig 03:00 Uhr)."""
    last_auto_run_date: str | None = None

    while not stop_event.is_set():
        try:
            with SessionLocal() as db:
                raw = get_raw_settings_map(db)
                auto_enabled = raw.get("auto_backup_enabled", "true").lower() == "true"
                auto_time = raw.get("auto_backup_time") or "03:00"

                if auto_enabled:
                    now_local = datetime.now(APP_TZ)
                    today_str = now_local.date().isoformat()
                    now_hm = now_local.strftime("%H:%M")

                    if now_hm == auto_time and last_auto_run_date != today_str:
                        backup_info = create_database_backup(db, kind="auto")
                        last_auto_run_date = today_str
                        logger.info("Automatisches Nacht-Backup erstellt: %s", backup_info.filename)
        except Exception as exc:
            logger.exception("Fehler im automatischen Backup-Scheduler: %s", exc)

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=30.0)
        except asyncio.TimeoutError:
            continue
