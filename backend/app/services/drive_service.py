from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import re
import sqlite3
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
from pypdf import PdfReader
from sqlalchemy.orm import Session

from ..config import (
    BACKUP_DIR,
    COURSES_DIR,
    DATA_DIR,
    DATABASE_PATH,
    SESSIONS_DIR,
    SUBMISSIONS_DIR,
    SYNC_EXPORT_DIR,
)
from ..database import SessionLocal
from ..models import DriveSyncItem, StudyCourse
from ..schemas import DriveStatusOut, DriveSyncReportOut
from .secrets_service import SECRET_SETTING_KEYS
from .settings_service import (
    get_raw_settings_map,
    is_gdrive_token_active,
    register_auto_sync_hook,
    set_setting,
)

logger = logging.getLogger("personal_os.drive")

DRIVE_API_BASE = "https://www.googleapis.com/drive/v3"
DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive"

_sync_lock = asyncio.Lock()
_auto_sync_wake_event: asyncio.Event | None = None


class DriveServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _extract_pdf_text_and_pages(pdf_path: Path) -> tuple[str, int]:
    try:
        reader = PdfReader(str(pdf_path))
        pages = len(reader.pages)
        chunks: list[str] = []
        # Bis zu 120 Seiten Text für schnellen lokalen Kontext extrahieren
        for idx, page in enumerate(reader.pages[:120]):
            txt = (page.extract_text() or "").strip()
            if txt:
                chunks.append(f"[Seite {idx + 1}]\n{txt}")
        return "\n\n".join(chunks)[:250_000], pages
    except Exception:
        return "", 0


def _atomic_db_snapshot(target_path: Path) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(str(DATABASE_PATH), timeout=30)
    dst = sqlite3.connect(str(target_path), timeout=30)
    try:
        with dst:
            src.backup(dst)
            placeholders = ",".join("?" for _ in SECRET_SETTING_KEYS)
            dst.execute(
                f"UPDATE settings SET value = '' WHERE key IN ({placeholders})",
                tuple(SECRET_SETTING_KEYS),
            )
    finally:
        dst.close()
        src.close()


async def _fetch_drive_user_email(client: httpx.AsyncClient, token: str) -> str:
    try:
        resp = await client.get(
            f"{DRIVE_API_BASE}/about",
            params={"fields": "user(emailAddress,displayName)"},
            headers={"Authorization": f"Bearer {token}"},
        )
        if resp.status_code == 200:
            data = resp.json()
            return str(data.get("user", {}).get("emailAddress") or "")
    except Exception:
        pass
    return ""


async def register_browser_access_token(
    db: Session,
    access_token: str,
    expires_in: int = 3599,
    user_email: str | None = None,
) -> DriveStatusOut:
    token = access_token.strip()
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=max(60, expires_in - 30))

    async with httpx.AsyncClient(timeout=20.0) as client:
        # Token durch Abfrage von /drive/v3/about verifizieren
        resp = await client.get(
            f"{DRIVE_API_BASE}/about",
            params={"fields": "user(emailAddress,displayName)"},
            headers={"Authorization": f"Bearer {token}"},
        )
        if resp.status_code != 200:
            raise DriveServiceError(
                "Google Drive Access-Token wurde von Google abgelehnt. Bitte prüfe Berechtigungen & Drive API Aktivierung.",
                status_code=401,
            )
        detected_email = str(resp.json().get("user", {}).get("emailAddress") or "")

    final_email = (user_email or detected_email or "").strip()
    set_setting(db, "gdrive_access_token", token, commit=False)
    set_setting(db, "gdrive_token_expires_at", expires_at.isoformat(), commit=False)
    if final_email:
        set_setting(db, "gdrive_user_email", final_email, commit=False)
    db.commit()
    return get_drive_status(db)


def build_oauth_authorization_url(db: Session, redirect_uri: str) -> str:
    raw = get_raw_settings_map(db)
    client_id = raw.get("gdrive_client_id", "").strip()
    if not client_id:
        raise DriveServiceError(
            "Keine Google Drive OAuth Client-ID in den Einstellungen hinterlegt.",
            status_code=400,
        )
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": DRIVE_SCOPE,
        "access_type": "offline",
        "include_granted_scopes": "true",
        "prompt": "consent",
    }
    return f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}"


async def exchange_oauth_code(db: Session, code: str, redirect_uri: str) -> DriveStatusOut:
    raw = get_raw_settings_map(db)
    client_id = raw.get("gdrive_client_id", "").strip()
    client_secret = raw.get("gdrive_client_secret", "").strip()
    if not client_id or not client_secret:
        raise DriveServiceError(
            "Für den Server-Code-Austausch werden Client-ID und Client-Secret benötigt. "
            "Alternativ nutze den direkten Browser-Login-Button (benötigt nur Client-ID).",
            status_code=400,
        )

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code.strip(),
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if resp.status_code != 200:
            raise DriveServiceError(
                f"OAuth-Token-Austausch fehlgeschlagen: {resp.text}",
                status_code=400,
            )
        token_data = resp.json()
        access_token = str(token_data["access_token"])
        expires_in = int(token_data.get("expires_in", 3599))
        refresh_token = str(token_data.get("refresh_token") or "")
        email = await _fetch_drive_user_email(client, access_token)

    expires_at = datetime.now(timezone.utc) + timedelta(seconds=max(60, expires_in - 30))
    set_setting(db, "gdrive_access_token", access_token, commit=False)
    set_setting(db, "gdrive_token_expires_at", expires_at.isoformat(), commit=False)
    if refresh_token:
        set_setting(db, "gdrive_refresh_token", refresh_token, commit=False)
    if email:
        set_setting(db, "gdrive_user_email", email, commit=False)
    db.commit()
    return get_drive_status(db)


async def get_valid_access_token(db: Session) -> str:
    raw = get_raw_settings_map(db)
    token = raw.get("gdrive_access_token", "").strip()
    exp_str = raw.get("gdrive_token_expires_at", "").strip()

    if token and exp_str:
        try:
            exp_dt = datetime.fromisoformat(exp_str)
            if exp_dt.tzinfo is None:
                exp_dt = exp_dt.replace(tzinfo=timezone.utc)
            if exp_dt > datetime.now(timezone.utc) + timedelta(seconds=30):
                return token
        except ValueError:
            pass

    # Versuche automatischen Refresh über Refresh-Token (falls vorhanden)
    refresh_tok = raw.get("gdrive_refresh_token", "").strip()
    client_id = raw.get("gdrive_client_id", "").strip()
    client_secret = raw.get("gdrive_client_secret", "").strip()

    if refresh_tok and client_id and client_secret:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                GOOGLE_TOKEN_URL,
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "refresh_token": refresh_tok,
                    "grant_type": "refresh_token",
                },
            )
            if resp.status_code == 200:
                data = resp.json()
                new_token = str(data["access_token"])
                expires_in = int(data.get("expires_in", 3599))
                expires_at = datetime.now(timezone.utc) + timedelta(
                    seconds=max(60, expires_in - 30)
                )
                set_setting(db, "gdrive_access_token", new_token, commit=False)
                set_setting(db, "gdrive_token_expires_at", expires_at.isoformat(), commit=True)
                return new_token

    raise DriveServiceError(
        "Google Drive Sitzung nicht verbunden oder abgelaufen. Bitte klicke unter "
        "‚Einstellungen → Synchronisation‘ auf ‚Mit Google Drive verbinden‘.",
        status_code=401,
    )


def disconnect_drive_session(db: Session) -> DriveStatusOut:
    set_setting(db, "gdrive_access_token", "", commit=False)
    set_setting(db, "gdrive_refresh_token", "", commit=False)
    set_setting(db, "gdrive_token_expires_at", "", commit=False)
    set_setting(db, "gdrive_user_email", "", commit=True)
    return get_drive_status(db)


def get_drive_status(db: Session) -> DriveStatusOut:
    raw = get_raw_settings_map(db)
    tracked_count = db.query(DriveSyncItem).count()
    return DriveStatusOut(
        client_id_configured=bool(raw.get("gdrive_client_id", "").strip()),
        client_id=raw.get("gdrive_client_id", "").strip(),
        client_secret_configured=bool(raw.get("gdrive_client_secret", "").strip()),
        has_refresh_token=bool(raw.get("gdrive_refresh_token", "").strip()),
        connected=is_gdrive_token_active(raw),
        user_email=raw.get("gdrive_user_email", ""),
        token_expires_at=raw.get("gdrive_token_expires_at") or None,
        target_folder_spec=raw.get("gdrive_folder_id", "") or "PersonalOS_Sync",
        resolved_folder_id=raw.get("gdrive_resolved_folder_id", ""),
        tracked_files_count=tracked_count,
        last_sync_at=raw.get("last_sync_at") or None,
        last_sync_summary=raw.get("last_sync_summary", ""),
    )


async def _find_or_create_folder(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    folder_name: str,
    parent_id: str | None = None,
) -> tuple[str, str]:
    safe_name = folder_name.replace("'", "\\'")
    q_parts = [
        "mimeType = 'application/vnd.google-apps.folder'",
        f"name = '{safe_name}'",
        "trashed = false",
    ]
    if parent_id:
        q_parts.append(f"'{parent_id}' in parents")

    resp = await client.get(
        f"{DRIVE_API_BASE}/files",
        params={"q": " and ".join(q_parts), "fields": "files(id,name)", "pageSize": 5},
        headers=headers,
    )
    if resp.status_code == 200:
        files = resp.json().get("files", [])
        if files:
            return str(files[0]["id"]), str(files[0]["name"])

    metadata: dict[str, Any] = {
        "name": folder_name,
        "mimeType": "application/vnd.google-apps.folder",
    }
    if parent_id:
        metadata["parents"] = [parent_id]

    create_resp = await client.post(
        f"{DRIVE_API_BASE}/files",
        params={"fields": "id,name"},
        headers={**headers, "Content-Type": "application/json"},
        json=metadata,
    )
    if create_resp.status_code not in (200, 201):
        raise DriveServiceError(
            f"Konnte Zielordner ‚{folder_name}‘ auf Google Drive nicht erstellen: {create_resp.text}",
            status_code=502,
        )
    created = create_resp.json()
    return str(created["id"]), str(created["name"])


async def _resolve_root_sync_folder(
    db: Session,
    client: httpx.AsyncClient,
    headers: dict[str, str],
) -> tuple[str, str]:
    """
     Akzeptiert sowohl eine echte Google-Drive-Ordner-ID (z. B. 1AbCdEf...)
    als auch einen Ordnernamen wie ‚PersonalOS_Sync‘.
    """
    raw = get_raw_settings_map(db)
    folder_spec = (raw.get("gdrive_folder_id") or "").strip() or "PersonalOS_Sync"

    # Prüfen, ob folder_spec bereits eine gültige Drive-Folder-ID ist
    looks_like_id = (
        len(folder_spec) >= 18
        and " " not in folder_spec
        and folder_spec != "PersonalOS_Sync"
        and re.match(r"^[A-Za-z0-9_-]+$", folder_spec) is not None
    )
    if looks_like_id:
        check = await client.get(
            f"{DRIVE_API_BASE}/files/{folder_spec}",
            params={"fields": "id,name,mimeType,trashed"},
            headers=headers,
        )
        if check.status_code == 200:
            meta = check.json()
            if not meta.get("trashed") and meta.get("mimeType") == "application/vnd.google-apps.folder":
                folder_id = str(meta["id"])
                folder_name = str(meta.get("name") or "PersonalOS_Sync")
                set_setting(db, "gdrive_resolved_folder_id", folder_id, commit=True)
                return folder_id, folder_name

    # Andernfalls Ordner mit diesem Namen suchen oder neu anlegen
    folder_id, folder_name = await _find_or_create_folder(client, headers, folder_spec)
    set_setting(db, "gdrive_resolved_folder_id", folder_id, commit=True)
    return folder_id, folder_name


async def _list_drive_folder_files(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    folder_id: str,
) -> list[dict[str, Any]]:
    q = f"'{folder_id}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'"
    resp = await client.get(
        f"{DRIVE_API_BASE}/files",
        params={
            "q": q,
            "fields": "files(id,name,mimeType,modifiedTime,size)",
            "pageSize": 200,
        },
        headers=headers,
    )
    if resp.status_code != 200:
        return []
    return list(resp.json().get("files", []))


async def _upload_or_update_drive_file(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    local_path: Path,
    parent_folder_id: str,
    existing_drive_id: str | None = None,
    drive_filename: str | None = None,
) -> dict[str, Any]:
    target_name = drive_filename or local_path.name
    guessed_mime, _ = mimetypes.guess_type(target_name)
    mime_type = guessed_mime or "application/octet-stream"
    file_bytes = local_path.read_bytes()

    boundary = "===PersonalOSDriveBoundary7f8a9b==="
    meta_dict: dict[str, Any] = {"name": target_name}
    if not existing_drive_id:
        meta_dict["parents"] = [parent_folder_id]

    meta_part = (
        f"--{boundary}\r\n"
        "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        f"{json.dumps(meta_dict, ensure_ascii=False)}\r\n"
        f"--{boundary}\r\n"
        f"Content-Type: {mime_type}\r\n\r\n"
    ).encode("utf-8")
    end_part = f"\r\n--{boundary}--\r\n".encode("utf-8")
    body = meta_part + file_bytes + end_part

    req_headers = {
        **headers,
        "Content-Type": f"multipart/related; boundary={boundary}",
    }

    if existing_drive_id:
        resp = await client.patch(
            f"{DRIVE_UPLOAD_BASE}/files/{existing_drive_id}",
            params={"uploadType": "multipart", "fields": "id,name,modifiedTime,size"},
            headers=req_headers,
            content=body,
        )
        if resp.status_code == 404:
            existing_drive_id = None
        elif resp.status_code not in (200, 201):
            raise DriveServiceError(f"Drive-Update für {target_name} fehlgeschlagen ({resp.status_code}).")
        else:
            return resp.json()

    resp = await client.post(
        f"{DRIVE_UPLOAD_BASE}/files",
        params={"uploadType": "multipart", "fields": "id,name,modifiedTime,size"},
        headers=req_headers,
        content=body,
    )
    if resp.status_code not in (200, 201):
        raise DriveServiceError(f"Drive-Upload für {target_name} fehlgeschlagen ({resp.status_code}).")
    return resp.json()


async def _download_drive_file(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    file_id: str,
    dest_path: Path,
) -> None:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    resp = await client.get(
        f"{DRIVE_API_BASE}/files/{file_id}",
        params={"alt": "media"},
        headers=headers,
    )
    if resp.status_code != 200:
        raise DriveServiceError(f"Download von Datei {file_id} fehlgeschlagen ({resp.status_code}).")
    dest_path.write_bytes(resp.content)


def _export_course_markdown_files(db: Session) -> list[Path]:
    """Exportiert aktuelle KI-Master-Zusammenfassungen als Markdown-Dateien für den Drive-Sync."""
    SYNC_EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    exported: list[Path] = []
    courses = db.query(StudyCourse).all()
    for c in courses:
        if c.master_summary.strip():
            safe_slug = re.sub(r"[^A-Za-z0-9äöüÄÖÜß_-]+", "_", c.name).strip("_") or c.id[:8]
            md_path = SYNC_EXPORT_DIR / f"{safe_slug}_Master_Zusammenfassung.md"
            content = f"# {c.name} — Master-Zusammenfassung\n\n{c.master_summary}\n"
            if not md_path.exists() or md_path.read_text(encoding="utf-8", errors="ignore") != content:
                md_path.write_text(content, encoding="utf-8")
            exported.append(md_path)
    return exported


async def sync_with_google_drive(db: Session) -> DriveSyncReportOut:
    """
    Führt die bidirektionale Synchronisation mit dem Ziel-Ordner (PersonalOS_Sync) aus:
    1. Aktuelles SQLite-Backup in PersonalOS_Sync/Backups hochladen
    2. Lokale Vorlesungs-PDFs, Skripte, Audios, Zusammenfassungen & Lösungen hochladen
    3. Neue/aktualisierte Dateien (z. B. Skript-PDFs vom Galaxy Tab S8) aus Drive herunterladen & als Kurs importieren
    """
    async with _sync_lock:
        now_iso = datetime.now(timezone.utc).isoformat()
        token = await get_valid_access_token(db)
        headers = {"Authorization": f"Bearer {token}"}

        uploaded = 0
        downloaded = 0
        imported_courses = 0
        backed_up_db = False
        synced_files: list[str] = []
        errors: list[str] = []

        async with httpx.AsyncClient(timeout=90.0) as client:
            root_id, root_name = await _resolve_root_sync_folder(db, client, headers)
            scripts_folder_id, _ = await _find_or_create_folder(
                client, headers, "Skripte_und_Vorlesungen", parent_id=root_id
            )
            exams_folder_id, _ = await _find_or_create_folder(
                client, headers, "Klausuren_und_Loesungen", parent_id=root_id
            )
            backups_folder_id, _ = await _find_or_create_folder(
                client, headers, "Backups", parent_id=root_id
            )

            # Bestehende Studienfächer automatisch mit Uni/{Skripte,Vorlesungen,Lösungen}/<Fach> abgleichen
            await ensure_all_courses_uni_folders(db)

            # 1. Konsistentes Online-SQLite-Backup nach Drive hochladen
            sync_db_snapshot = BACKUP_DIR / "personal_os_sync_latest.db"
            try:
                _atomic_db_snapshot(sync_db_snapshot)
                rel_db = sync_db_snapshot.relative_to(DATA_DIR).as_posix()
                rec = db.query(DriveSyncItem).filter(DriveSyncItem.local_rel_path == rel_db).first()
                remote_backups = await _list_drive_folder_files(client, headers, backups_folder_id)
                existing_id = rec.drive_file_id if rec else next(
                    (str(f["id"]) for f in remote_backups if f.get("name") == "personal_os_sync_latest.db"),
                    None,
                )
                up_meta = await _upload_or_update_drive_file(
                    client,
                    headers,
                    sync_db_snapshot,
                    backups_folder_id,
                    existing_drive_id=existing_id,
                )
                stat = sync_db_snapshot.stat()
                if rec is None:
                    rec = DriveSyncItem(
                        local_rel_path=rel_db,
                        drive_file_id=str(up_meta["id"]),
                        drive_name="personal_os_sync_latest.db",
                        category="backup",
                        mime_type="application/x-sqlite3",
                    )
                    db.add(rec)
                rec.drive_file_id = str(up_meta["id"])
                rec.local_mtime = stat.st_mtime
                rec.drive_modified_time = str(up_meta.get("modifiedTime") or "")
                rec.size_bytes = stat.st_size
                rec.last_synced_at = datetime.now(timezone.utc)
                db.commit()
                backed_up_db = True
                uploaded += 1
                synced_files.append("Backups/personal_os_sync_latest.db")
            except Exception as exc:
                errors.append(f"DB-Backup-Sync: {exc}")

            # 2. Lokale Dateien -> Drive hochladen (Skripte, Audios, Zusammenfassungen, Lösungen)
            _export_course_markdown_files(db)

            upload_targets: list[tuple[Path, str, str]] = []
            for p in sorted(COURSES_DIR.glob("*")):
                if p.is_file():
                    upload_targets.append((p, scripts_folder_id, "course_script"))
            for p in sorted(SESSIONS_DIR.glob("*")):
                if p.is_file():
                    upload_targets.append((p, scripts_folder_id, "lecture_session"))
            for p in sorted(SYNC_EXPORT_DIR.glob("*.md")):
                if p.is_file():
                    upload_targets.append((p, scripts_folder_id, "summary_md"))
            for p in sorted(SUBMISSIONS_DIR.glob("*")):
                if p.is_file():
                    upload_targets.append((p, exams_folder_id, "exam_submission"))

            for local_file, target_folder_id, cat in upload_targets:
                try:
                    rel_path = local_file.relative_to(DATA_DIR).as_posix()
                    stat = local_file.stat()
                    rec = (
                        db.query(DriveSyncItem)
                        .filter(DriveSyncItem.local_rel_path == rel_path)
                        .first()
                    )
                    if rec and abs(rec.local_mtime - stat.st_mtime) < 0.5:
                        continue

                    up_meta = await _upload_or_update_drive_file(
                        client,
                        headers,
                        local_file,
                        target_folder_id,
                        existing_drive_id=rec.drive_file_id if rec else None,
                    )
                    if rec is None:
                        rec = DriveSyncItem(
                            local_rel_path=rel_path,
                            drive_file_id=str(up_meta["id"]),
                            drive_name=local_file.name,
                            category=cat,
                        )
                        db.add(rec)
                    rec.drive_file_id = str(up_meta["id"])
                    rec.local_mtime = stat.st_mtime
                    rec.drive_modified_time = str(up_meta.get("modifiedTime") or "")
                    rec.size_bytes = stat.st_size
                    rec.last_synced_at = datetime.now(timezone.utc)
                    db.commit()
                    uploaded += 1
                    synced_files.append(local_file.name)
                except Exception as exc:
                    errors.append(f"Upload {local_file.name}: {exc}")

            # 3. Bidirektional: Dateien aus PersonalOS_Sync (Root + Skripte_und_Vorlesungen) herunterladen
            remote_root_files = await _list_drive_folder_files(client, headers, root_id)
            remote_script_files = await _list_drive_folder_files(
                client, headers, scripts_folder_id
            )
            allowed_exts = {".pdf", ".mp3", ".m4a", ".wav", ".webm", ".ogg", ".md", ".txt"}

            known_by_drive_id = {
                item.drive_file_id: item for item in db.query(DriveSyncItem).all()
            }

            for rfile in [*remote_root_files, *remote_script_files]:
                fid = str(rfile.get("id") or "")
                fname = str(rfile.get("name") or "")
                rmod = str(rfile.get("modifiedTime") or "")
                if not fid or not fname:
                    continue

                ext = Path(fname).suffix.lower()
                if ext not in allowed_exts or fname.endswith("_Master_Zusammenfassung.md"):
                    continue

                tracked = known_by_drive_id.get(fid)
                if tracked is not None:
                    local_target = DATA_DIR / tracked.local_rel_path
                    if local_target.exists() and tracked.drive_modified_time == rmod:
                        continue
                else:
                    dest_dir = COURSES_DIR if ext == ".pdf" else SESSIONS_DIR
                    safe_fname = re.sub(r'[<>:"/\\|?*]', "_", fname)
                    local_target = dest_dir / safe_fname

                try:
                    await _download_drive_file(client, headers, fid, local_target)
                    stat = local_target.stat()
                    rel_path = local_target.relative_to(DATA_DIR).as_posix()

                    rec = (
                        db.query(DriveSyncItem)
                        .filter(DriveSyncItem.local_rel_path == rel_path)
                        .first()
                    )
                    if rec is None:
                        rec = DriveSyncItem(
                            local_rel_path=rel_path,
                            drive_file_id=fid,
                            drive_name=fname,
                            category="drive_import",
                            mime_type=str(rfile.get("mimeType") or "application/octet-stream"),
                        )
                        db.add(rec)
                    rec.drive_file_id = fid
                    rec.local_mtime = stat.st_mtime
                    rec.drive_modified_time = rmod
                    rec.size_bytes = stat.st_size
                    rec.last_synced_at = datetime.now(timezone.utc)
                    db.commit()
                    known_by_drive_id[fid] = rec

                    downloaded += 1
                    synced_files.append(f"↓ {fname}")

                    # Neue PDFs automatisch als Studien-Kurs/Skript registrieren
                    if ext == ".pdf":
                        existing_course = (
                            db.query(StudyCourse)
                            .filter(StudyCourse.script_path == str(local_target))
                            .first()
                        )
                        if existing_course is None:
                            extracted_txt, pages = _extract_pdf_text_and_pages(local_target)
                            course_title = Path(fname).stem.replace("_", " ").strip() or fname
                            new_course = StudyCourse(
                                name=course_title,
                                script_filename=fname,
                                script_path=str(local_target),
                                script_extracted_text=extracted_txt,
                                script_page_count=pages,
                                drive_file_id=fid,
                            )
                            db.add(new_course)
                            db.commit()
                            imported_courses += 1
                except Exception as exc:
                    errors.append(f"Download {fname}: {exc}")

        summary = (
            f"Drive ({root_name}): ↑{uploaded} hochgeladen, ↓{downloaded} geladen"
            + (f", {imported_courses} Skript(e) importiert" if imported_courses else "")
        )
        set_setting(db, "last_sync_at", now_iso, commit=False)
        set_setting(db, "sync_status", "synced" if not errors else "warning", commit=False)
        set_setting(db, "last_sync_summary", summary, commit=True)

        return DriveSyncReportOut(
            ok=len(errors) == 0,
            connected=True,
            folder_id=root_id,
            folder_name=root_name,
            uploaded=uploaded,
            downloaded=downloaded,
            imported_courses=imported_courses,
            backed_up_db=backed_up_db,
            synced_files=synced_files[:30],
            errors=errors,
            synced_at=now_iso,
        )


def trigger_background_drive_sync() -> None:
    if _auto_sync_wake_event is not None:
        _auto_sync_wake_event.set()


# ==============================================================================
# AUTO-ORDNER FÜR STUDIENFÄCHER (Uni/<Fachname>) & AGENT-DRIVE-TOOLS
# ==============================================================================
async def ensure_uni_course_folders(db: Session, course_name: str) -> dict[str, str]:
    """
    Legt im Google-Drive-Hauptordner ‚Uni‘ automatisch 1:1-Unterordner in
    ‚Uni/Skripte/<Fachname>‘, ‚Uni/Vorlesungen/<Fachname>‘ und ‚Uni/Lösungen/<Fachname>‘
    an (ohne Duplikate, falls ein Ordner bereits existiert).
    """
    raw = get_raw_settings_map(db)
    if not is_gdrive_token_active(raw):
        return {}
    clean_name = course_name.strip()
    if not clean_name:
        return {}
    try:
        token = await get_valid_access_token(db)
        headers = {"Authorization": f"Bearer {token}"}
        async with httpx.AsyncClient(timeout=30.0) as client:
            uni_id, _ = await _find_or_create_folder(client, headers, "Uni")
            scripts_root_id, _ = await _find_or_create_folder(
                client, headers, "Skripte", parent_id=uni_id
            )
            lectures_root_id, _ = await _find_or_create_folder(
                client, headers, "Vorlesungen", parent_id=uni_id
            )
            solutions_root_id, _ = await _find_or_create_folder(
                client, headers, "Lösungen", parent_id=uni_id
            )

            scripts_sub_id, _ = await _find_or_create_folder(
                client, headers, clean_name, parent_id=scripts_root_id
            )
            lectures_sub_id, _ = await _find_or_create_folder(
                client, headers, clean_name, parent_id=lectures_root_id
            )
            solutions_sub_id, _ = await _find_or_create_folder(
                client, headers, clean_name, parent_id=solutions_root_id
            )
            return {
                "scripts": scripts_sub_id,
                "lectures": lectures_sub_id,
                "solutions": solutions_sub_id,
            }
    except Exception as exc:
        logger.warning("Konnte Uni-Unterordner für %s nicht anlegen: %s", course_name, exc)
        return {}


async def ensure_uni_course_folder(db: Session, course_name: str) -> str | None:
    folders = await ensure_uni_course_folders(db, course_name)
    return folders.get("scripts")


async def rename_drive_folders(
    db: Session,
    folder_ids: list[str | None],
    new_name: str,
) -> None:
    """Benennt alle verknüpften Fach-Unterordner in Google Drive automatisch mit um."""
    valid_ids = [fid for fid in folder_ids if fid]
    if not valid_ids or not new_name.strip():
        return
    raw = get_raw_settings_map(db)
    if not is_gdrive_token_active(raw):
        return
    try:
        token = await get_valid_access_token(db)
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        async with httpx.AsyncClient(timeout=25.0) as client:
            for fid in valid_ids:
                await client.patch(
                    f"{DRIVE_API_BASE}/files/{fid}",
                    headers=headers,
                    json={"name": new_name.strip()},
                )
    except Exception as exc:
        logger.warning("Konnte Drive-Ordner nicht auf %s umbenennen: %s", new_name, exc)


async def ensure_all_courses_uni_folders(db: Session) -> None:
    """Stellt beim Sync sicher, dass alle bestehenden Fächer ihre Uni-Unterordner besitzen."""
    courses = db.query(StudyCourse).all()
    for c in courses:
        if c.drive_scripts_folder_id and c.drive_lectures_folder_id and c.drive_solutions_folder_id:
            continue
        folders = await ensure_uni_course_folders(db, c.name)
        if folders:
            c.drive_scripts_folder_id = folders.get("scripts") or c.drive_scripts_folder_id
            c.drive_lectures_folder_id = folders.get("lectures") or c.drive_lectures_folder_id
            c.drive_solutions_folder_id = folders.get("solutions") or c.drive_solutions_folder_id
            c.drive_folder_id = c.drive_scripts_folder_id or c.drive_folder_id
            db.commit()


async def upload_file_to_drive_folder(
    db: Session,
    local_path: Path,
    folder_id: str,
    drive_filename: str | None = None,
) -> str | None:
    raw = get_raw_settings_map(db)
    if not folder_id or not is_gdrive_token_active(raw):
        return None
    try:
        token = await get_valid_access_token(db)
        headers = {"Authorization": f"Bearer {token}"}
        async with httpx.AsyncClient(timeout=60.0) as client:
            meta = await _upload_or_update_drive_file(
                client,
                headers,
                local_path,
                parent_folder_id=folder_id,
                drive_filename=drive_filename or local_path.name,
            )
            return str(meta.get("id") or "")
    except Exception as exc:
        logger.warning("Direkt-Upload in Drive-Ordner %s fehlgeschlagen: %s", folder_id, exc)
        return None


def _get_sync_access_token(db: Session) -> str | None:
    raw = get_raw_settings_map(db)
    if not is_gdrive_token_active(raw):
        return None
    token = raw.get("gdrive_access_token", "").strip()
    if token:
        return token
    refresh_tok = raw.get("gdrive_refresh_token", "").strip()
    client_id = raw.get("gdrive_client_id", "").strip()
    client_secret = raw.get("gdrive_client_secret", "").strip()
    if refresh_tok and client_id and client_secret:
        try:
            with httpx.Client(timeout=15.0) as client:
                resp = client.post(
                    GOOGLE_TOKEN_URL,
                    data={
                        "client_id": client_id,
                        "client_secret": client_secret,
                        "refresh_token": refresh_tok,
                        "grant_type": "refresh_token",
                    },
                )
                if resp.status_code == 200:
                    data = resp.json()
                    new_tok = str(data["access_token"])
                    exp = datetime.now(timezone.utc) + timedelta(
                        seconds=max(60, int(data.get("expires_in", 3599)) - 30)
                    )
                    set_setting(db, "gdrive_access_token", new_tok, commit=False)
                    set_setting(db, "gdrive_token_expires_at", exp.isoformat(), commit=True)
                    return new_tok
        except Exception:
            pass
    return None


def _find_or_create_folder_sync(
    client: httpx.Client,
    headers: dict[str, str],
    folder_name: str,
    parent_id: str | None = None,
) -> tuple[str, str]:
    safe_name = folder_name.replace("'", "\\'")
    q_parts = [
        "mimeType = 'application/vnd.google-apps.folder'",
        f"name = '{safe_name}'",
        "trashed = false",
    ]
    if parent_id:
        q_parts.append(f"'{parent_id}' in parents")

    resp = client.get(
        f"{DRIVE_API_BASE}/files",
        params={"q": " and ".join(q_parts), "fields": "files(id,name)", "pageSize": 5},
        headers=headers,
    )
    if resp.status_code == 200:
        files = resp.json().get("files", [])
        if files:
            return str(files[0]["id"]), str(files[0]["name"])

    metadata: dict[str, Any] = {
        "name": folder_name,
        "mimeType": "application/vnd.google-apps.folder",
    }
    if parent_id:
        metadata["parents"] = [parent_id]

    create_resp = client.post(
        f"{DRIVE_API_BASE}/files",
        params={"fields": "id,name"},
        headers={**headers, "Content-Type": "application/json"},
        json=metadata,
    )
    if create_resp.status_code not in (200, 201):
        raise DriveServiceError(f"Ordner ‚{folder_name}‘ konnte nicht erstellt werden.")
    created = create_resp.json()
    return str(created["id"]), str(created["name"])


def drive_search_files_sync(
    db: Session,
    query: str = "",
    folder_name: str = "",
) -> dict[str, Any]:
    token = _get_sync_access_token(db)
    if not token:
        return {
            "ok": False,
            "error": "Google Drive ist aktuell nicht verbunden. Bitte unter Einstellungen → Google Drive Sync verbinden.",
        }
    headers = {"Authorization": f"Bearer {token}"}
    q_parts = ["trashed = false"]
    clean_q = query.strip().replace("'", "\\'")
    if clean_q:
        q_parts.append(f"name contains '{clean_q}'")

    try:
        with httpx.Client(timeout=20.0) as client:
            if folder_name.strip():
                fid, _ = _find_or_create_folder_sync(client, headers, folder_name.strip())
                q_parts.append(f"'{fid}' in parents")

            resp = client.get(
                f"{DRIVE_API_BASE}/files",
                params={
                    "q": " and ".join(q_parts),
                    "fields": "files(id,name,mimeType,modifiedTime,webViewLink)",
                    "pageSize": 25,
                    "orderBy": "modifiedTime desc",
                },
                headers=headers,
            )
            if resp.status_code != 200:
                return {"ok": False, "error": f"Google Drive Suche fehlgeschlagen ({resp.status_code})."}
            files = resp.json().get("files", [])
            return {
                "ok": True,
                "count": len(files),
                "files": [
                    {
                        "id": f.get("id"),
                        "name": f.get("name"),
                        "mimeType": f.get("mimeType"),
                        "modifiedTime": f.get("modifiedTime"),
                        "webViewLink": f.get("webViewLink", ""),
                    }
                    for f in files
                ],
            }
    except Exception as exc:
        return {"ok": False, "error": f"Drive-Fehler: {exc}"}


def drive_read_file_sync(db: Session, file_id_or_name: str) -> dict[str, Any]:
    token = _get_sync_access_token(db)
    if not token:
        return {"ok": False, "error": "Google Drive ist aktuell nicht verbunden."}
    headers = {"Authorization": f"Bearer {token}"}
    target = file_id_or_name.strip()
    if not target:
        return {"ok": False, "error": "Dateiname oder Datei-ID fehlt."}

    try:
        with httpx.Client(timeout=30.0) as client:
            file_meta: dict[str, Any] | None = None
            if len(target) >= 18 and " " not in target and "." not in target:
                r = client.get(
                    f"{DRIVE_API_BASE}/files/{target}",
                    params={"fields": "id,name,mimeType"},
                    headers=headers,
                )
                if r.status_code == 200:
                    file_meta = r.json()

            if file_meta is None:
                safe_name = target.replace("'", "\\'")
                sr = client.get(
                    f"{DRIVE_API_BASE}/files",
                    params={
                        "q": f"name contains '{safe_name}' and trashed = false",
                        "fields": "files(id,name,mimeType)",
                        "pageSize": 5,
                    },
                    headers=headers,
                )
                if sr.status_code == 200 and sr.json().get("files"):
                    file_meta = sr.json()["files"][0]

            if file_meta is None:
                return {"ok": False, "error": f"Datei ‚{target}‘ wurde in Google Drive nicht gefunden."}

            fid = str(file_meta["id"])
            fname = str(file_meta.get("name") or target)
            mime = str(file_meta.get("mimeType") or "")

            if mime == "application/vnd.google-apps.document":
                dl = client.get(
                    f"{DRIVE_API_BASE}/files/{fid}/export",
                    params={"mimeType": "text/plain"},
                    headers=headers,
                )
                text_out = dl.text[:30_000] if dl.status_code == 200 else ""
            else:
                dl = client.get(
                    f"{DRIVE_API_BASE}/files/{fid}",
                    params={"alt": "media"},
                    headers=headers,
                )
                if dl.status_code != 200:
                    return {"ok": False, "error": f"Datei ‚{fname}‘ konnte nicht gelesen werden."}
                if mime == "application/pdf" or fname.lower().endswith(".pdf"):
                    tmp_pdf = SYNC_EXPORT_DIR / f"_tmp_read_{fid[:8]}.pdf"
                    tmp_pdf.write_bytes(dl.content)
                    text_out, _ = _extract_pdf_text_and_pages(tmp_pdf)
                    tmp_pdf.unlink(missing_ok=True)
                    text_out = text_out[:30_000]
                else:
                    text_out = dl.content.decode("utf-8", errors="replace")[:30_000]

            return {"ok": True, "id": fid, "name": fname, "content": text_out}
    except Exception as exc:
        return {"ok": False, "error": f"Fehler beim Lesen aus Google Drive: {exc}"}


def drive_create_file_sync(
    db: Session,
    filename: str,
    content: str,
    folder_name: str = "PersonalOS_Sync",
) -> dict[str, Any]:
    token = _get_sync_access_token(db)
    if not token:
        return {"ok": False, "error": "Google Drive ist aktuell nicht verbunden."}
    headers = {"Authorization": f"Bearer {token}"}
    clean_name = filename.strip() or "Atlas_Notiz.md"
    target_folder = (folder_name or "").strip() or "PersonalOS_Sync"

    try:
        with httpx.Client(timeout=30.0) as client:
            # Unterstützt auch Pfade wie "Uni/Thermodynamik"
            parent_id: str | None = None
            for segment in [s.strip() for s in target_folder.split("/") if s.strip()]:
                parent_id, _ = _find_or_create_folder_sync(
                    client, headers, segment, parent_id=parent_id
                )

            guessed_mime, _ = mimetypes.guess_type(clean_name)
            mime_type = guessed_mime or "text/markdown"
            boundary = "===PersonalOSAgentDriveBoundary==="
            meta_dict: dict[str, Any] = {"name": clean_name}
            if parent_id:
                meta_dict["parents"] = [parent_id]

            body = (
                f"--{boundary}\r\n"
                "Content-Type: application/json; charset=UTF-8\r\n\r\n"
                f"{json.dumps(meta_dict, ensure_ascii=False)}\r\n"
                f"--{boundary}\r\n"
                f"Content-Type: {mime_type}; charset=UTF-8\r\n\r\n"
                f"{content}\r\n"
                f"--{boundary}--\r\n"
            ).encode("utf-8")

            resp = client.post(
                f"{DRIVE_UPLOAD_BASE}/files",
                params={"uploadType": "multipart", "fields": "id,name,webViewLink"},
                headers={**headers, "Content-Type": f"multipart/related; boundary={boundary}"},
                content=body,
            )
            if resp.status_code not in (200, 201):
                return {"ok": False, "error": f"Erstellen in Drive fehlgeschlagen ({resp.status_code})."}
            created = resp.json()
            return {
                "ok": True,
                "id": created.get("id"),
                "name": created.get("name"),
                "folder": target_folder,
                "webViewLink": created.get("webViewLink", ""),
            }
    except Exception as exc:
        return {"ok": False, "error": f"Drive-Upload-Fehler: {exc}"}


async def auto_drive_sync_scheduler(stop_event: asyncio.Event) -> None:
    """
    Hintergrund-Worker für Echtzeit-/Auto-Synchronisation mit Google Drive:
    Reagiert gebündelt (Debounce 4s) auf lokale Änderungen sowie periodisch alle 5 Minuten.
    """
    global _auto_sync_wake_event
    wake_event = asyncio.Event()
    _auto_sync_wake_event = wake_event
    register_auto_sync_hook(trigger_background_drive_sync)

    while not stop_event.is_set():
        try:
            done, _ = await asyncio.wait(
                [
                    asyncio.create_task(stop_event.wait()),
                    asyncio.create_task(wake_event.wait()),
                ],
                timeout=300.0,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if stop_event.is_set():
                break

            if wake_event.is_set():
                # Kurz warten, um mehrere schnelle Änderungen in einem einzigen Sync zu bündeln
                await asyncio.sleep(4.0)
                wake_event.clear()

            with SessionLocal() as db:
                raw = get_raw_settings_map(db)
                if raw.get("sync_mode", "auto") == "auto" and is_gdrive_token_active(raw):
                    await sync_with_google_drive(db)
        except Exception as exc:
            logger.warning("Auto-Drive-Sync Hintergrundlauf: %s", exc)
            await asyncio.sleep(10.0)
