from __future__ import annotations

import logging
from datetime import datetime, timezone
from sqlalchemy import Engine, text

logger = logging.getLogger("personal_os.migrations")

# Nicht-destruktive Spalten-Migrationen für bestehende Tabellen, falls ältere DBs erweitert werden
COLUMN_MIGRATIONS: list[tuple[str, str, str]] = [
    ("study_courses", "script_extracted_text", "TEXT NOT NULL DEFAULT ''"),
    ("study_courses", "drive_file_id", " VARCHAR(128)"),
    ("lecture_sessions", "session_pdf_filename", "VARCHAR(255)"),
    ("lecture_sessions", "session_pdf_path", "TEXT"),
    ("lecture_sessions", "notes", "TEXT NOT NULL DEFAULT ''"),
    ("exam_submissions", "drive_file_id", "VARCHAR(128)"),
]


def run_schema_migrations(engine: Engine) -> None:
    """
    Führt idempotente Schema-Erweiterungen auf /app/data/personal_os.db aus,
    ohne bestehende Phase-1-Tabellen, Chats, Termine oder gespeicherte API-Keys zu überschreiben.
    """
    with engine.begin() as conn:
        for table_name, col_name, col_def in COLUMN_MIGRATIONS:
            table_exists = conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name=:t"),
                {"t": table_name},
            ).fetchone()
            if not table_exists:
                continue

            cols = {
                row[1]
                for row in conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            }
            if col_name not in cols:
                logger.info("Migration: Füge Spalte %s.%s hinzu", table_name, col_name)
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))

        # Migrations-Version protokollieren
        mig_table = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
        ).fetchone()
        if mig_table:
            conn.execute(
                text(
                    "INSERT OR IGNORE INTO schema_migrations (version, description, applied_at) "
                    "VALUES (:v, :d, :ts)"
                ),
                {
                    "v": "2026_12_phase2_atlas_v1",
                    "d": "Phase 2 Tabellen für Drive-Sync, Studium, Formeln, Quiz, Briefing & Gedächtnis",
                    "ts": datetime.now(timezone.utc).isoformat(),
                },
            )
