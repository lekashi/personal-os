from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from google.genai import types
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import normalize_gemini_model
from ..database import get_db
from ..models import Memory, MemoryItem, StudyCourse, StudyExam
from ..schemas import (
    MemoryCreateRequest,
    MemoryImportRequest,
    MemoryImportResponse,
    MemoryItemCreateRequest,
    MemoryItemOut,
    MemoryItemUpdateRequest,
    MemoryOut,
    MemoryUpdateRequest,
)
from ..services.gemini_service import (
    GeminiServiceError,
    _extract_usage_tokens,
    _translate_sdk_error,
    get_client_and_system_prompt,
    log_api_usage,
)
from ..services.memory_service import (
    import_memories_from_raw_text,
    normalize_memory_category,
    search_memories_fts,
)
from ..services.settings_service import get_raw_settings_map, touch_auto_sync

router = APIRouter(prefix="/api/memory", tags=["Gedächtnis & Knowledge Graph"])


class MemorySearchQuery(BaseModel):
    query: str = Field(..., min_length=2)


# ==============================================================================
# PHASE 3: AUTOMATISCHES LANGZEITGEDÄCHTNIS (memories Tabelle) + GEMINI-IMPORT
# ==============================================================================
@router.get("/memories", response_model=list[MemoryOut])
def list_memories(
    category: str | None = Query(default=None),
    source: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[MemoryOut]:
    query = db.query(Memory)
    if category and category != "all":
        query = query.filter(Memory.category == normalize_memory_category(category))
    if source:
        query = query.filter(Memory.source == source)
    if q and q.strip():
        needle = f"%{q.strip()}%"
        query = query.filter(Memory.content.ilike(needle))
    rows = query.order_by(Memory.updated_at.desc()).all()
    return [MemoryOut.model_validate(r) for r in rows]


@router.post("/memories", response_model=MemoryOut)
def create_memory(
    payload: MemoryCreateRequest,
    db: Session = Depends(get_db),
) -> MemoryOut:
    mem = Memory(
        category=normalize_memory_category(payload.category),
        content=payload.content.strip(),
        source=payload.source,
    )
    db.add(mem)
    db.commit()
    db.refresh(mem)
    touch_auto_sync(db)
    return MemoryOut.model_validate(mem)


@router.patch("/memories/{memory_id}", response_model=MemoryOut)
def update_memory(
    memory_id: str,
    payload: MemoryUpdateRequest,
    db: Session = Depends(get_db),
) -> MemoryOut:
    mem = db.query(Memory).filter(Memory.id == memory_id).first()
    if mem is None:
        raise HTTPException(status_code=404, detail="Erinnerung nicht gefunden.")
    if payload.category is not None:
        mem.category = normalize_memory_category(payload.category)
    if payload.content is not None and payload.content.strip():
        mem.content = payload.content.strip()
    mem.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(mem)
    touch_auto_sync(db)
    return MemoryOut.model_validate(mem)


@router.delete("/memories/{memory_id}")
def delete_memory(memory_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    mem = db.query(Memory).filter(Memory.id == memory_id).first()
    if mem is None:
        raise HTTPException(status_code=404, detail="Erinnerung nicht gefunden.")
    db.delete(mem)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}


@router.post("/import", response_model=MemoryImportResponse)
def post_import_gemini_memories(
    payload: MemoryImportRequest,
    db: Session = Depends(get_db),
) -> MemoryImportResponse:
    """Extrahiert Fakten aus Rohtext, Markdown oder JSON (z. B. aus der Gemini-App)."""
    try:
        result = import_memories_from_raw_text(db, payload.raw_text)
        return MemoryImportResponse(
            added=int(result["added"]),
            updated=int(result["updated"]),
            skipped_duplicates=int(result["skipped_duplicates"]),
            items=[MemoryOut.model_validate(m) for m in result["items"]],
        )
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


# ==============================================================================
# LEGACY ITEMS (Kompatibilität) + KNOWLEDGE GRAPH + SEMANTISCHE SUCHE
# ==============================================================================
@router.get("/items", response_model=list[MemoryItemOut])
def list_memory_items(
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[MemoryItemOut]:
    query = db.query(MemoryItem)
    if category:
        query = query.filter(MemoryItem.category == category)
    if q and q.strip():
        needle = f"%{q.strip()}%"
        query = query.filter(
            (MemoryItem.title.ilike(needle))
            | (MemoryItem.content.ilike(needle))
            | (MemoryItem.tags.ilike(needle))
        )
    rows = query.order_by(MemoryItem.pinned.desc(), MemoryItem.updated_at.desc()).all()
    return [MemoryItemOut.model_validate(r) for r in rows]


@router.post("/items", response_model=MemoryItemOut)
def create_memory_item(
    payload: MemoryItemCreateRequest,
    db: Session = Depends(get_db),
) -> MemoryItemOut:
    item = MemoryItem(
        title=payload.title.strip(),
        content=payload.content.strip(),
        category=payload.category,
        tags=payload.tags.strip(),
        pinned=payload.pinned,
        source="manual",
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    touch_auto_sync(db)
    return MemoryItemOut.model_validate(item)


@router.patch("/items/{item_id}", response_model=MemoryItemOut)
def update_memory_item(
    item_id: str,
    payload: MemoryItemUpdateRequest,
    db: Session = Depends(get_db),
) -> MemoryItemOut:
    item = db.query(MemoryItem).filter(MemoryItem.id == item_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Eintrag nicht gefunden.")
    if payload.title is not None:
        item.title = payload.title.strip() or item.title
    if payload.content is not None:
        item.content = payload.content.strip() or item.content
    if payload.category is not None:
        item.category = payload.category
    if payload.tags is not None:
        item.tags = payload.tags.strip()
    if payload.pinned is not None:
        item.pinned = payload.pinned
    item.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(item)
    touch_auto_sync(db)
    return MemoryItemOut.model_validate(item)


@router.delete("/items/{item_id}")
def delete_memory_item(item_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    item = db.query(MemoryItem).filter(MemoryItem.id == item_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Eintrag nicht gefunden.")
    db.delete(item)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}


@router.get("/graph")
def get_knowledge_graph(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Erzeugt Knoten & Kanten für den interaktiven Knowledge Graph aus memories, Kursen & Klausuren."""
    raw = get_raw_settings_map(db)
    ai_name = raw.get("ai_name") or "Atlas"

    nodes: list[dict[str, Any]] = [
        {"id": "core_atlas", "label": ai_name, "kind": "core", "detail": "Zentrales Personal OS"}
    ]
    edges: list[dict[str, str]] = []

    courses = db.query(StudyCourse).all()
    for c in courses:
        nid = f"course_{c.id}"
        nodes.append(
            {
                "id": nid,
                "label": c.name,
                "kind": "course",
                "detail": f"Skript S. {c.status_quo_page}/{c.script_page_count}",
            }
        )
        edges.append({"source": "core_atlas", "target": nid, "label": "Studium"})

    exams = db.query(StudyExam).all()
    for ex in exams:
        nid = f"exam_{ex.id}"
        nodes.append(
            {
                "id": nid,
                "label": f"Klausur: {ex.subject}",
                "kind": "exam",
                "detail": ex.exam_date,
            }
        )
        if ex.course_id:
            edges.append({"source": f"course_{ex.course_id}", "target": nid, "label": "Prüfung"})
        else:
            edges.append({"source": "core_atlas", "target": nid, "label": "Prüfung"})

    memories = db.query(Memory).order_by(Memory.updated_at.desc()).limit(35).all()
    for m in memories:
        nid = f"mem_{m.id}"
        short_label = m.content[:32] + ("…" if len(m.content) > 32 else "")
        nodes.append(
            {
                "id": nid,
                "label": short_label,
                "kind": m.category,
                "detail": f"[{m.category} · {m.source}] {m.content}",
            }
        )
        linked = False
        for c in courses:
            if c.name.lower() in m.content.lower():
                edges.append({"source": f"course_{c.id}", "target": nid, "label": "Wissen"})
                linked = True
        if not linked:
            edges.append({"source": "core_atlas", "target": nid, "label": m.category})

    return {"nodes": nodes, "edges": edges}


@router.post("/ask")
def ask_second_brain(
    payload: MemorySearchQuery,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Semantische KI-Suche über das gesamte Langzeitgedächtnis & Skript-Archiv."""
    client, _ = get_client_and_system_prompt(db, include_memory=False)
    raw = get_raw_settings_map(db)
    model = normalize_gemini_model(raw.get("default_gemini_model"))

    # Skalierbar via SQLite FTS5 (Top-25 relevanteste Treffer + aktuelle Ergänzung)
    fts_matches = search_memories_fts(db, payload.query, limit=25)
    seen_ids = {m.id for m in fts_matches}
    recent_fill = (
        db.query(Memory)
        .filter(~Memory.id.in_(seen_ids)) if seen_ids else db.query(Memory)
    )
    extra = recent_fill.order_by(Memory.updated_at.desc()).limit(max(0, 25 - len(fts_matches))).all()
    memories = [*fts_matches, *extra]
    courses = db.query(StudyCourse).all()

    kb_blocks: list[str] = [
        f"[Erinnerung · {m.category} · {m.source}] {m.content}" for m in memories
    ]
    for c in courses:
        if c.master_summary:
            kb_blocks.append(f"[Kurs-Zusammenfassung · {c.name}]\n{c.master_summary[:8000]}")

    prompt = (
        "Durchsuche und verknüpfe das Langzeitgedächtnis und die Studien-Wissensbasis des Nutzers, "
        "um seine Frage präzise auf Deutsch zu beantworten.\n\n"
        f"WISSENSBASIS:\n" + ("\n".join(kb_blocks) or "(Noch keine Einträge gespeichert)") + "\n\n"
        f"FRAGE DES NUTZERS: {payload.query}\n"
    )
    try:
        resp = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(temperature=0.3),
        )
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail={"message": exc.message, "code": exc.code}
        ) from exc
    except Exception as exc:
        err = _translate_sdk_error(exc)
        raise HTTPException(
            status_code=err.status_code, detail={"message": err.message, "code": err.code}
        ) from exc

    answer = (resp.text or "").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), answer
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)
    return {"answer": answer, "sources_checked": len(kb_blocks)}
