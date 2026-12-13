from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, timezone
from typing import Any

from google import genai
from google.genai import types
from sqlalchemy import text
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


_FTS_STOPWORDS: frozenset[str] = frozenset(
    {
        "aber", "alle", "als", "also", "auch", "auf", "aus", "bei", "bin", "bis", "bist",
        "bitte", "dabei", "dadurch", "dafür", "damit", "dann", "das", "dass", "dein", "deine",
        "dem", "den", "denn", "der", "des", "dich", "die", "dies", "diese", "dieser", "dir",
        "doch", "dort", "durch", "ein", "eine", "einem", "einen", "einer", "eines", "für",
        "gib", "gibt", "hab", "habe", "haben", "hat", "hatte", "heute", "hier", "ich", "ihm",
        "ihn", "ihr", "ihre", "ist", "jetzt", "kann", "kannst", "kein", "keine", "mal",
        "mein", "meine", "meinem", "meinen", "mich", "mir", "mit", "morgen", "muss", "nach",
        "nicht", "noch", "nun", "nur", "oder", "ohne", "sag", "schon", "sehr", "sein",
        "seine", "sich", "sie", "sind", "soll", "über", "und", "uns", "unser", "unter",
        "vom", "von", "vor", "wann", "war", "was", "weil", "welche", "wenn", "wer", "werde",
        "wie", "wieder", "will", "wir", "wird", "wirst", "wo", "würde", "zum", "zur", "zwar",
        "the", "and", "for", "with", "that", "this", "from", "have", "what", "when", "where",
    }
)


def _build_fts5_match_query(raw_query: str | None) -> str:
    """Baut eine sichere FTS5-OR-Präfix-Suchanfrage aus Nutzertext (ohne FTS5-Syntaxfehler)."""
    if not raw_query:
        return ""
    tokens = re.findall(r"[0-9A-Za-zÄÖÜäöüß]{3,}", raw_query.lower())
    filtered: list[str] = []
    seen: set[str] = set()
    for tok in tokens:
        if tok in _FTS_STOPWORDS or tok in seen:
            continue
        seen.add(tok)
        filtered.append(tok)
        if len(filtered) >= 8:
            break
    if not filtered:
        return ""
    return " OR ".join(f'"{tok}"*' for tok in filtered)


def search_memories_fts(db: Session, query: str | None, limit: int = 15) -> list[Memory]:
    """Durchsucht memories schnell und skalierbar über SQLite FTS5 (BM25-Ranking)."""
    match_expr = _build_fts5_match_query(query)
    if not match_expr:
        return []

    try:
        rows = db.execute(
            text(
                "SELECT memory_id FROM memories_fts "
                "WHERE memories_fts MATCH :q "
                "ORDER BY bm25(memories_fts) "
                "LIMIT :lim"
            ),
            {"q": match_expr, "lim": max(1, limit)},
        ).fetchall()
        ids = [str(r[0]) for r in rows if r and r[0]]
        if not ids:
            return []
        mem_rows = db.query(Memory).filter(Memory.id.in_(ids)).all()
        by_id = {m.id: m for m in mem_rows}
        return [by_id[mid] for mid in ids if mid in by_id]
    except Exception as exc:
        logger.debug("FTS5-Suche Fallback auf LIKE: %s", exc)
        first_terms = re.findall(r"[0-9A-Za-zÄÖÜäöüß]{3,}", (query or "").lower())[:3]
        if not first_terms:
            return []
        q = db.query(Memory)
        for term in first_terms[:1]:
            q = q.filter(Memory.content.ilike(f"%{term}%"))
        return q.order_by(Memory.updated_at.desc()).limit(limit).all()


def get_memory_context(
    db: Session,
    query: str | None = None,
    core_limit: int = 5,
    max_items: int = 15,
    max_chars: int = 2800,
) -> str:
    """
    Skalierbarer, streng begrenzter Memory-Kontext (gegen Token-Explosion):
    1. Festes Kernprofil: bis zu `core_limit` (5) Einträge aus `person`/`praeferenz`.
    2. Relevanz-Abruf: relevanteste Einträge passend zur aktuellen Nutzerfrage per SQLite FTS5.
    3. Auffüllung: bis max. `max_items` (15) gesamt mit den neuesten Einträgen + hartem Zeichenlimit.
    """
    selected_core: list[Memory] = (
        db.query(Memory)
        .filter(Memory.category.in_(("person", "praeferenz")))
        .order_by(Memory.updated_at.desc())
        .limit(core_limit)
        .all()
    )
    selected_ids: set[str] = {m.id for m in selected_core}

    remaining_slots = max(0, max_items - len(selected_core))
    selected_relevant: list[Memory] = []

    if remaining_slots > 0 and query and query.strip():
        fts_hits = search_memories_fts(db, query, limit=max_items)
        for hit in fts_hits:
            if hit.id not in selected_ids:
                selected_relevant.append(hit)
                selected_ids.add(hit.id)
                if len(selected_relevant) >= remaining_slots:
                    break

    # Restplätze bis max_items mit den aktuellsten Einträgen auffüllen
    still_needed = max(0, max_items - len(selected_core) - len(selected_relevant))
    if still_needed > 0:
        recent_q = db.query(Memory)
        if selected_ids:
            recent_q = recent_q.filter(~Memory.id.in_(selected_ids))
        recent_rows = (
            recent_q.order_by(Memory.updated_at.desc())
            .limit(still_needed)
            .all()
        )
        selected_relevant.extend(recent_rows)

    if not selected_core and not selected_relevant:
        return ""

    lines: list[str] = [
        "=== LANGZEITGEDÄCHTNIS ÜBER DEN NUTZER (ATLAS MEMORY — KOMPAKT) ===",
        "Nutze diese bekannten Fakten natürlich und proaktiv, ohne jedes Mal explizit darauf hinzuweisen:",
    ]
    used_chars = sum(len(x) for x in lines)

    def _append_section(title: str, items: list[Memory]) -> None:
        nonlocal used_chars
        if not items or used_chars >= max_chars:
            return
        lines.append(f"[{title}]")
        used_chars += len(title) + 3
        for row in items:
            cat = CATEGORY_DISPLAY_NAMES.get(
                normalize_memory_category(row.category), row.category
            )
            entry_line = f"- ({cat}) {row.content.strip()[:280]}"
            if used_chars + len(entry_line) > max_chars:
                break
            lines.append(entry_line)
            used_chars += len(entry_line) + 1

    _append_section("Kernprofil", selected_core)
    _append_section(
        "Relevante & aktuelle Erinnerungen" if query else "Aktuelle Erinnerungen",
        selected_relevant,
    )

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
