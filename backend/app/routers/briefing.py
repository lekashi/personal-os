from __future__ import annotations

import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from google.genai import types
from sqlalchemy.orm import Session

from ..config import APP_TZ, normalize_gemini_model
from ..database import get_db
from ..models import DailyBriefing
from ..schemas import DailyBriefingOut
from ..services.context_service import (
    collect_personal_os_highlights,
    format_context_prompt_block,
)
from ..services.gemini_service import (
    GeminiServiceError,
    _extract_usage_tokens,
    _translate_sdk_error,
    get_client_and_system_prompt,
    log_api_usage,
)
from ..services.settings_service import get_raw_settings_map

router = APIRouter(prefix="/api/briefing", tags=["KI-Tages-Briefing"])


def _generate_and_store_briefing(db: Session) -> DailyBriefingOut:
    highlights = collect_personal_os_highlights(db)
    today_iso = highlights["date_iso"]
    raw = get_raw_settings_map(db)
    ai_name = raw.get("ai_name") or "Atlas"
    model = normalize_gemini_model(raw.get("default_gemini_model"))

    client, _ = get_client_and_system_prompt(db)
    context_block = format_context_prompt_block(db)

    prompt = (
        f"{context_block}\n\n"
        f"Erstelle jetzt als {ai_name} ein kompaktes, motivierendes und klar strukturiertes **KI-Tages-Briefing** "
        "auf Deutsch (in Markdown) für das Dashboard:\n"
        "1. **Kurze persönliche Begrüßung & Fokus des Tages** (1-2 Sätze passend zur Tageszeit)\n"
        "2. **Heutige Termine & Vorlesungen** (kompakt priorisiert)\n"
        "3. **Offene Routinen & Haushalt**\n"
        "4. **Studium, Klausur-Fokus & heutiges Lernziel** (inkl. Hinweis auf fällige Quiz-Wiederholungen)\n"
        "Bleibe prägnant, konkret auf die echten Daten bezogen und erfinde keine nicht vorhandenen Termine."
    )

    try:
        resp = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(temperature=0.45),
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc

    content_md = (resp.text or "").strip()
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), len(prompt), content_md
    )
    log_api_usage(db, model, "cloud", in_tok, out_tok)

    row = db.query(DailyBriefing).filter(DailyBriefing.briefing_date == today_iso).first()
    now_utc = datetime.now(timezone.utc)
    if row is None:
        row = DailyBriefing(
            briefing_date=today_iso,
            content_md=content_md,
            highlights_json=json.dumps(highlights, ensure_ascii=False),
            model=model,
            updated_at=now_utc,
        )
        db.add(row)
    else:
        row.content_md = content_md
        row.highlights_json = json.dumps(highlights, ensure_ascii=False)
        row.model = model
        row.updated_at = now_utc

    db.commit()
    db.refresh(row)

    return DailyBriefingOut(
        briefing_date=row.briefing_date,
        content_md=row.content_md,
        highlights=highlights,
        model=row.model,
        updated_at=row.updated_at,
    )


@router.get("/today", response_model=DailyBriefingOut)
def get_today_briefing(
    auto_generate: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> DailyBriefingOut:
    today_iso = datetime.now(APP_TZ).date().isoformat()
    highlights = collect_personal_os_highlights(db)

    existing = (
        db.query(DailyBriefing).filter(DailyBriefing.briefing_date == today_iso).first()
    )
    if existing is not None:
        return DailyBriefingOut(
            briefing_date=existing.briefing_date,
            content_md=existing.content_md,
            highlights=highlights,
            model=existing.model,
            updated_at=existing.updated_at,
        )

    if auto_generate:
        try:
            return _generate_and_store_briefing(db)
        except GeminiServiceError:
            pass

    # Fallback-Briefing ohne API-Key, damit das Dashboard jederzeit sofort nutzbar ist
    fallback_md = (
        f"### Tagesübersicht ({highlights['weekday_de']}, {today_iso})\n\n"
        f"- **Termine heute:** {len(highlights['appointments_today'])}\n"
        f"- **Offene Routinen:** {highlights['open_routines_count']}\n"
        f"- **Anstehende Klausuren:** {len(highlights['upcoming_exams'])}\n"
        f"- **Fällige Quiz-Fragen heute:** {highlights['due_quiz_count']}\n\n"
        "_Hinterlege deinen Gemini API Key oder klicke auf „Briefing neu generieren“, um die KI-Analyse von Atlas zu starten._"
    )
    return DailyBriefingOut(
        briefing_date=today_iso,
        content_md=fallback_md,
        highlights=highlights,
        model="local-fallback",
        updated_at=datetime.now(timezone.utc),
    )


@router.post("/generate", response_model=DailyBriefingOut)
def post_regenerate_briefing(db: Session = Depends(get_db)) -> DailyBriefingOut:
    try:
        return _generate_and_store_briefing(db)
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
