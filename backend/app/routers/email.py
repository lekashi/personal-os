from __future__ import annotations

from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import EmailDraft, EmailNotification
from ..schemas import (
    EmailDraftApproveRequest,
    EmailDraftOut,
    EmailNotificationOut,
    EmailReplyRequest,
    EmailTestRequest,
)
from ..services.email_service import (
    approve_and_send_email_draft,
    poll_gmail_inbox_once,
    reject_email_draft,
    send_gmail_smtp,
    test_gmail_connection,
)

router = APIRouter(prefix="/api/email", tags=["Atlas Gmail & Benachrichtigungen"])


@router.post("/test")
def post_test_gmail(
    payload: EmailTestRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    res = test_gmail_connection(
        db,
        override_addr=payload.gmail_address if payload else None,
        override_pw=payload.app_password if payload else None,
    )
    if not res.get("ok"):
        raise HTTPException(
            status_code=400,
            detail={
                "message": res.get("message"),
                "pw_length": res.get("pw_length"),
                "pw_is_ascii": res.get("pw_is_ascii"),
                "port_errors": res.get("port_errors"),
            },
        )
    return res


@router.get("/drafts", response_model=list[EmailDraftOut])
def list_email_drafts(
    status: str | None = Query(default="pending_approval"),
    db: Session = Depends(get_db),
) -> list[EmailDraftOut]:
    query = db.query(EmailDraft)
    if status and status != "all":
        query = query.filter(EmailDraft.status == status)
    rows = query.order_by(EmailDraft.created_at.desc()).limit(20).all()
    return [EmailDraftOut.model_validate(r) for r in rows]


@router.post("/drafts/{draft_id}/approve")
def post_approve_email_draft(
    draft_id: str,
    payload: EmailDraftApproveRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Human-in-the-Loop Freigabe: Sendet einen wartenden E-Mail-Entwurf erst nach Bestätigung."""
    res = approve_and_send_email_draft(
        db,
        draft_id=draft_id,
        override_to=payload.to_address if payload else None,
        override_subject=payload.subject if payload else None,
        override_body=payload.body if payload else None,
    )
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail={"message": res.get("error")})
    return res


@router.post("/drafts/{draft_id}/reject")
def post_reject_email_draft(
    draft_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    res = reject_email_draft(db, draft_id=draft_id)
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail={"message": res.get("error")})
    return res


@router.get("/unread", response_model=list[EmailNotificationOut])
def get_unread_email_notifications(
    include_recent: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[EmailNotificationOut]:
    if include_recent:
        rows = (
            db.query(EmailNotification)
            .order_by(EmailNotification.received_at.desc())
            .limit(20)
            .all()
        )
    else:
        rows = (
            db.query(EmailNotification)
            .filter(
                (EmailNotification.notified_ui.is_(False))
                | (EmailNotification.announced_voice.is_(False))
            )
            .order_by(EmailNotification.received_at.desc())
            .limit(10)
            .all()
        )
    return [EmailNotificationOut.model_validate(r) for r in rows]


@router.post("/poll", response_model=list[EmailNotificationOut])
def trigger_manual_email_poll(db: Session = Depends(get_db)) -> list[EmailNotificationOut]:
    items = poll_gmail_inbox_once(db)
    return [EmailNotificationOut.model_validate(i) for i in items]


@router.post("/reply")
def post_send_email_reply(
    payload: EmailReplyRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    res = send_gmail_smtp(db, to=payload.to, subject=payload.subject, body=payload.body)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail={"message": res.get("error")})
    return res


@router.post("/{email_id}/mark-ui-notified", response_model=EmailNotificationOut)
def mark_email_ui_notified(
    email_id: str,
    db: Session = Depends(get_db),
) -> EmailNotificationOut:
    item = db.query(EmailNotification).filter(EmailNotification.id == email_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="E-Mail-Benachrichtigung nicht gefunden.")
    item.notified_ui = True
    db.commit()
    db.refresh(item)
    return EmailNotificationOut.model_validate(item)


@router.post("/{email_id}/mark-voice-announced", response_model=EmailNotificationOut)
def mark_email_voice_announced(
    email_id: str,
    db: Session = Depends(get_db),
) -> EmailNotificationOut:
    item = db.query(EmailNotification).filter(EmailNotification.id == email_id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="E-Mail-Benachrichtigung nicht gefunden.")
    item.announced_voice = True
    db.commit()
    db.refresh(item)
    return EmailNotificationOut.model_validate(item)
