from __future__ import annotations

import base64
from collections.abc import Iterator
from datetime import datetime, timezone
import mimetypes
from pathlib import Path
import time
from typing import Any

from google import genai
from google.genai import types
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import APP_TZ, DEFAULT_GEMINI_MODEL, estimate_cost_eur, normalize_gemini_model
from ..database import SessionLocal
from ..models import ApiUsage, CalendarEvent
from ..schemas import ApiUsageStatsOut, ChatAttachmentIn, ChatHistoryTurn, StorageMode
from .calendar_service import list_occurrences_in_range
from .drive_service import (
    drive_create_file_sync,
    drive_read_file_sync,
    drive_search_files_sync,
)
from .email_service import (
    approve_and_send_email_draft,
    create_email_draft,
    get_gmail_credentials,
)
from .memory_service import get_memory_context
from .settings_service import (
    get_raw_settings_map,
    is_gdrive_token_active,
    resolve_gemini_api_key,
    touch_auto_sync,
)


class GeminiServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400, code: str = "GEMINI_ERROR") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


def build_default_system_instruction(
    ai_name: str,
    drive_connected: bool = False,
    gmail_address: str = "",
) -> str:
    now_local = datetime.now(APP_TZ)
    weekdays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
    wd = weekdays[now_local.weekday()]
    drive_hint = (
        "GOOGLE DRIVE: VERBUNDEN. Du hast vollen Zugriff über `search_google_drive`, `read_google_drive_file` und `create_google_drive_file` (z. B. in `PersonalOS_Sync` oder `Uni`)."
        if drive_connected
        else "GOOGLE DRIVE: Aktuell nicht verbunden."
    )
    email_hint = (
        f"EIGENES GMAIL-KONTO ({gmail_address}): VERBUNDEN. "
        "FREIGABE-PFLICHT (HUMAN-IN-THE-LOOP): Du darfst NIEMALS blind eine E-Mail verschicken! "
        "Rufe zuerst `send_email(to, subject, body)` auf — das erstellt einen Entwurf zur Freigabe. "
        "Zeige dem Nutzer danach Empfänger, Betreff und vollständigen Text und bitte um ausdrückliche Bestätigung. "
        "Erst wenn der Nutzer in einer NACHFOLGENDEN Nachricht ausdrücklich zustimmt (oder den Freigabe-Button klickt), "
        "darf `confirm_send_email(draft_id)` aufgerufen werden. "
        "Falls der Nutzer einen Ort/ein Unternehmen nennt (z. B. ‚Bowling-Arena‘), suche die offizielle E-Mail-Adresse zuerst per `web_search` heraus."
        if gmail_address
        else "EIGENES GMAIL-KONTO: Noch nicht konfiguriert."
    )
    return (
        f"Du bist {ai_name}, der intelligente Assistent im persönlichen ‚Personal OS‘ des Nutzers. "
        f"Aktuelle lokale Systemzeit & Datum (Europe/Berlin): {wd}, {now_local.strftime('%Y-%m-%d')} ({now_local.strftime('%d.%m.%Y')}), "
        f"{now_local.strftime('%H:%M')} Uhr. "
        "Antworte präzise, strukturiert, hilfreich und standardmäßig auf Deutsch (sofern nicht anders gewünscht). "
        "Nutze übersichtliches Markdown für Code, Listen und Hervorhebungen. "
        "LIVE-INTERNET: Nutze das Tool `web_search` (Google Search Grounding) für aktuelle Nachrichten, Spielpläne, heutige Ereignisse, Wetter oder Fakten aus dem Internet. "
        f"{drive_hint} {email_hint} "
        "WICHTIGE KALENDER-REGEL: Du hast direkten Datenbank-Zugriff über die Tools `create_calendar_event` und `list_calendar_events`. "
        "Wenn der Nutzer dich bittet, einen Termin oder eine Erinnerung einzutragen, MUSST du das Tool `create_calendar_event` "
        "tatsächlich aufrufen (inkl. `reminder_minutes`, wenn eine Erinnerung gewünscht ist). "
        "Behaupte NIEMALS, einen Termin eingetragen oder eine E-Mail gesendet zu haben, wenn der Tool-Aufruf nicht wirklich erfolgreich (`ok: true`) war."
    )


def build_calendar_tools() -> list[types.Tool]:
    return [
        types.Tool(
            function_declarations=[
                types.FunctionDeclaration(
                    name="create_calendar_event",
                    description=(
                        "Schreibt einen neuen Termin oder eine Erinnerung direkt in die SQLite-Kalender-Datenbank."
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "title": types.Schema(type=types.Type.STRING, description="Titel des Termins"),
                            "date": types.Schema(
                                type=types.Type.STRING, description="Datum im Format YYYY-MM-DD"
                            ),
                            "start_time": types.Schema(
                                type=types.Type.STRING, description="Startzeit im Format HH:MM (24h)"
                            ),
                            "end_time": types.Schema(
                                type=types.Type.STRING,
                                description="Endzeit im Format HH:MM (optional, Standard +60 Min.)",
                            ),
                            "description": types.Schema(
                                type=types.Type.STRING, description="Optionale Beschreibung oder Notiz"
                            ),
                            "category": types.Schema(
                                type=types.Type.STRING,
                                description="'local' für interne Routinen/Erinnerungen, 'external' für allgemeine Termine",
                            ),
                            "reminder_minutes": types.Schema(
                                type=types.Type.INTEGER,
                                description="Optional: Erinnerung X Minuten vor Beginn (z. B. 15)",
                            ),
                        },
                        required=["title", "date", "start_time"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="list_calendar_events",
                    description="Liest bestehende Termine in einem Datumsbereich (YYYY-MM-DD) aus der SQLite-Datenbank.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "start_date": types.Schema(type=types.Type.STRING, description="YYYY-MM-DD"),
                            "end_date": types.Schema(type=types.Type.STRING, description="YYYY-MM-DD"),
                        },
                        required=["start_date", "end_date"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="web_search",
                    description=(
                        "Führt eine Live-Google-Suche (Google Search Grounding) im Internet aus, "
                        "um aktuelle Nachrichten, heutige Ereignisse, Wetter oder Fakten abzurufen."
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "query": types.Schema(
                                type=types.Type.STRING,
                                description="Präzise Suchanfrage auf Deutsch oder Englisch",
                            ),
                        },
                        required=["query"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="search_google_drive",
                    description="Sucht Dateien und Ordner im verbundenen Google Drive des Nutzers.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "query": types.Schema(
                                type=types.Type.STRING,
                                description="Suchbegriff im Dateinamen (leer lassen um aktuelle Dateien aufzulisten)",
                            ),
                            "folder_name": types.Schema(
                                type=types.Type.STRING,
                                description="Optionaler Ordnername wie 'PersonalOS_Sync' oder 'Uni'",
                            ),
                        },
                    ),
                ),
                types.FunctionDeclaration(
                    name="read_google_drive_file",
                    description="Liest den Textinhalt einer Datei (Dokument, Markdown, Text, PDF) aus Google Drive aus.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "file_id_or_name": types.Schema(
                                type=types.Type.STRING,
                                description="Datei-ID oder Dateiname in Google Drive",
                            ),
                        },
                        required=["file_id_or_name"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="create_google_drive_file",
                    description="Erstellt und speichert eine neue Datei (z. B. Notiz, Markdown, Text, Zusammenfassung) direkt in Google Drive.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "filename": types.Schema(
                                type=types.Type.STRING,
                                description="Dateiname inkl. Endung (z. B. 'Notiz.md' oder 'Zusammenfassung.txt')",
                            ),
                            "content": types.Schema(
                                type=types.Type.STRING,
                                description="Vollständiger Textinhalt der Datei",
                            ),
                            "folder_name": types.Schema(
                                type=types.Type.STRING,
                                description="Zielordner (Standard: 'PersonalOS_Sync', oder z. B. 'Uni' oder 'Uni/Thermodynamik')",
                            ),
                        },
                        required=["filename", "content"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="send_email",
                    description=(
                        "Erstellt einen E-Mail-Entwurf zur expliziten Nutzer-Freigabe (Human-in-the-Loop). "
                        "Versendet NICHT direkt! Zeige dem Nutzer danach Empfänger, Betreff und Text zur Bestätigung. "
                        "Wenn die Empfänger-Adresse unbekannt ist, suche sie zuerst mit `web_search`."
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "to": types.Schema(
                                type=types.Type.STRING,
                                description="Empfänger E-Mail-Adresse",
                            ),
                            "subject": types.Schema(
                                type=types.Type.STRING,
                                description="Betreff der E-Mail",
                            ),
                            "body": types.Schema(
                                type=types.Type.STRING,
                                description="Vollständiger höflicher E-Mail-Text auf Deutsch",
                            ),
                        },
                        required=["to", "subject", "body"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="confirm_send_email",
                    description=(
                        "Versendet einen bereits erstellten E-Mail-Entwurf (draft_id) endgültig über SMTP. "
                        "DARF AUSSCHLIESSLICH aufgerufen werden, nachdem der Nutzer den Entwurf in einer "
                        "NACHFOLGENDEN Nachricht explizit bestätigt hat! Niemals im selben Turn wie `send_email` aufrufen."
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "draft_id": types.Schema(
                                type=types.Type.STRING,
                                description="Die draft_id des zuvor erstellten E-Mail-Entwurfs",
                            ),
                        },
                        required=["draft_id"],
                    ),
                ),
            ]
        )
    ]


def _add_minutes_hm(start_hm: str, minutes: int = 60) -> str:
    try:
        h, m = [int(x) for x in start_hm.split(":")]
        total = min(23 * 60 + 59, h * 60 + m + minutes)
        return f"{total // 60:02d}:{total % 60:02d}"
    except Exception:
        return "23:59"


def execute_calendar_tool(
    db: Session,
    name: str,
    args: dict[str, Any],
    *,
    source: str = "chat",
    blocked_draft_ids: set[str] | None = None,
) -> tuple[dict[str, Any], bool]:
    """Führt Kalender-Function-Calls direkt auf SQLite aus. Liefert (result_dict, calendar_modified)."""
    if name == "create_calendar_event":
        title = str(args.get("title") or "").strip()
        date_str = str(args.get("date") or "").strip()
        start_time = str(args.get("start_time") or "").strip()
        end_time = str(args.get("end_time") or "").strip()
        if not title or not date_str or not start_time:
            return {"ok": False, "error": "title, date und start_time sind erforderlich."}, False

        if len(start_time) == 4 and start_time[1] == ":":
            start_time = "0" + start_time
        if not end_time or end_time <= start_time:
            end_time = _add_minutes_hm(start_time, 60)
        elif len(end_time) == 4 and end_time[1] == ":":
            end_time = "0" + end_time

        cat = "external" if str(args.get("category") or "").lower() == "external" else "local"
        rem_raw = args.get("reminder_minutes")
        reminder_min: int | None = None
        if rem_raw is not None and str(rem_raw).strip() != "":
            try:
                reminder_min = max(0, int(rem_raw))
            except ValueError:
                reminder_min = None

        ev = CalendarEvent(
            title=title,
            description=str(args.get("description") or "").strip(),
            date=date_str,
            start_time=start_time,
            end_time=end_time,
            category=cat,
            recurrence="none",
            reminder_minutes=reminder_min,
            notified=False,
        )
        db.add(ev)
        db.commit()
        db.refresh(ev)
        touch_auto_sync(db)
        return (
            {
                "ok": True,
                "event_id": ev.id,
                "title": ev.title,
                "date": ev.date,
                "start_time": ev.start_time,
                "end_time": ev.end_time,
                "category": ev.category,
                "reminder_minutes": ev.reminder_minutes,
            },
            True,
        )

    if name == "list_calendar_events":
        start_d = str(args.get("start_date") or datetime.now(APP_TZ).date().isoformat())
        end_d = str(args.get("end_date") or start_d)
        occs = list_occurrences_in_range(db, start_d, end_d)
        return (
            {
                "ok": True,
                "events": [
                    {
                        "title": o.title,
                        "date": o.date,
                        "start_time": o.start_time,
                        "end_time": o.end_time,
                        "category": o.category,
                        "reminder_minutes": o.reminder_minutes,
                    }
                    for o in occs[:30]
                ],
            },
            False,
        )

    if name == "web_search":
        query = str(args.get("query") or "").strip()
        if not query:
            return {"ok": False, "error": "Suchanfrage fehlt."}, False

        cache_key = query.lower()
        cached = _WEB_SEARCH_CACHE.get(cache_key)
        if cached and (time.monotonic() - cached[0]) < _WEB_SEARCH_CACHE_TTL:
            return cached[1], False

        api_key, _ = resolve_gemini_api_key(db)
        if not api_key:
            return {"ok": False, "error": "Kein Gemini API Key konfiguriert."}, False

        search_client = genai.Client(api_key=api_key)
        today_str = datetime.now(APP_TZ).strftime("%d.%m.%Y (%A), %H:%M Uhr (Europe/Berlin)")
        search_prompt = (
            f"Aktuelles Datum und Uhrzeit: {today_str}.\n"
            f"Recherchiere aktuell und faktenbasiert über Google Search: {query}"
        )

        # Kontingentstarkes Standardmodell gemini-2.5-flash mit Fallback auf gemini-2.5-flash-lite & 3.5-flash-lite
        last_err = ""
        search_candidates = (
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "gemini-3.5-flash-lite",
        )
        for search_model in search_candidates:
            for attempt in range(2):
                try:
                    sr = search_client.models.generate_content(
                        model=search_model,
                        contents=search_prompt,
                        config={
                            "tools": [{"google_search": {}}],
                            "temperature": 0.2,
                        },
                    )
                    txt = (sr.text or "").strip()
                    if txt:
                        res_obj = {
                            "ok": True,
                            "model": search_model,
                            "query": query,
                            "summary": txt,
                        }
                        _WEB_SEARCH_CACHE[cache_key] = (time.monotonic(), res_obj)
                        return res_obj, False
                except Exception as exc:
                    last_err = str(exc)
                    if _is_rate_limit_error(exc) and attempt == 0:
                        time.sleep(0.9)
                        continue
                    break

        return {
            "ok": False,
            "error": f"Live-Websuche vorübergehend ausgelastet ({last_err}).",
        }, False

    if name == "send_email":
        draft_res = create_email_draft(
            db,
            to=str(args.get("to") or ""),
            subject=str(args.get("subject") or ""),
            body=str(args.get("body") or ""),
            source=source,
        )
        if draft_res.get("ok") and draft_res.get("draft_id") and blocked_draft_ids is not None:
            blocked_draft_ids.add(str(draft_res["draft_id"]))
        return draft_res, False

    if name == "confirm_send_email":
        draft_id = str(args.get("draft_id") or "").strip()
        if not draft_id:
            return {"ok": False, "error": "draft_id fehlt."}, False
        if blocked_draft_ids is not None and draft_id in blocked_draft_ids:
            return {
                "ok": False,
                "error": (
                    "Sicherheitssperre: Dieser Entwurf wurde erst in diesem Schritt erstellt. "
                    "Warte auf die explizite Bestätigung des Nutzers in der nächsten Nachricht oder per UI-Button."
                ),
            }, False
        return approve_and_send_email_draft(db, draft_id=draft_id), False

    if name == "search_google_drive":
        return (
            drive_search_files_sync(
                db,
                query=str(args.get("query") or ""),
                folder_name=str(args.get("folder_name") or ""),
            ),
            False,
        )

    if name == "read_google_drive_file":
        return drive_read_file_sync(db, str(args.get("file_id_or_name") or "")), False

    if name == "create_google_drive_file":
        return (
            drive_create_file_sync(
                db,
                filename=str(args.get("filename") or "Atlas_Notiz.md"),
                content=str(args.get("content") or ""),
                folder_name=str(args.get("folder_name") or "PersonalOS_Sync"),
            ),
            False,
        )

    return {"ok": False, "error": f"Unbekanntes Tool: {name}"}, False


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


_WEB_SEARCH_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_WEB_SEARCH_CACHE_TTL = 45.0


def _is_rate_limit_error(exc: Exception) -> bool:
    lower = str(exc).lower()
    return "429" in lower or "resource_exhausted" in lower or "quota" in lower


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
    memory_query: str | None = None,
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
    drive_ok = is_gdrive_token_active(raw_settings)
    gmail_addr, gmail_pw = get_gmail_credentials(db)
    sys_instruction = (custom_system_prompt or "").strip() or build_default_system_instruction(
        ai_name,
        drive_connected=drive_ok,
        gmail_address=gmail_addr if (gmail_addr and gmail_pw) else "",
    )
    if include_memory:
        mem_block = get_memory_context(db, query=memory_query)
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


def _extract_model_content(response: Any) -> types.Content | None:
    """Extrahiert den vollständigen originalen Model-Content inkl. thought_signature."""
    candidates = getattr(response, "candidates", None) or []
    if not candidates:
        return None
    content = getattr(candidates[0], "content", None)
    parts = list(getattr(content, "parts", None) or []) if content is not None else []
    if not parts:
        return None
    return types.Content(role=getattr(content, "role", None) or "model", parts=parts)


def run_generate_with_calendar_tools(
    db: Session,
    client: genai.Client,
    model: str,
    contents: list[types.Content],
    config: types.GenerateContentConfig,
    max_tool_rounds: int = 4,
    tool_source: str = "chat",
) -> tuple[Any, bool]:
    """
    Führt generate_content mit Kalender-Tool-Calling aus und übernimmt bei jedem
    functionCall den vollständigen originalen candidates[0].content (inkl. thought_signature).
    Verhindert per blocked_draft_ids, dass ein E-Mail-Entwurf im selben Turn bestätigt wird.
    """
    calendar_updated = False
    blocked_draft_ids: set[str] = set()
    response = client.models.generate_content(
        model=model,
        contents=contents,
        config=config,
    )

    for _ in range(max_tool_rounds):
        fn_calls = getattr(response, "function_calls", None) or []
        if not fn_calls:
            break

        model_content = _extract_model_content(response)
        if model_content is not None:
            contents.append(model_content)
        else:
            fallback_parts = [
                types.Part.from_function_call(
                    name=getattr(fc, "name", ""),
                    args=dict(getattr(fc, "args", {}) or {}),
                )
                for fc in fn_calls
            ]
            contents.append(types.Content(role="model", parts=fallback_parts))

        response_parts: list[types.Part] = []
        for fc in fn_calls:
            fn_name = getattr(fc, "name", "")
            fn_args = dict(getattr(fc, "args", {}) or {})
            result_dict, modified = execute_calendar_tool(
                db,
                fn_name,
                fn_args,
                source=tool_source,
                blocked_draft_ids=blocked_draft_ids,
            )
            if modified:
                calendar_updated = True
            response_parts.append(
                types.Part.from_function_response(name=fn_name, response=result_dict)
            )

        contents.append(types.Content(role="user", parts=response_parts))
        response = client.models.generate_content(
            model=model,
            contents=contents,
            config=config,
        )

    return response, calendar_updated


def generate_chat_completion(
    db: Session,
    model: str,
    history: list[ChatHistoryTurn],
    user_message: str,
    storage_mode: StorageMode,
    custom_system_prompt: str | None = None,
    attachments: list[ChatAttachmentIn] | None = None,
) -> tuple[str, int, int, float, bool]:
    model = normalize_gemini_model(model)
    client, sys_instruction = get_client_and_system_prompt(
        db, custom_system_prompt, memory_query=user_message
    )
    contents, prompt_chars = _build_contents(history, user_message, attachments=attachments)
    config = types.GenerateContentConfig(
        system_instruction=sys_instruction,
        temperature=0.7,
        tools=build_calendar_tools(),
    )
    try:
        response, calendar_updated = run_generate_with_calendar_tools(
            db=db,
            client=client,
            model=model,
            contents=contents,
            config=config,
            tool_source="chat",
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
    return reply_text, in_tok, out_tok, cost_eur, calendar_updated


def stream_chat_completion(
    client: genai.Client,
    sys_instruction: str,
    model: str,
    history: list[ChatHistoryTurn],
    user_message: str,
    attachments: list[ChatAttachmentIn] | None = None,
) -> Iterator[dict[str, Any]]:
    """Generator für Echtzeit-Streaming über google-genai inkl. thought_signature-Erhalt."""
    model = normalize_gemini_model(model)
    contents, prompt_chars = _build_contents(history, user_message, attachments=attachments)
    config = types.GenerateContentConfig(
        system_instruction=sys_instruction,
        temperature=0.7,
        tools=build_calendar_tools(),
    )
    collected_parts: list[str] = []
    last_usage: Any = None
    calendar_updated = False
    blocked_draft_ids: set[str] = set()

    try:
        for _ in range(4):
            raw_model_parts: list[types.Part] = []
            pending_calls: list[Any] = []

            stream = client.models.generate_content_stream(
                model=model,
                contents=contents,
                config=config,
            )
            for chunk in stream:
                if getattr(chunk, "usage_metadata", None) is not None:
                    last_usage = chunk.usage_metadata

                candidates = getattr(chunk, "candidates", None) or []
                if candidates:
                    cand_content = getattr(candidates[0], "content", None)
                    cand_parts = getattr(cand_content, "parts", None) or []
                    for part in cand_parts:
                        # Original-Part unverändert sichern (inkl. thought_signature & function_call)
                        raw_model_parts.append(part)
                        if getattr(part, "function_call", None) is not None:
                            pending_calls.append(part.function_call)
                        elif getattr(part, "text", None) and not getattr(part, "thought", False):
                            collected_parts.append(part.text)
                            yield {"type": "delta", "text": part.text}
                else:
                    delta = getattr(chunk, "text", None)
                    if delta:
                        collected_parts.append(delta)
                        yield {"type": "delta", "text": delta}

            if not pending_calls:
                break

            # Vollständige originale Model-Parts (inkl. thought_signature) in History übernehmen
            contents.append(types.Content(role="model", parts=raw_model_parts))

            response_parts: list[types.Part] = []
            with SessionLocal() as tool_db:
                for fc in pending_calls:
                    fn_name = getattr(fc, "name", "")
                    fn_args = dict(getattr(fc, "args", {}) or {})
                    result_dict, modified = execute_calendar_tool(
                        tool_db,
                        fn_name,
                        fn_args,
                        source="chat",
                        blocked_draft_ids=blocked_draft_ids,
                    )
                    if modified:
                        calendar_updated = True
                        yield {"type": "calendar_updated", "event": result_dict}
                    if fn_name == "send_email" and result_dict.get("status") == "pending_approval":
                        yield {"type": "email_draft_created", "draft": result_dict}
                    response_parts.append(
                        types.Part.from_function_response(name=fn_name, response=result_dict)
                    )

            contents.append(types.Content(role="user", parts=response_parts))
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
        "calendar_updated": calendar_updated,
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
