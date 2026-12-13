from __future__ import annotations

import asyncio
import base64
from contextlib import AsyncExitStack
import json
import logging
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from google import genai
from google.genai import types

from ..config import GEMINI_LIVE_MODELS
from ..database import SessionLocal
from ..models import CalendarEvent, MemoryItem
from ..services.context_service import format_context_prompt_block
from ..services.gemini_service import log_api_usage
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
            ]
        )
    ]


def _execute_voice_tool(name: str, args: dict[str, Any]) -> dict[str, Any]:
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
            mem = MemoryItem(
                title=str(args.get("title") or "Sprachnotiz").strip(),
                content=str(args.get("content") or "").strip(),
                category="knowledge",
                source="voice_agent",
            )
            db.add(mem)
            db.commit()
            touch_auto_sync(db)
            return {"ok": True, "result": f"Notiz '{mem.title}' im Gedächtnis gespeichert."}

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
                                result = _execute_voice_tool(fn_name, fn_args)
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
                            await websocket.send_json(
                                {"type": "transcript", "role": "user", "text": in_tr.text}
                            )

                        out_tr = getattr(sc, "output_transcription", None)
                        if out_tr and getattr(out_tr, "text", None):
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
