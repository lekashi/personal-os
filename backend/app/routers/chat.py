from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import GEMINI_MODELS, normalize_gemini_model
from ..database import SessionLocal, get_db
from ..models import Chat, Message
from ..schemas import (
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatCreateRequest,
    ChatDetailOut,
    ChatHistoryTurn,
    ChatSummaryOut,
    ChatUpdateRequest,
)
from ..services.gemini_service import (
    GeminiServiceError,
    generate_chat_completion,
    get_client_and_system_prompt,
    log_api_usage,
    stream_chat_completion,
)
from ..services.memory_service import schedule_memory_extraction
from ..services.settings_service import touch_auto_sync

router = APIRouter(prefix="/api/chat", tags=["Chat"])


def _derive_chat_title(first_message: str) -> str:
    clean = " ".join(first_message.strip().split())
    if not clean:
        return "Neuer Chat"
    return clean[:48] + ("…" if len(clean) > 48 else "")


@router.get("/models")
def list_gemini_models() -> dict[str, list[dict[str, Any]]]:
    return {"models": GEMINI_MODELS}


@router.get("/sessions", response_model=list[ChatSummaryOut])
def list_cloud_chats(db: Session = Depends(get_db)) -> list[ChatSummaryOut]:
    rows = (
        db.query(Chat, func.count(Message.id))
        .outerjoin(Message, Message.chat_id == Chat.id)
        .group_by(Chat.id)
        .order_by(Chat.pinned.desc(), Chat.updated_at.desc())
        .all()
    )
    return [
        ChatSummaryOut(
            id=chat.id,
            title=chat.title,
            model=chat.model,
            pinned=chat.pinned,
            message_count=int(msg_count or 0),
            created_at=chat.created_at,
            updated_at=chat.updated_at,
        )
        for chat, msg_count in rows
    ]


@router.post("/sessions", response_model=ChatDetailOut)
def create_cloud_chat(payload: ChatCreateRequest, db: Session = Depends(get_db)) -> ChatDetailOut:
    chat = Chat(
        title=payload.title.strip() or "Neuer Chat",
        model=normalize_gemini_model(payload.model),
        system_prompt=payload.system_prompt,
    )
    db.add(chat)
    db.commit()
    db.refresh(chat)
    touch_auto_sync(db)
    return ChatDetailOut.model_validate(chat)


@router.get("/sessions/{chat_id}", response_model=ChatDetailOut)
def get_cloud_chat(chat_id: str, db: Session = Depends(get_db)) -> ChatDetailOut:
    chat = db.query(Chat).filter(Chat.id == chat_id).first()
    if chat is None:
        raise HTTPException(status_code=404, detail="Cloud-Chat nicht gefunden.")
    return ChatDetailOut.model_validate(chat)


@router.patch("/sessions/{chat_id}", response_model=ChatDetailOut)
def update_cloud_chat(
    chat_id: str,
    payload: ChatUpdateRequest,
    db: Session = Depends(get_db),
) -> ChatDetailOut:
    chat = db.query(Chat).filter(Chat.id == chat_id).first()
    if chat is None:
        raise HTTPException(status_code=404, detail="Cloud-Chat nicht gefunden.")

    if payload.title is not None:
        chat.title = payload.title.strip() or chat.title
    if payload.model is not None:
        chat.model = payload.model
    if payload.pinned is not None:
        chat.pinned = payload.pinned
    if payload.system_prompt is not None:
        chat.system_prompt = payload.system_prompt
    chat.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(chat)
    touch_auto_sync(db)
    return ChatDetailOut.model_validate(chat)


@router.delete("/sessions/{chat_id}")
def delete_cloud_chat(chat_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    chat = db.query(Chat).filter(Chat.id == chat_id).first()
    if chat is None:
        raise HTTPException(status_code=404, detail="Cloud-Chat nicht gefunden.")
    db.delete(chat)
    db.commit()
    touch_auto_sync(db)
    return {"deleted": True}


@router.post("/send", response_model=ChatCompletionResponse)
def send_chat_message(
    payload: ChatCompletionRequest,
    db: Session = Depends(get_db),
) -> ChatCompletionResponse:
    user_text = payload.message.strip()
    if not user_text and not payload.attachments:
        raise HTTPException(status_code=422, detail="Nachricht oder Anhang erforderlich.")
    payload.model = normalize_gemini_model(payload.model)
    attachment_prefix = (
        " ".join(f"📎 {a.filename}" for a in payload.attachments) + ("\n\n" if user_text else "")
        if payload.attachments
        else ""
    )
    stored_user_text = f"{attachment_prefix}{user_text}".strip()

    chat: Chat | None = None
    history_turns: list[ChatHistoryTurn] = payload.history

    if payload.storage_mode == "cloud":
        if payload.chat_id:
            chat = db.query(Chat).filter(Chat.id == payload.chat_id).first()
        if chat is None:
            chat = Chat(
                title=_derive_chat_title(stored_user_text),
                model=payload.model,
                system_prompt=payload.system_prompt,
            )
            db.add(chat)
            db.commit()
            db.refresh(chat)

        history_turns = [
            ChatHistoryTurn(role="user" if m.role == "user" else "model", content=m.content)
            for m in chat.messages
        ]

    try:
        reply, in_tok, out_tok, cost_eur, calendar_updated = generate_chat_completion(
            db=db,
            model=payload.model,
            history=history_turns,
            user_message=user_text,
            storage_mode=payload.storage_mode,
            custom_system_prompt=(chat.system_prompt if chat else payload.system_prompt),
            attachments=payload.attachments,
        )
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc

    user_msg_id: str | None = None
    assistant_msg_id: str | None = None
    chat_title: str | None = None

    if payload.storage_mode == "cloud" and chat is not None:
        if chat.title == "Neuer Chat" and len(chat.messages) == 0:
            chat.title = _derive_chat_title(stored_user_text)
        chat.model = payload.model
        chat.updated_at = datetime.now(timezone.utc)

        user_msg = Message(
            chat_id=chat.id,
            role="user",
            content=stored_user_text,
            model=payload.model,
            input_tokens=in_tok,
            output_tokens=0,
        )
        assistant_msg = Message(
            chat_id=chat.id,
            role="model",
            content=reply,
            model=payload.model,
            input_tokens=0,
            output_tokens=out_tok,
        )
        db.add(user_msg)
        db.add(assistant_msg)
        db.commit()
        db.refresh(user_msg)
        db.refresh(assistant_msg)
        touch_auto_sync(db)

        user_msg_id = user_msg.id
        assistant_msg_id = assistant_msg.id
        chat_title = chat.title

    # Automatisches Langzeitgedächtnis im Hintergrund (außer Inkognito-Modus)
    if payload.storage_mode != "incognito" and user_text:
        schedule_memory_extraction(user_text, reply, source="auto_chat")

    return ChatCompletionResponse(
        reply=reply,
        model=payload.model,
        storage_mode=payload.storage_mode,
        chat_id=chat.id if chat else None,
        chat_title=chat_title,
        user_message_id=user_msg_id,
        assistant_message_id=assistant_msg_id,
        input_tokens=in_tok,
        output_tokens=out_tok,
        total_tokens=in_tok + out_tok,
        estimated_cost_eur=cost_eur,
        calendar_updated=calendar_updated,
    )


@router.post("/stream")
def stream_chat_message(
    payload: ChatCompletionRequest,
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """SSE-Endpunkt für Echtzeit-Antworten inkl. multimodaler Anhänge & Auto-Memory."""
    user_text = payload.message.strip()
    if not user_text and not payload.attachments:
        raise HTTPException(status_code=422, detail="Nachricht oder Anhang erforderlich.")
    payload.model = normalize_gemini_model(payload.model)
    attachment_prefix = (
        " ".join(f"📎 {a.filename}" for a in payload.attachments) + ("\n\n" if user_text else "")
        if payload.attachments
        else ""
    )
    stored_user_text = f"{attachment_prefix}{user_text}".strip()

    chat_id_for_cloud: str | None = None
    chat_title_for_cloud: str | None = None
    custom_sys_prompt: str | None = payload.system_prompt
    history_turns: list[ChatHistoryTurn] = list(payload.history)

    if payload.storage_mode == "cloud":
        chat: Chat | None = None
        if payload.chat_id:
            chat = db.query(Chat).filter(Chat.id == payload.chat_id).first()
        if chat is None:
            chat = Chat(
                title=_derive_chat_title(stored_user_text),
                model=payload.model,
                system_prompt=payload.system_prompt,
            )
            db.add(chat)
            db.commit()
            db.refresh(chat)
        elif chat.title == "Neuer Chat" and len(chat.messages) == 0:
            chat.title = _derive_chat_title(stored_user_text)
            db.commit()

        chat_id_for_cloud = chat.id
        chat_title_for_cloud = chat.title
        custom_sys_prompt = chat.system_prompt or payload.system_prompt
        history_turns = [
            ChatHistoryTurn(role="user" if m.role == "user" else "model", content=m.content)
            for m in chat.messages
        ]

    # API-Key vor Öffnen des Streams prüfen, damit fehlender Key sofort klaren HTTP-400 liefert
    try:
        client, sys_instruction = get_client_and_system_prompt(
            db, custom_sys_prompt, memory_query=user_text
        )
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc

    def event_generator() -> Iterator[str]:
        if chat_id_for_cloud:
            meta_event = {
                "type": "session",
                "chat_id": chat_id_for_cloud,
                "chat_title": chat_title_for_cloud,
            }
            yield f"data: {json.dumps(meta_event, ensure_ascii=False)}\n\n"

        for item in stream_chat_completion(
            client=client,
            sys_instruction=sys_instruction,
            model=payload.model,
            history=history_turns,
            user_message=user_text,
            attachments=payload.attachments,
        ):
            if item["type"] == "delta":
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
            elif item["type"] == "calendar_updated":
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
            elif item["type"] == "email_draft_created":
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
            elif item["type"] == "error":
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
                return
            elif item["type"] == "done":
                in_tok = int(item["input_tokens"])
                out_tok = int(item["output_tokens"])
                full_text = str(item["full_text"])

                with SessionLocal() as stream_db:
                    # Token-Verbrauch wird IMMER für den API-Kosten-Monitor geloggt
                    cost_eur = log_api_usage(
                        stream_db,
                        model=payload.model,
                        storage_mode=payload.storage_mode,
                        input_tokens=in_tok,
                        output_tokens=out_tok,
                    )

                    user_msg_id: str | None = None
                    assistant_msg_id: str | None = None

                    # Nachrichteninhalt NUR im Cloud-Modus in SQLite speichern!
                    if payload.storage_mode == "cloud" and chat_id_for_cloud:
                        cloud_chat = (
                            stream_db.query(Chat).filter(Chat.id == chat_id_for_cloud).first()
                        )
                        if cloud_chat is not None:
                            cloud_chat.model = payload.model
                            cloud_chat.updated_at = datetime.now(timezone.utc)
                            u_msg = Message(
                                chat_id=cloud_chat.id,
                                role="user",
                                content=stored_user_text,
                                model=payload.model,
                                input_tokens=in_tok,
                                output_tokens=0,
                            )
                            a_msg = Message(
                                chat_id=cloud_chat.id,
                                role="model",
                                content=full_text,
                                model=payload.model,
                                input_tokens=0,
                                output_tokens=out_tok,
                            )
                            stream_db.add(u_msg)
                            stream_db.add(a_msg)
                            stream_db.commit()
                            stream_db.refresh(u_msg)
                            stream_db.refresh(a_msg)
                            touch_auto_sync(stream_db)
                            user_msg_id = u_msg.id
                            assistant_msg_id = a_msg.id

                if payload.storage_mode != "incognito" and user_text:
                    schedule_memory_extraction(user_text, full_text, source="auto_chat")

                done_payload = {
                    "type": "done",
                    "chat_id": chat_id_for_cloud,
                    "chat_title": chat_title_for_cloud,
                    "user_message_id": user_msg_id,
                    "assistant_message_id": assistant_msg_id,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                    "total_tokens": in_tok + out_tok,
                    "estimated_cost_eur": cost_eur,
                    "calendar_updated": bool(item.get("calendar_updated", False)),
                }
                yield f"data: {json.dumps(done_payload, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
