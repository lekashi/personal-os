from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import SessionLocal, init_db
from .routers import (
    backup,
    briefing,
    calendar,
    chat,
    drive,
    email,
    memory,
    settings,
    study,
    system,
    voice,
)
from .services.backup_service import nightly_backup_scheduler
from .services.drive_service import auto_drive_sync_scheduler
from .services.email_service import gmail_imap_polling_scheduler
from .services.settings_service import ensure_default_settings


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    # 1. SQLite-Datenbank & nicht-destruktive Phase-2-Migrationen ausführen (/app/data/personal_os.db)
    init_db()
    with SessionLocal() as db:
        ensure_default_settings(db)

    # 2. Hintergrund-Tasks für Nacht-Backup & Echtzeit/Auto Google-Drive-Sync starten
    stop_event = asyncio.Event()
    backup_task = asyncio.create_task(nightly_backup_scheduler(stop_event))
    drive_sync_task = asyncio.create_task(auto_drive_sync_scheduler(stop_event))
    email_poll_task = asyncio.create_task(gmail_imap_polling_scheduler(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        for task in (backup_task, drive_sync_task, email_poll_task):
            try:
                await asyncio.wait_for(task, timeout=5.0)
            except Exception:
                task.cancel()


app = FastAPI(
    title="Personal OS API (Atlas)",
    description="Modulares FastAPI-Backend für Personal OS — Phase 1 & Phase 2",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system.router)
app.include_router(settings.router)
app.include_router(drive.router)
app.include_router(email.router)
app.include_router(chat.router)
app.include_router(calendar.router)
app.include_router(backup.router)
app.include_router(study.router)
app.include_router(briefing.router)
app.include_router(memory.router)
app.include_router(voice.router)
