from __future__ import annotations

import logging
from datetime import datetime, timezone
from sqlalchemy import Engine, text

logger = logging.getLogger("personal_os.migrations")

COLUMN_MIGRATIONS: list[tuple[str, str, str]] = [
    ("calendar_events", "reminder_minutes", "INTEGER"),
    ("calendar_events", "notified", "BOOLEAN NOT NULL DEFAULT 0"),
    ("study_courses", "script_extracted_text", "TEXT NOT NULL DEFAULT ''"),
    ("study_courses", "drive_file_id", "VARCHAR(128)"),
    ("study_courses", "drive_folder_id", "VARCHAR(128)"),
    ("study_courses", "drive_scripts_folder_id", "VARCHAR(128)"),
    ("study_courses", "drive_lectures_folder_id", "VARCHAR(128)"),
    ("study_courses", "drive_solutions_folder_id", "VARCHAR(128)"),
    ("lecture_sessions", "session_pdf_filename", "VARCHAR(255)"),
    ("lecture_sessions", "session_pdf_path", "TEXT"),
    ("lecture_sessions", "notes", "TEXT NOT NULL DEFAULT ''"),
    ("exam_submissions", "drive_file_id", "VARCHAR(128)"),
]


def run_schema_migrations(engine: Engine) -> None:
    """
    Führt idempotente Schema-Erweiterungen auf /app/data/personal_os.db aus,
    ohne bestehende Daten oder gespeicherte API-Keys zu überschreiben.
    """
    now_iso = datetime.now(timezone.utc).isoformat()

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

        # Einmalige Übernahme bestehender memory_items in die neue memories-Tabelle (falls memories noch leer)
        has_memories = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='memories'")
        ).fetchone()
        has_legacy = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='memory_items'")
        ).fetchone()
        if has_memories and has_legacy:
            mem_count = conn.execute(text("SELECT COUNT(*) FROM memories")).scalar() or 0
            if mem_count == 0:
                legacy_rows = conn.execute(
                    text("SELECT id, title, content, category, source, created_at, updated_at FROM memory_items")
                ).fetchall()
                cat_map = {
                    "study": "studium",
                    "preference": "praeferenz",
                    "project": "projekt",
                    "goal": "person",
                    "knowledge": "allgemein",
                }
                for row in legacy_rows:
                    lid, ltitle, lcontent, lcat, lsrc, lcreated, lupdated = row
                    combined = f"{ltitle}: {lcontent}" if ltitle and ltitle not in lcontent else lcontent
                    mapped_cat = cat_map.get(str(lcat or "").lower(), "allgemein")
                    mapped_src = "auto_voice" if lsrc == "voice_agent" else "manual"
                    conn.execute(
                        text(
                            "INSERT OR IGNORE INTO memories (id, category, content, source, created_at, updated_at) "
                            "VALUES (:id, :cat, :content, :src, :c, :u)"
                        ),
                        {
                            "id": lid,
                            "cat": mapped_cat,
                            "content": combined,
                            "src": mapped_src,
                            "c": lcreated or now_iso,
                            "u": lupdated or now_iso,
                        },
                    )

        # SQLite FTS5 Volltext-Index + Sync-Trigger für skalierbare Memory-Suche (get_memory_context)
        if has_memories:
            try:
                conn.execute(
                    text(
                        "CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5("
                        "memory_id UNINDEXED, category, content, "
                        "tokenize='unicode61 remove_diacritics 2')"
                    )
                )
                conn.execute(
                    text(
                        "CREATE TRIGGER IF NOT EXISTS memories_fts_ai AFTER INSERT ON memories BEGIN "
                        "INSERT INTO memories_fts(memory_id, category, content) "
                        "VALUES (new.id, new.category, new.content); END;"
                    )
                )
                conn.execute(
                    text(
                        "CREATE TRIGGER IF NOT EXISTS memories_fts_au AFTER UPDATE ON memories BEGIN "
                        "DELETE FROM memories_fts WHERE memory_id = old.id; "
                        "INSERT INTO memories_fts(memory_id, category, content) "
                        "VALUES (new.id, new.category, new.content); END;"
                    )
                )
                conn.execute(
                    text(
                        "CREATE TRIGGER IF NOT EXISTS memories_fts_ad AFTER DELETE ON memories BEGIN "
                        "DELETE FROM memories_fts WHERE memory_id = old.id; END;"
                    )
                )
                mem_total = conn.execute(text("SELECT COUNT(*) FROM memories")).scalar() or 0
                fts_total = conn.execute(text("SELECT COUNT(*) FROM memories_fts")).scalar() or 0
                if mem_total != fts_total:
                    conn.execute(text("DELETE FROM memories_fts"))
                    conn.execute(
                        text(
                            "INSERT INTO memories_fts(memory_id, category, content) "
                            "SELECT id, category, content FROM memories"
                        )
                    )
            except Exception as exc:
                logger.warning("FTS5-Index für memories übersprungen: %s", exc)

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
                    "ts": now_iso,
                },
            )
            conn.execute(
                text(
                    "INSERT OR IGNORE INTO schema_migrations (version, description, applied_at) "
                    "VALUES (:v, :d, :ts)"
                ),
                {
                    "v": "2026_12_phase3_memory_voice_v1",
                    "d": "Phase 3 memories Tabelle für automatisches Langzeitgedächtnis & Gemini-Import",
                    "ts": now_iso,
                },
            )
            conn.execute(
                text(
                    "INSERT OR IGNORE INTO schema_migrations (version, description, applied_at) "
                    "VALUES (:v, :d, :ts)"
                ),
                {
                    "v": "2026_12_security_fts5_drafts_v1",
                    "d": "SQLite FTS5 Memory-Index, E-Mail-Freigabe-Entwürfe & Secrets-Auslagerung",
                    "ts": now_iso,
                },
            )
