from __future__ import annotations

import base64
from collections.abc import Iterator
from datetime import datetime, timezone
import mimetypes
from pathlib import Path
from typing import Any

from google import genai
from google.genai import types
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import APP_TZ, DEFAULT_GEMINI_MODEL, estimate_cost_eur, normalize_gemini_model
from ..models import ApiUsage
from ..schemas import ApiUsageStatsOut, ChatAttachmentIn, ChatHistoryTurn, StorageMode
from .memory_service import get_memory_context
from .settings_service import get_raw_settings_map, resolve_gemini_api_key


class GeminiServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400, code: str = "GEMINI_ERROR") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


def build_default_system_instruction(ai_name: str) -> str:
    now_local = datetime.now(APP_TZ).strftime("%d.%m.%Y %H:%M")
    return (
        f"Du bist {ai_name}, der intelligente Assistent im persönlichen ‚Personal OS‘ des Nutzers. "
        f"Aktuelle lokale Systemzeit: {now_local} Uhr. "
        "Antworte präzise, strukturiert, hilfreich und standardmäßig auf Deutsch (sofern nicht anders gewünscht). "
        "Nutze übersichtliches Markdown für Code, Listen und Hervorhebungen."
    )


def _translate_sdk_error(exc: Exception) -> GeminiServiceError:
    raw_msg = str(exc)
    lower = raw_msg.lower()
    if "api_key_invalid" in lower or "api key not valid" in lower or "401" in lower or "403" in lower:
        return GeminiServiceError(
            "Der hinterlegte Gemini API Key ist ungültig oder hat keine Berechtigung. "
            "Bitte prüfe den Key unter ‚Einstellungen → API & Dienste‘.",
            status_code=401,
            code="INVALID_API_KEY",
        )
    if "429" in lower or "resource_exhausted" in lower or "quota" in lower:
        return GeminiServiceError(
            "Das Gemini-API-Ratenlimit / Kontingent wurde erreicht (HTTP 429). "
            "Bitte warte einen Moment oder wechsle auf Gemini 3.5 Flash-Lite.",
            status_code=429,
            code="QUOTA_EXCEEDED",
        )
    if "not found" in lower and "model" in lower:
        return GeminiServiceError(
            f"Das gewählte Gemini-Modell ist derzeit über die API nicht verfügbar: {raw_msg}",
            status_code=400,
            code="MODEL_NOT_FOUND",
        )
    return GeminiServiceError(
        f"Fehler bei der Kommunikation mit der Google Gemini API: {raw_msg}",
        status_code=502,
        code="UPSTREAM_GEMINI_ERROR",
    )


def _extract_usage_tokens(usage_metadata: Any, prompt_fallback_chars: int, reply_text: str) -> tuple[int, int]:
    in_tok = 0
    out_tok = 0
    if usage_metadata is not None:
        in_tok = int(getattr(usage_metadata, "prompt_token_count", 0) or 0)
        candidates_tok = int(getattr(usage_metadata, "candidates_token_count", 0) or 0)
        thoughts_tok = int(getattr(usage_metadata, "thoughts_token_count", 0) or 0)
        out_tok = candidates_tok + thoughts_tok

    if in_tok <= 0 and prompt_fallback_chars > 0:
        in_tok = max(1, prompt_fallback_chars // 4)
    if out_tok <= 0 and reply_text:
        out_tok = max(1, len(reply_text) // 4)
    return in_tok, out_tok


TEXT_ATTACHMENT_EXTENSIONS = {
    ".txt", ".md", ".csv", ".json", ".py", ".ts", ".tsx", ".js", ".jsx",
    ".html", ".css", ".yml", ".yaml", ".sh", ".sql", ".xml", ".env", ".toml", ".ini", ".log",
}


def _attachment_to_part(att: ChatAttachmentIn) -> types.Part | None:
    try:
        b64_payload = att.data_base64
        if "," in b64_payload and b64_payload.startswith("data:"):
            b64_payload = b64_payload.split(",", 1)[1]
        raw_bytes = base64.b64decode(b64_payload)
    except Exception:
        return None

    ext = Path(att.filename).suffix.lower()
    mime = (att.mime_type or "").strip().lower()
    if not mime or mime == "application/octet-stream":
        guessed, _ = mimetypes.guess_type(att.filename)
        mime = (guessed or "application/octet-stream").lower()

    if ext in TEXT_ATTACHMENT_EXTENSIONS or mime.startswith("text/"):
        text_content = raw_bytes.decode("utf-8", errors="replace")[:120_000]
        return types.Part.from_text(
            text=f"[Angehängte Datei: {att.filename}]\n```\n{text_content}\n```"
        )

    return types.Part.from_bytes(data=raw_bytes, mime_type=mime)


def _build_contents(
    history: list[ChatHistoryTurn],
    user_message: str,
    attachments: list[ChatAttachmentIn] | None = None,
) -> tuple[list[types.Content], int]:
    contents: list[types.Content] = []
    total_chars = 0
    for turn in history:
        text = (turn.content or "").strip()
        if not text:
            continue
        role = "user" if turn.role == "user" else "model"
        contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text)]))
        total_chars += len(text)

    user_parts: list[types.Part] = []
    for att in attachments or []:
        part = _attachment_to_part(att)
        if part is not None:
            user_parts.append(part)
            total_chars += max(200, len(att.data_base64) // 8)

    prompt_text = user_message.strip() or (
        "Bitte analysiere die angehängte(n) Datei(en) und fasse das Wichtigste zusammen."
        if user_parts
        else ""
    )
    if prompt_text:
        user_parts.append(types.Part.from_text(text=prompt_text))
        total_chars += len(prompt_text)

    contents.append(types.Content(role="user", parts=user_parts))
    return contents, total_chars


def get_client_and_system_prompt(
    db: Session,
    custom_system_prompt: str | None = None,
    include_memory: bool = True,
) -> tuple[genai.Client, str]:
    api_key, _ = resolve_gemini_api_key(db)
    if not api_key:
        raise GeminiServiceError(
            "Noch kein Gemini API Key hinterlegt. Bitte öffne links unten ‚Einstellungen → API & Dienste‘ "
            "und trage deinen Google Gemini API Key ein.",
            status_code=400,
            code="MISSING_API_KEY",
        )
    raw_settings = get_raw_settings_map(db)
    ai_name = raw_settings.get("ai_name") or "Atlas"
    sys_instruction = (custom_system_prompt or "").strip() or build_default_system_instruction(ai_name)
    if include_memory:
        mem_block = get_memory_context(db)
        if mem_block:
            sys_instruction = f"{sys_instruction}\n\n{mem_block}"
    client = genai.Client(api_key=api_key)
    return client, sys_instruction


def log_api_usage(
    db: Session,
    model: str,
    storage_mode: StorageMode,
    input_tokens: int,
    output_tokens: int,
) -> float:
    cost_eur = estimate_cost_eur(model, input_tokens, output_tokens)
    entry = ApiUsage(
        timestamp=datetime.now(timezone.utc),
        model=model,
        storage_mode=storage_mode,
        input_tokens=max(0, input_tokens),
        output_tokens=max(0, output_tokens),
        total_tokens=max(0, input_tokens) + max(0, output_tokens),
        cost_eur=cost_eur,
    )
    db.add(entry)
    db.commit()
    return cost_eur


def generate_chat_completion(
    db: Session,
    model: str,
    history: list[ChatHistoryTurn],
    user_message: str,
    storage_mode: StorageMode,
    custom_system_prompt: str | None = None,
    attachments: list[ChatAttachmentIn] | None = None,
) -> tuple[str, int, int, float]:
    model = normalize_gemini_model(model)
    client, sys_instruction = get_client_and_system_prompt(db, custom_system_prompt)
    contents, prompt_chars = _build_contents(history, user_message, attachments=attachments)
    config = types.GenerateContentConfig(
        system_instruction=sys_instruction,
        temperature=0.7,
    )
    try:
        response = client.models.generate_content(
            model=model,
            contents=contents,
            config=config,
        )
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc

    reply_text = (response.text or "").strip()
    if not reply_text:
        reply_text = "_(Keine Textantwort vom Modell erhalten.)_"

    in_tok, out_tok = _extract_usage_tokens(
        getattr(response, "usage_metadata", None), prompt_chars, reply_text
    )
    cost_eur = log_api_usage(db, model, storage_mode, in_tok, out_tok)
    return reply_text, in_tok, out_tok, cost_eur


def stream_chat_completion(
    client: genai.Client,
    sys_instruction: str,
    model: str,
    history: list[ChatHistoryTurn],
    user_message: str,
    attachments: list[ChatAttachmentIn] | None = None,
) -> Iterator[dict[str, Any]]:
    """Generator für Echtzeit-Streaming über google-genai."""
    model = normalize_gemini_model(model)
    contents, prompt_chars = _build_contents(history, user_message, attachments=attachments)
    config = types.GenerateContentConfig(
        system_instruction=sys_instruction,
        temperature=0.7,
    )
    collected_parts: list[str] = []
    last_usage: Any = None

    try:
        stream = client.models.generate_content_stream(
            model=model,
            contents=contents,
            config=config,
        )
        for chunk in stream:
            if getattr(chunk, "usage_metadata", None) is not None:
                last_usage = chunk.usage_metadata
            delta = getattr(chunk, "text", None)
            if delta:
                collected_parts.append(delta)
                yield {"type": "delta", "text": delta}
    except Exception as exc:
        err = _translate_sdk_error(exc)
        yield {
            "type": "error",
            "message": err.message,
            "code": err.code,
            "status_code": err.status_code,
        }
        return

    full_text = "".join(collected_parts).strip()
    if not full_text:
        full_text = "_(Keine Textantwort vom Modell erhalten.)_"
        yield {"type": "delta", "text": full_text}

    in_tok, out_tok = _extract_usage_tokens(last_usage, prompt_chars, full_text)
    yield {
        "type": "done",
        "full_text": full_text,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
    }


def verify_gemini_connection(db: Session, test_key: str | None = None) -> dict[str, Any]:
    """Prüft den hinterlegten (oder übergebenen) Gemini API Key mit einem Mini-Ping."""
    key = (test_key or "").strip()
    if not key:
        key, _ = resolve_gemini_api_key(db)
    if not key:
        raise GeminiServiceError(
            "Bitte gib zuerst einen Gemini API Key ein.",
            status_code=400,
            code="MISSING_API_KEY",
        )
    client = genai.Client(api_key=key)
    try:
        resp = client.models.generate_content(
            model=DEFAULT_GEMINI_MODEL,
            contents="Antworte nur mit: OK",
            config=types.GenerateContentConfig(max_output_tokens=12, temperature=0.0),
        )
        in_tok, out_tok = _extract_usage_tokens(getattr(resp, "usage_metadata", None), 22, resp.text or "OK")
        cost = log_api_usage(db, DEFAULT_GEMINI_MODEL, "incognito", in_tok, out_tok)
        return {
            "ok": True,
            "model": DEFAULT_GEMINI_MODEL,
            "reply": (resp.text or "OK").strip(),
            "tokens_used": in_tok + out_tok,
            "cost_eur": cost,
        }
    except Exception as exc:
        raise _translate_sdk_error(exc) from exc


def get_api_usage_stats(db: Session) -> ApiUsageStatsOut:
    now_local = datetime.now(APP_TZ)
    month_start_local = now_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    today_start_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)

    month_start_utc = month_start_local.astimezone(timezone.utc)
    today_start_utc = today_start_local.astimezone(timezone.utc)

    month_row = (
        db.query(
            func.coalesce(func.sum(ApiUsage.input_tokens), 0),
            func.coalesce(func.sum(ApiUsage.output_tokens), 0),
            func.coalesce(func.sum(ApiUsage.total_tokens), 0),
            func.coalesce(func.sum(ApiUsage.cost_eur), 0.0),
            func.count(ApiUsage.id),
        )
        .filter(ApiUsage.timestamp >= month_start_utc)
        .one()
    )

    today_row = (
        db.query(
            func.coalesce(func.sum(ApiUsage.total_tokens), 0),
            func.coalesce(func.sum(ApiUsage.cost_eur), 0.0),
        )
        .filter(ApiUsage.timestamp >= today_start_utc)
        .one()
    )

    all_row = (
        db.query(
            func.coalesce(func.sum(ApiUsage.total_tokens), 0),
            func.coalesce(func.sum(ApiUsage.cost_eur), 0.0),
        )
        .one()
    )

    german_months = [
        "Januar", "Februar", "März", "April", "Mai", "Juni",
        "Juli", "August", "September", "Oktober", "November", "Dezember",
    ]
    month_label = f"{german_months[now_local.month - 1]} {now_local.year}"

    return ApiUsageStatsOut(
        month_label=month_label,
        month_input_tokens=int(month_row[0]),
        month_output_tokens=int(month_row[1]),
        month_total_tokens=int(month_row[2]),
        month_cost_eur=round(float(month_row[3]), 6),
        month_requests=int(month_row[4]),
        today_total_tokens=int(today_row[0]),
        today_cost_eur=round(float(today_row[1]), 6),
        all_time_total_tokens=int(all_row[0]),
        all_time_cost_eur=round(float(all_row[1]), 6),
    )
