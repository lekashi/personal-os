from __future__ import annotations

from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..config import BACKUP_DIR
from ..database import get_db
from ..schemas import BackupFileOut, BackupStatusOut
from ..services.backup_service import create_database_backup, get_backup_status

router = APIRouter(prefix="/api/backup", tags=["Backup"])


@router.get("/status", response_model=BackupStatusOut)
def read_backup_status(db: Session = Depends(get_db)) -> BackupStatusOut:
    return get_backup_status(db)


@router.post("/create", response_model=BackupFileOut)
def trigger_manual_backup(db: Session = Depends(get_db)) -> BackupFileOut:
    return create_database_backup(db, kind="manual")


@router.get("/download")
def download_database_backup(
    filename: str | None = Query(default=None, description="Optionaler Dateiname eines bestehenden Backups"),
    db: Session = Depends(get_db),
) -> FileResponse:
    if filename:
        # Schutz vor Path Traversal
        safe_name = Path(filename).name
        target_path = (BACKUP_DIR / safe_name).resolve()
        if target_path.parent != BACKUP_DIR.resolve() or not target_path.exists():
            raise HTTPException(status_code=404, detail="Backup-Datei nicht gefunden.")
        return FileResponse(
            path=str(target_path),
            media_type="application/x-sqlite3",
            filename=safe_name,
        )

    # Frisches konsistentes Online-Backup erzeugen und direkt als Download ausliefern
    backup_info = create_database_backup(db, kind="download")
    file_path = BACKUP_DIR / backup_info.filename
    return FileResponse(
        path=str(file_path),
        media_type="application/x-sqlite3",
        filename=backup_info.filename,
    )
