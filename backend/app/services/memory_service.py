from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, timezone
from typing import Any

from google import genai
from google.genai import types
from sqlalchemy.orm import Session

from ..config import DEFAULT_GEMINI_MODEL
from ..database import SessionLocal
from ..models import Memory
from .settings_service import resolve_gemini_api_key, touch_auto_sync

logger = logging.getLogger("personal_os.memory")

VALID_MEMORY_CATEGORIES: tuple[str, ...] = (
    "person",
    "studium",
    "praeferenz",
    "projekt",
    "allgemein",
)

CATEGORY_DISPLAY_NAMES: dict[str, str] = {
    "person": "Person",
    "studium": "Studium",
    "praeferenz": "Präferenzen",
    "projekt": "Projekte",
    "allgemein": "Allgemein",
}

EXPLICIT_MEMORY_TRIGGERS = (
    "merk dir",
    "merke dir",
    "vergiss nicht",
    "speichere",
    "ich heiße",
    "ich bin",
    "ich studiere",
    "ich wohne",
    "ich arbeite",
    "mein name",
    "meine klausur",
    "mein projekt",
    "ich mag",
    "ich bevorzuge",
)


def normalize_memory_category(cat: str | None) -> str:
    cleaned = (cat or "").strip().lower()
    mapping = {
        "person": "person",
        "persoenlich": "person",
        "persönlich": "person",
        "studium": "studium",
        "uni": "studium",
        "study": "studium",
        "praeferenz": "praeferenz",
        "präferenz": "praeferenz",
        "preference": "praeferenz",
        "vorliebe": "praeferenz",
        "projekt": "projekt",
        "project": "projekt",
        "allgemein": "allgemein",
        "knowledge": "allgemein",
    }
    normalized = mapping.get(cleaned, cleaned)
    return normalized if normalized in VALID_MEMORY_CATEGORIES else "allgemein"


def get_memory_context(db: Session, max_items: int = 80) -> str:
    """
    Formatiert alle gespeicherten Langzeit-Erinnerungen kompakt als System-Prompt-Block
    für Text-Chat, Sprachchat und KI-Tages-Briefing.
    """
    rows = (
        db.query(Memory)
        .order_by(Memory.updated_at.desc())
        .limit(max_items)
        .all()
    )
    if not rows:
        return ""

    grouped: dict[str, list[str]] = {}
    for row in rows:
        cat = normalize_memory_category(row.category)
        grouped.setdefault(cat, []).append(row.content.strip())

    lines: list[str] = [
        "=== LANGZEITGEDÄCHTNIS ÜBER DEN NUTZER (ATLAS MEMORY) ===",
        "Nutze diese bekannten Fakten über den Nutzer natürlich und proaktiv, ohne jedes Mal explizit darauf hinzuweisen:",
    ]
    for cat_key in VALID_MEMORY_CATEGORIES:
        entries = grouped.get(cat_key)
        if not entries:
            continue
        label = CATEGORY_DISPLAY_NAMES.get(cat_key, cat_key.capitalize())
        lines.append(f"[{label}]")
        for fact in entries:
            lines.append(f"- {fact}")

    return "\n".join(lines)


def _parse_json_payload(raw_text: str) -> Any:
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence:
        cleaned = fence.group(1).strip()
    return json.loads(cleaned)


def _apply_memory_actions(
    db: Session,
    actions: list[dict[str, Any]],
    source: str,
) -> tuple[int, int, int, list[Memory]]:
    existing_rows = db.query(Memory).all()
    by_id = {m.id: m for m in existing_rows}
    existing_lower = {m.content.strip().lower() for m in existing_rows}

    added = 0
    updated = 0
    skipped = 0
    touched: list[Memory] = []

    for act in actions:
        if not isinstance(act, dict):
            continue
        kind = str(act.get("action") or "add").strip().lower()
        content = str(act.get("content") or "").strip()
        category = normalize_memory_category(str(act.get("category") or "allgemein"))
        if not content or len(content) < 4:
            continue

        if kind == "update":
            target_id = str(act.get("id") or "").strip()
            target = by_id.get(target_id)
            if target is not None:
                if target.content.strip().lower() == content.lower():
                    skipped += 1
                    continue
                target.content = content
                target.category = category
                target.source = source
                target.updated_at = datetime.now(timezone.utc)
                updated += 1
                touched.append(target)
                existing_lower.add(content.lower())
                continue

        # Standard: Neu anlegen (Duplikat-Schutz)
        if content.lower() in existing_lower:
            skipped += 1
            continue

        mem = Memory(
            category=category,
            content=content,
            source=source,
        )
        db.add(mem)
        existing_lower.add(content.lower())
        added += 1
        touched.append(mem)

    if added > 0 or updated > 0:
        db.commit()
        for m in touched:
            db.refresh(m)
        touch_auto_sync(db)

    return added, updated, skipped, touched


def _extract_memories_sync(user_message: str, assistant_reply: str, source: str) -> None:
    """Leichtgewichtiger Hintergrund-Call an Gemini zur automatischen Fakten-Extraktion."""
    clean_user = (user_message or "").strip()
    if not clean_user:
        return

    lower_user = clean_user.lower()
    has_trigger = any(t in lower_user for t in EXPLICIT_MEMORY_TRIGGERS)
    if not has_trigger and len(clean_user) < 16:
        return

    with SessionLocal() as db:
        api_key, _ = resolve_gemini_api_key(db)
        if not api_key:
            return

        existing = (
            db.query(Memory)
            .order_by(Memory.updated_at.desc())
            .limit(80)
            .all()
        )
        existing_block = "\n".join(
            f"- ID={m.id} | [{m.category}] {m.content}" for m in existing
        ) or "(noch keine Einträge)"

        prompt = (
            "Analysiere den folgenden Gesprächsausschnitt zwischen Nutzer und Assistent.\n"
            "Extrahiere NUR dauerhaft relevante, persönliche Fakten über den Nutzer (Name, Studium, Fächer, "
            "Präferenzen, Projekte, Geräte, Ziele, Gewohnheiten) oder explizite ‚Merk dir …‘-Anweisungen.\n"
            "Ignoriere allgemeine Wissensfragen, Smalltalk, temporäre Einmal-Aufgaben oder Fragen ohne persönliche Fakten.\n\n"
            f"BESTEHENDE ERINNERUNGEN (für Duplikat-Prüfung & Aktualisierung):\n{existing_block}\n\n"
            f"NACHRICHT DES NUTZERS:\n{clean_user[:2500]}\n\n"
            f"ANTWORT DES ASSISTENTEN:\n{(assistant_reply or '')[:1500]}\n\n"
            "Erlaubte Kategorien: person, studium, praeferenz, projekt, allgemein.\n"
            "Antworte AUSSCHLIESSLICH mit validem JSON im Format:\n"
            '{"actions": [{"action": "add", "category": "studium", "content": "Prägnanter Fakt auf Deutsch"}]}\n'
            'Falls ein bestehender Fakt veraltet ist und aktualisiert werden muss, nutze:\n'
            '{"action": "update", "id": "<bestehende_ID>", "category": "...", "content": "Aktualisierter Fakt"}\n'
            'Wenn keine neuen dauerhaften Fakten enthalten sind, antworte exakt mit: {"actions": []}'
        )

        try:
            client = genai.Client(api_key=api_key)
            resp = client.models.generate_content(
                model=DEFAULT_GEMINI_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    temperature=0.1,
                    response_mime_type="application/json",
                ),
            )
            raw_text = (resp.text or '{"actions": []}').strip()

            # Token-Verbrauch sauber im API-Monitor protokollieren
            from .gemini_service import _extract_usage_tokens, log_api_usage

            in_tok, out_tok = _extract_usage_tokens(
                getattr(resp, "usage_metadata", None), len(prompt), raw_text
            )
            log_api_usage(db, DEFAULT_GEMINI_MODEL, "cloud", in_tok, out_tok)

            parsed = _parse_json_payload(raw_text)
            actions = parsed.get("actions", []) if isinstance(parsed, dict) else []
            if isinstance(actions, list) and actions:
                added, updated, _, _ = _apply_memory_actions(db, actions, source=source)
                if added or updated:
                    logger.info(
                        "Auto-Memory (%s): %d neu, %d aktualisiert",
                        source,
                        added,
                        updated,
                    )
        except Exception as exc:
            logger.debug("Auto-Memory Hintergrund-Extraktion übersprungen: %s", exc)


def schedule_memory_extraction(
    user_message: str,
    assistant_reply: str,
    source: str = "auto_chat",
) -> None:
    """Startet die Memory-Extraktion nicht-blockierend in einem Hintergrund-Thread."""
    thread = threading.Thread(
        target=_extract_memories_sync,
        args=(user_message, assistant_reply, source),
        daemon=True,
    )
    thread.start()


def import_memories_from_raw_text(
    db: Session,
    raw_text: str,
) -> dict[str, Any]:
    """
    Extrahiert einzelne Fakten aus beliebigem Rohtext, Markdown oder JSON (z. B. aus der Gemini-App),
    filtert Duplikate gegen bestehende SQLite-Einträge und speichert sie mit source='gemini_import'.
    """
    from .gemini_service import (
        GeminiServiceError,
        _extract_usage_tokens,
        _translate_sdk_error,
        get_client_and_system_prompt,
        log_api_usage,
    )

    cleaned_input = (raw_text or "").strip()
    if len(cleaned_input) < 3:
        raise GeminiServiceError("Bitte füge zuerst Text zum Importieren ein.", status_code=422)

    client, _ = get_client_and_system_prompt(db, include_memory=False)

    existing = db.query(Memory).order_by(Memory.updated_at.desc()).limit(150).all()
    existing_block = "\n".join(
        f"- ID={m.id} | [{m.category}] {m.content}" for m in existing
    ) or "(keine)"

    prompt = (
        "Du bist ein präziser Daten-Extraktor für das Langzeitgedächtnis von ‚Personal OS‘.\n"
        "Der Nutzer importiert Erinnerungen/Notizen (Rohtext, Markdown oder JSON, z. B. aus der Gemini-App).\n"
        "Zerlege den Text in einzelne, atomare, sauber formulierte Fakten auf Deutsch und ordne jeden Fakt einer Kategorie zu:\n"
        "- person (Name, Wohnort, Alltag, Familie, Gesundheit, Persönliches)\n"
        "- studium (Hochschule, Studiengang, Fächer, Klausuren, Lernstil)\n"
        "- praeferenz (Vorlieben, Stil, Kommunikationswünsche, Tools, Geräte)\n"
        "- projekt (Coding, Server, Personal OS, LectureFlow, berufliche/private Projekte)\n"
        "- allgemein (sonstige dauerhafte Fakten)\n\n"
        f"BEREITS GESPEICHERTE FAKTEN (Duplikate weglassen, veraltete ggf. per 'update' aktualisieren):\n{existing_block}\n\n"
        f"ZU IMPORTIERENDER TEXT:\n{cleaned_input[:35_000]}\n\n"
        "Antworte AUSSCHLIESSLICH mit validem JSON:\n"
        '{"actions": [{"action": "add", "category": "person", "content": "..."}, '
        '{"action": "update", "id": "<bestehende_ID>", "category": "studium", "content": "..."}]}'
    )

    try:
        resp = client.models.generate_content(
            model=DEFAULT_GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.15,
                response_mime_type="application/json",
            ),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc

    reply_raw = (resp.text or '{"actions": []}').strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), reply_raw
    )
    log_api_usage(db, DEFAULT_GEMINI_MODEL, "cloud", in_tok, out_tok)

    try:
        parsed = _parse_json_payload(reply_raw)
        actions = parsed.get("actions", []) if isinstance(parsed, dict) else parsed
        if not isinstance(actions, list):
            actions = []
    except Exception as exc:
        raise GeminiServiceError(
            f"Import-Antwort konnte nicht verarbeitet werden: {exc}", status_code=502
        ) from exc

    added, updated, skipped, touched = _apply_memory_actions(
        db, actions, source="gemini_import"
    )
    return {
        "added": added,
        "updated": updated,
        "skipped_duplicates": skipped,
        "items": touched,
    }
