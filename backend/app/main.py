from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import SessionLocal, init_db
from .routers import backup, calendar, chat, settings, system
from .services.backup_service import nightly_backup_scheduler
from .services.settings_service import ensure_default_settings


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    # 1. SQLite-Datenbank & Tabellen initialisieren (./data/personal_os.db)
    init_db()
    with SessionLocal() as db:
        ensure_default_settings(db)

    # 2. Hintergrund-Task für geplantes automatisches Nacht-Backup starten
    stop_event = asyncio.Event()
    backup_task = asyncio.create_task(nightly_backup_scheduler(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        try:
            await asyncio.wait_for(backup_task, timeout=5.0)
        except Exception:
            backup_task.cancel()


app = FastAPI(
    title="Personal OS API",
    description="Modulares FastAPI-Backend für Personal OS (Phase 1)",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS für lokale Entwicklung (Vite Port 5173) & Tailscale-Zugriffe
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system.router)
app.include_router(settings.router)
app.include_router(chat.router)
app.include_router(calendar.router)
app.include_router(backup.router)
