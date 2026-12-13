from __future__ import annotations

import asyncio
import base64
from contextlib import AsyncExitStack
import json
import logging
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from google import genai
from google.genai import types
from sqlalchemy.orm import Session

from ..config import GEMINI_LIVE_MODELS, normalize_gemini_model
from ..database import SessionLocal, get_db
from ..models import CalendarEvent, Memory
from ..schemas import ChatHistoryTurn, VoiceAudioTurnResponse, VoiceTurnRequest, VoiceTurnResponse
from ..services.context_service import format_context_prompt_block
from ..services.gemini_service import (
    GeminiServiceError,
    _build_contents,
    _extract_usage_tokens,
    _translate_sdk_error,
    build_calendar_tools,
    execute_calendar_tool,
    get_client_and_system_prompt,
    log_api_usage,
    run_generate_with_calendar_tools,
)
from ..services.memory_service import schedule_memory_extraction
from ..services.settings_service import (
    get_raw_settings_map,
    resolve_gemini_api_key,
    touch_auto_sync,
)

logger = logging.getLogger("personal_os.voice")

router = APIRouter(prefix="/api/voice", tags=["Voice-Agent (Gemini Live)"])


def _build_voice_tools() -> list[types.Tool]:
    return [
        types.Tool(
            function_declarations=[
                types.FunctionDeclaration(
                    name="create_calendar_entry",
                    description=(
                        "Legt einen neuen Termin oder eine interne Routine im Personal-OS-Kalender an."
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "title": types.Schema(type=types.Type.STRING, description="Titel des Termins"),
                            "date": types.Schema(
                                type=types.Type.STRING, description="Datum im Format YYYY-MM-DD"
                            ),
                            "start_time": types.Schema(
                                type=types.Type.STRING, description="Startzeit HH:MM"
                            ),
                            "end_time": types.Schema(
                                type=types.Type.STRING, description="Endzeit HH:MM"
                            ),
                            "category": types.Schema(
                                type=types.Type.STRING,
                                description="local für interne Routinen/Erinnerungen, external für allgemeine Termine",
                            ),
                        },
                        required=["title", "date", "start_time", "end_time"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="complete_routine",
                    description="Markiert eine heutige lokale Routine anhand ihrer ID oder ihres Titels als erledigt.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "title_or_id": types.Schema(
                                type=types.Type.STRING,
                                description="ID oder Titel der Routine",
                            ),
                        },
                        required=["title_or_id"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="save_memory_fact",
                    description="Speichert eine wichtige Notiz oder einen Fakt dauerhaft im Personal-OS-Gedächtnis.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "title": types.Schema(type=types.Type.STRING, description="Kurzer Titel"),
                            "content": types.Schema(type=types.Type.STRING, description="Inhalt/Fakt"),
                        },
                        required=["title", "content"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="web_search",
                    description="Führt eine Live-Google-Suche (Google Search Grounding) für aktuelle Nachrichten, Spiele, Wetter oder E-Mail-Adressen aus.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "query": types.Schema(type=types.Type.STRING, description="Suchanfrage"),
                        },
                        required=["query"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="send_email",
                    description=(
                        "Erstellt einen E-Mail-Entwurf zur expliziten Freigabe durch den Nutzer (Human-in-the-Loop). "
                        "Sendet NICHT blind! Lies dem Nutzer Empfänger, Betreff und Kurzfassung vor und bitte um Bestätigung."
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "to": types.Schema(type=types.Type.STRING, description="Empfänger E-Mail"),
                            "subject": types.Schema(type=types.Type.STRING, description="Betreff"),
                            "body": types.Schema(type=types.Type.STRING, description="E-Mail-Text"),
                        },
                        required=["to", "subject", "body"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="confirm_send_email",
                    description=(
                        "Versendet einen bereits erstellten E-Mail-Entwurf (draft_id) endgültig über SMTP. "
                        "NUR aufrufen, nachdem der Nutzer im nächsten Schritt explizit zugestimmt hat!"
                    ),
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "draft_id": types.Schema(type=types.Type.STRING, description="ID des Entwurfs"),
                        },
                        required=["draft_id"],
                    ),
                ),
            ]
        )
    ]


def _execute_voice_tool(
    name: str,
    args: dict[str, Any],
    blocked_draft_ids: set[str] | None = None,
) -> dict[str, Any]:
    with SessionLocal() as db:
        if name == "create_calendar_entry":
            cat = "external" if args.get("category") == "external" else "local"
            ev = CalendarEvent(
                title=str(args.get("title") or "Sprachtermin").strip(),
                date=str(args.get("date") or ""),
                start_time=str(args.get("start_time") or "10:00"),
                end_time=str(args.get("end_time") or "11:00"),
                category=cat,
                recurrence="none",
            )
            db.add(ev)
            db.commit()
            touch_auto_sync(db)
            return {
                "ok": True,
                "result": f"Termin '{ev.title}' am {ev.date} ({ev.start_time}-{ev.end_time}) gespeichert.",
            }

        if name == "complete_routine":
            needle = str(args.get("title_or_id") or "").strip()
            ev = (
                db.query(CalendarEvent)
                .filter(
                    (CalendarEvent.id == needle) | (CalendarEvent.title.ilike(f"%{needle}%"))
                )
                .first()
            )
            if ev is None:
                return {"ok": False, "result": f"Keine Routine '{needle}' gefunden."}
            ev.completed = True
            db.commit()
            touch_auto_sync(db)
            return {"ok": True, "result": f"Routine '{ev.title}' als erledigt abgehakt."}

        if name == "save_memory_fact":
            title = str(args.get("title") or "").strip()
            content = str(args.get("content") or "").strip()
            full_fact = f"{title}: {content}" if title and title not in content else content
            mem = Memory(
                category="allgemein",
                content=full_fact or "Sprachnotiz",
                source="auto_voice",
            )
            db.add(mem)
            db.commit()
            touch_auto_sync(db)
            return {"ok": True, "result": f"Fakt im Langzeitgedächtnis gespeichert: {full_fact}"}

        if name in ("web_search", "send_email", "confirm_send_email"):
            result_dict, _ = execute_calendar_tool(
                db,
                name,
                args,
                source="voice",
                blocked_draft_ids=blocked_draft_ids,
            )
            return result_dict

    return {"ok": False, "result": f"Unbekanntes Tool: {name}"}


def _build_live_config(voice_name: str, system_prompt: str) -> types.LiveConnectConfig:
    kwargs: dict[str, Any] = {
        "response_modalities": [types.Modality.AUDIO],
        "speech_config": types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice_name)
            )
        ),
        "system_instruction": types.Content(
            parts=[types.Part.from_text(text=system_prompt)]
        ),
        "tools": _build_voice_tools(),
    }
    # Live-Transkription von Spracheingabe & Sprachausgabe aktivieren, falls vom SDK unterstützt
    if hasattr(types, "AudioTranscriptionConfig"):
        kwargs["input_audio_transcription"] = types.AudioTranscriptionConfig()
        kwargs["output_audio_transcription"] = types.AudioTranscriptionConfig()

    return types.LiveConnectConfig(**kwargs)


@router.post("/turn", response_model=VoiceTurnResponse)
def post_voice_conversation_turn(
    payload: VoiceTurnRequest,
    db: Session = Depends(get_db),
) -> VoiceTurnResponse:
    """
    Flüssiger Hochdeutsch-Sprachchat-Turn:
    Injiziert automatisch das gesamte Langzeitgedächtnis + Kalender-/Studium-Kontext,
    antwortet in sauberem, sprechfreundlichem Hochdeutsch (de-DE) und triggert Auto-Memory im Hintergrund.
    """
    user_msg = payload.message.strip()
    if not user_msg and not payload.attachments:
        raise HTTPException(status_code=422, detail="Spracheingabe oder Anhang erforderlich.")

    raw = get_raw_settings_map(db)
    ai_name = raw.get("ai_name") or "Atlas"

    req_model = (payload.model or "").strip().lower()
    if req_model == "deep":
        model = "gemini-3.5-pro"
    elif req_model == "fast":
        model = "gemini-3.5-flash-lite"
    else:
        model = normalize_gemini_model(payload.model or raw.get("default_gemini_model"))

    os_context = format_context_prompt_block(db, memory_query=user_msg)

    voice_system_prompt = (
        f"{os_context}\n\n"
        f"SPRACHCHAT-REGELN FÜR {ai_name.upper()} (HOCHDEUTSCH de-DE):\n"
        "- Antworte ausschließlich in natürlichem, flüssigem, akzentfreiem Hochdeutsch (de-DE).\n"
        "- Deine Antwort wird direkt laut vorgelesen: Verwende KEINE Markdown-Symbole (*, **, #, ```), "
        "keine Aufzählungszeichen und keine rohen URLs. Formuliere stattdessen klare, gut hörbare Sätze.\n"
        "- Fasse dich angenehm kompakt (2–5 Sätze), außer der Nutzer bittet ausdrücklich um eine ausführliche Erklärung.\n"
        "- KALENDER-REGEL: Wenn der Nutzer einen Termin eintragen oder eine Erinnerung setzen möchte, "
        "MUSST du `create_calendar_event` aufrufen (inkl. `reminder_minutes`) und darfst niemals einen Eintrag behaupten, "
        "der nicht erfolgreich in SQLite gespeichert wurde.\n"
        "- INTERNET & E-MAIL (FREIGABE-PFLICHT): Für aktuelle Fragen rufe `web_search` auf. "
        "Für E-Mails erstelle zuerst mit `send_email(to, subject, body)` einen Entwurf, lies Empfänger, Betreff und "
        "Kernaussage vor und bitte um ausdrückliche Bestätigung. Erst nach Zustimmung im nächsten Schritt darf "
        "`confirm_send_email(draft_id)` aufgerufen werden."
    )

    try:
        client, _ = get_client_and_system_prompt(db, include_memory=False)
        contents, prompt_chars = _build_contents(
            payload.history,
            user_msg,
            attachments=payload.attachments,
        )
        cfg = types.GenerateContentConfig(
            system_instruction=voice_system_prompt,
            temperature=0.55,
            tools=build_calendar_tools(),
        )
        resp, calendar_updated = run_generate_with_calendar_tools(
            db=db,
            client=client,
            model=model,
            contents=contents,
            config=cfg,
            tool_source="voice",
        )
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
    except Exception as exc:
        err = _translate_sdk_error(exc)
        raise HTTPException(
            status_code=err.status_code,
            detail={"message": err.message, "code": err.code},
        ) from exc

    reply_text = (resp.text or "").strip() or "Ich habe dich leider nicht ganz verstanden."
    in_tok, out_tok = _extract_usage_tokens(
        getattr(resp, "usage_metadata", None), prompt_chars, reply_text
    )
    cost_eur = log_api_usage(db, model, "cloud", in_tok, out_tok)

    schedule_memory_extraction(user_msg, reply_text, source="auto_voice")

    return VoiceTurnResponse(
        reply=reply_text,
        model=model,
        input_tokens=in_tok,
        output_tokens=out_tok,
        estimated_cost_eur=cost_eur,
        calendar_updated=calendar_updated,
    )


@router.post("/audio-turn", response_model=VoiceAudioTurnResponse)
async def post_voice_audio_turn(
    audio_file: UploadFile = File(...),
    history_json: str = Form(default="[]"),
    model: str = Form(default=""),
    db: Session = Depends(get_db),
) -> VoiceAudioTurnResponse:
    """
    Audio-Fallback rein über die Gemini API (wenn Browser SpeechRecognition nicht verfügbar ist):
    1. Transkribiert die MediaRecorder-Audioaufnahme direkt über Gemini (de-DE).
    2. Beantwortet sie mit vollem Memory- & Kalender-Kontext inkl. Kalender-Function-Calling.
    """
    audio_bytes = await audio_file.read()
    if not audio_bytes:
        raise HTTPException(status_code=422, detail="Leere Audioaufnahme erhalten.")

    raw = get_raw_settings_map(db)
    eff_model = normalize_gemini_model(model or raw.get("default_gemini_model"))
    mime_type = (audio_file.content_type or "audio/webm").split(";")[0].strip()

    try:
        client, _ = get_client_and_system_prompt(db, include_memory=False)
        tr_resp = client.models.generate_content(
            model=eff_model,
            contents=[
                types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                "Transkribiere diese deutsche Sprachnachricht exakt Wort für Wort auf Deutsch (de-DE). "
                "Gib ausschließlich den gesprochenen Text zurück, ohne Kommentare.",
            ],
            config=types.GenerateContentConfig(temperature=0.0),
        )
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
    except Exception as exc:
        err = _translate_sdk_error(exc)
        raise HTTPException(
            status_code=err.status_code,
            detail={"message": err.message, "code": err.code},
        ) from exc

    transcript = (tr_resp.text or "").strip()
    if not transcript:
        raise HTTPException(status_code=422, detail="Konnte keine Sprache in der Aufnahme erkennen.")

    try:
        raw_hist = json.loads(history_json or "[]")
        history_turns = [
            ChatHistoryTurn(
                role="user" if h.get("role") == "user" else "model",
                content=str(h.get("content") or ""),
            )
            for h in raw_hist
            if isinstance(h, dict) and h.get("content")
        ]
    except Exception:
        history_turns = []

    turn_res = post_voice_conversation_turn(
        VoiceTurnRequest(message=transcript, history=history_turns, model=eff_model),
        db=db,
    )
    return VoiceAudioTurnResponse(
        transcript=transcript,
        reply=turn_res.reply,
        model=turn_res.model,
        input_tokens=turn_res.input_tokens,
        output_tokens=turn_res.output_tokens,
        estimated_cost_eur=turn_res.estimated_cost_eur,
        calendar_updated=turn_res.calendar_updated,
    )


@router.get("/config")
def get_voice_agent_info() -> dict[str, Any]:
    with SessionLocal() as db:
        raw = get_raw_settings_map(db)
        key, _ = resolve_gemini_api_key(db)
        return {
            "configured": bool(key),
            "assistant_name": raw.get("ai_name") or "Atlas",
            "voice": raw.get("ai_voice") or "Puck",
            "candidate_models": GEMINI_LIVE_MODELS,
        }


@router.websocket("/ws")
async def gemini_live_voice_websocket(websocket: WebSocket) -> None:
    await websocket.accept()

    preferred_model = websocket.query_params.get("model", "").strip()
    override_voice = websocket.query_params.get("voice", "").strip()

    with SessionLocal() as db:
        api_key, _ = resolve_gemini_api_key(db)
        raw = get_raw_settings_map(db)
        ai_name = raw.get("ai_name") or "Atlas"
        voice_name = override_voice or raw.get("ai_voice") or "Puck"
        os_context = format_context_prompt_block(db)

    if not api_key:
        await websocket.send_json(
            {
                "type": "error",
                "message": "Noch kein Gemini API Key hinterlegt. Bitte trage ihn unter ‚Einstellungen → API & Dienste‘ ein.",
            }
        )
        await websocket.close()
        return

    system_prompt = (
        f"{os_context}\n\n"
        f"SPRACH-MODUS-REGELN FÜR {ai_name.upper()}:\n"
        "- Sprich natürlich, freundlich, prägnant und direkt auf Deutsch.\n"
        "- Du hast vollen Zugriff auf die obigen Kalendertermine, Routinen, Klausuren, Kurse und Notizen.\n"
        "- Wenn der Nutzer dich bittet, einen Termin anzulegen, eine Routine abzuhaken oder etwas im Gedächtnis zu merken, "
        "nutze sofort das passende Tool und bestätige es kurz mündlich."
    )

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})
    live_config = _build_live_config(voice_name=voice_name, system_prompt=system_prompt)

    candidate_models: list[str] = []
    for m in [preferred_model, *GEMINI_LIVE_MODELS]:
        if m and m not in candidate_models:
            candidate_models.append(m)

    total_in_tokens = 0
    total_out_tokens = 0
    active_model = candidate_models[0]

    async with AsyncExitStack() as stack:
        session = None
        last_connect_err: Exception | None = None

        for candidate in candidate_models:
            try:
                session = await stack.enter_async_context(
                    client.aio.live.connect(model=candidate, config=live_config)
                )
                active_model = candidate
                break
            except Exception as exc:
                last_connect_err = exc
                # Fallback ohne optionale Transkriptions-Flags testen
                try:
                    minimal_cfg = types.LiveConnectConfig(
                        response_modalities=[types.Modality.AUDIO],
                        speech_config=types.SpeechConfig(
                            voice_config=types.VoiceConfig(
                                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                                    voice_name=voice_name
                                )
                            )
                        ),
                        system_instruction=types.Content(
                            parts=[types.Part.from_text(text=system_prompt)]
                        ),
                    )
                    session = await stack.enter_async_context(
                        client.aio.live.connect(model=candidate, config=minimal_cfg)
                    )
                    active_model = candidate
                    break
                except Exception:
                    logger.warning("Gemini Live Modell %s nicht verfügbar: %s", candidate, exc)

        if session is None:
            await websocket.send_json(
                {
                    "type": "error",
                    "message": f"Verbindung zur Gemini Live API fehlgeschlagen: {last_connect_err}",
                }
            )
            await websocket.close()
            return

        await websocket.send_json(
            {
                "type": "ready",
                "model": active_model,
                "voice": voice_name,
                "assistant_name": ai_name,
            }
        )

        stop_flag = asyncio.Event()

        async def browser_to_gemini() -> None:
            try:
                while not stop_flag.is_set():
                    raw_msg = await websocket.receive_text()
                    msg = json.loads(raw_msg)
                    mtype = msg.get("type")

                    if mtype == "audio":
                        b64_data = msg.get("data") or ""
                        if not b64_data:
                            continue
                        pcm_bytes = base64.b64decode(b64_data)
                        await session.send_realtime_input(
                            audio=types.Blob(data=pcm_bytes, mime_type="audio/pcm;rate=16000")
                        )

                    elif mtype == "text":
                        text_val = str(msg.get("text") or "").strip()
                        if text_val:
                            await session.send_client_content(
                                turns=types.Content(
                                    role="user",
                                    parts=[types.Part.from_text(text=text_val)],
                                ),
                                turn_complete=True,
                            )

                    elif mtype == "stop":
                        stop_flag.set()
                        break
            except WebSocketDisconnect:
                stop_flag.set()
            except Exception as exc:
                logger.debug("Voice Browser->Gemini beendet: %s", exc)
                stop_flag.set()

        async def gemini_to_browser() -> None:
            nonlocal total_in_tokens, total_out_tokens
            turn_user_parts: list[str] = []
            turn_model_parts: list[str] = []
            turn_blocked_draft_ids: set[str] = set()
            try:
                while not stop_flag.is_set():
                    async for response in session.receive():
                        if stop_flag.is_set():
                            break

                        usage = getattr(response, "usage_metadata", None)
                        if usage is not None:
                            total_in_tokens += int(getattr(usage, "prompt_token_count", 0) or 0)
                            total_out_tokens += int(
                                getattr(usage, "candidates_token_count", 0) or 0
                            )

                        # Tool-Aufrufe von Atlas ausführen (z. B. Termin anlegen / Routine abhaken / Gedächtnis)
                        tool_call = getattr(response, "tool_call", None)
                        if tool_call and getattr(tool_call, "function_calls", None):
                            fn_responses: list[types.FunctionResponse] = []
                            for fc in tool_call.function_calls:
                                fn_name = getattr(fc, "name", "")
                                fn_args = dict(getattr(fc, "args", {}) or {})
                                result = _execute_voice_tool(
                                    fn_name,
                                    fn_args,
                                    blocked_draft_ids=turn_blocked_draft_ids,
                                )
                                fn_responses.append(
                                    types.FunctionResponse(
                                        id=getattr(fc, "id", None),
                                        name=fn_name,
                                        response=result,
                                    )
                                )
                                await websocket.send_json(
                                    {
                                        "type": "tool_executed",
                                        "tool": fn_name,
                                        "summary": result.get("result", ""),
                                    }
                                )
                            await session.send_tool_response(function_responses=fn_responses)

                        sc = getattr(response, "server_content", None)
                        if sc is None:
                            continue

                        if getattr(sc, "interrupted", False):
                            await websocket.send_json({"type": "interrupted"})

                        in_tr = getattr(sc, "input_transcription", None)
                        if in_tr and getattr(in_tr, "text", None):
                            turn_user_parts.append(in_tr.text)
                            await websocket.send_json(
                                {"type": "transcript", "role": "user", "text": in_tr.text}
                            )

                        out_tr = getattr(sc, "output_transcription", None)
                        if out_tr and getattr(out_tr, "text", None):
                            turn_model_parts.append(out_tr.text)
                            await websocket.send_json(
                                {"type": "transcript", "role": "model", "text": out_tr.text}
                            )

                        model_turn = getattr(sc, "model_turn", None)
                        if model_turn and getattr(model_turn, "parts", None):
                            for part in model_turn.parts:
                                inline = getattr(part, "inline_data", None)
                                if inline and getattr(inline, "data", None):
                                    b64_out = base64.b64encode(inline.data).decode("ascii")
                                    await websocket.send_json(
                                        {
                                            "type": "audio",
                                            "data": b64_out,
                                            "sample_rate": 24000,
                                        }
                                    )
                                elif getattr(part, "text", None):
                                    await websocket.send_json(
                                        {
                                            "type": "transcript",
                                            "role": "model",
                                            "text": part.text,
                                        }
                                    )

                        if getattr(sc, "turn_complete", False):
                            u_joined = " ".join(turn_user_parts).strip()
                            m_joined = " ".join(turn_model_parts).strip()
                            if u_joined:
                                schedule_memory_extraction(u_joined, m_joined, source="auto_voice")
                            turn_user_parts.clear()
                            turn_model_parts.clear()
                            turn_blocked_draft_ids.clear()
                            await websocket.send_json({"type": "turn_complete"})
            except Exception as exc:
                if not stop_flag.is_set():
                    logger.warning("Voice Gemini->Browser Fehler: %s", exc)
                    try:
                        await websocket.send_json(
                            {"type": "error", "message": f"Live-Stream unterbrochen: {exc}"}
                        )
                    except Exception:
                        pass
                stop_flag.set()

        t1 = asyncio.create_task(browser_to_gemini())
        t2 = asyncio.create_task(gemini_to_browser())
        await asyncio.wait([t1, t2], return_when=asyncio.FIRST_COMPLETED)
        stop_flag.set()
        t1.cancel()
        t2.cancel()

    # Nach Ende der Sprachsitzung verbrauchte Tokens für den API-Kosten-Monitor loggen
    if total_in_tokens > 0 or total_out_tokens > 0:
        with SessionLocal() as db:
            log_api_usage(db, active_model, "cloud", total_in_tokens, total_out_tokens)

    try:
        await websocket.close()
    except Exception:
        pass
