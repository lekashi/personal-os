from __future__ import annotations

import asyncio
import email
import imaplib
import logging
import re
import smtplib
import socket
import ssl
import traceback
from datetime import datetime, timezone
from email.header import decode_header
from email.message import EmailMessage
from email.utils import parsedate_to_datetime
from typing import Any

import certifi
from google import genai
from google.genai import types
from sqlalchemy.orm import Session

from ..config import DEFAULT_GEMINI_MODEL
from ..database import SessionLocal
from ..models import EmailNotification
from .settings_service import get_raw_settings_map, resolve_gemini_api_key

logger = logging.getLogger("personal_os.email")


def _decode_mime_header(raw_val: str | None) -> str:
    if not raw_val:
        return ""
    parts = decode_header(raw_val)
    decoded: list[str] = []
    for chunk, charset in parts:
        if isinstance(chunk, bytes):
            decoded.append(chunk.decode(charset or "utf-8", errors="replace"))
        else:
            decoded.append(str(chunk))
    return "".join(decoded).strip()


def _extract_plain_body(msg: email.message.Message) -> str:
    if msg.is_multipart():
        for part in msg.walk():
            ctype = (part.get_content_type() or "").lower()
            disp = str(part.get("Content-Disposition") or "").lower()
            if ctype == "text/plain" and "attachment" not in disp:
                payload = part.get_payload(decode=True)
                if payload:
                    charset = part.get_content_charset() or "utf-8"
                    return payload.decode(charset, errors="replace").strip()
        return ""
    payload = msg.get_payload(decode=True)
    if payload:
        charset = msg.get_content_charset() or "utf-8"
        return payload.decode(charset, errors="replace").strip()
    return str(msg.get_payload() or "").strip()


def get_gmail_credentials(db: Session) -> tuple[str, str]:
    raw = get_raw_settings_map(db)
    addr = raw.get("atlas_gmail_address", "").strip()
    pw = raw.get("atlas_gmail_app_password", "").replace(" ", "").strip()
    return addr, pw


def _ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context(cafile=certifi.where())


class _IPv4SMTP(smtplib.SMTP):
    """Erzwingt IPv4 (AF_INET) in Docker-Bridge-Netzwerken ohne IPv6-Routing."""

    def _get_socket(self, host: str, port: int, timeout: float) -> socket.socket:
        infos = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)
        last_err: Exception | None = None
        for family, socktype, proto, _, sockaddr in infos:
            sock = None
            try:
                sock = socket.socket(family, socktype, proto)
                sock.settimeout(timeout)
                sock.connect(sockaddr)
                return sock
            except Exception as exc:
                last_err = exc
                if sock is not None:
                    sock.close()
        raise last_err or OSError(f"Keine IPv4-Verbindung zu {host}:{port}")


class _IPv4SMTP_SSL(smtplib.SMTP_SSL):
    """Erzwingt IPv4 (AF_INET) mit korrektem SNI-Hostname für Port 465."""

    def _get_socket(self, host: str, port: int, timeout: float) -> socket.socket:
        infos = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)
        last_err: Exception | None = None
        for family, socktype, proto, _, sockaddr in infos:
            sock = None
            try:
                sock = socket.socket(family, socktype, proto)
                sock.settimeout(timeout)
                sock.connect(sockaddr)
                return self.context.wrap_socket(sock, server_hostname=host)
            except Exception as exc:
                last_err = exc
                if sock is not None:
                    sock.close()
        raise last_err or OSError(f"Keine IPv4-SSL-Verbindung zu {host}:{port}")


def _connect_gmail_smtp(addr: str, pw: str, timeout: int = 15) -> smtplib.SMTP:
    """
    1. Primär: IPv4 Port 587 mit ehlo() -> starttls() -> ehlo() -> login().
    2. Fallback: IPv4 Port 465 direkt über SMTP_SSL -> ehlo() -> login().
    """
    clean_addr = addr.strip()
    clean_pw = pw.replace(" ", "").strip()
    ctx = _ssl_context()
    last_exc: Exception | None = None

    try:
        smtp = _IPv4SMTP("smtp.gmail.com", 587, timeout=timeout)
        smtp.ehlo()
        smtp.starttls(context=ctx)
        smtp.ehlo()
        smtp.login(clean_addr, clean_pw)
        return smtp
    except Exception as exc:
        last_exc = exc

    try:
        smtp_ssl = _IPv4SMTP_SSL("smtp.gmail.com", 465, timeout=timeout, context=ctx)
        smtp_ssl.ehlo()
        smtp_ssl.login(clean_addr, clean_pw)
        return smtp_ssl
    except Exception as exc:
        last_exc = exc

    raise last_exc or RuntimeError("SMTP-Verbindung fehlgeschlagen.")


def send_gmail_smtp(
    db: Session,
    to: str,
    subject: str,
    body: str,
) -> dict[str, Any]:
    addr, pw = get_gmail_credentials(db)
    if not addr or not pw:
        return {
            "ok": False,
            "error": (
                "Atlas E-Mail-Konto (Gmail) ist noch nicht konfiguriert. "
                "Bitte trage Gmail-Adresse und 16-stelliges Google App-Passwort unter "
                "‚Einstellungen → Atlas E-Mail-Konto (Gmail)‘ ein."
            ),
        }

    recipient = (to or "").strip()
    if not recipient or "@" not in recipient:
        return {"ok": False, "error": f"Ungültige Empfänger-Adresse: {recipient}"}

    raw = get_raw_settings_map(db)
    ai_name = raw.get("ai_name") or "Atlas"

    msg = EmailMessage()
    msg["From"] = f"{ai_name} <{addr}>"
    msg["To"] = recipient
    msg["Subject"] = (subject or "Nachricht von Atlas").strip()
    msg.set_content((body or "").strip())

    try:
        with _connect_gmail_smtp(addr, pw, timeout=20) as smtp:
            smtp.send_message(msg)
    except Exception as exc:
        return {"ok": False, "error": f"SMTP-Versand fehlgeschlagen: {exc}"}

    return {
        "ok": True,
        "from": addr,
        "to": recipient,
        "subject": msg["Subject"],
        "body_preview": (body or "")[:240],
    }


def test_gmail_connection(
    db: Session,
    override_addr: str | None = None,
    override_pw: str | None = None,
) -> dict[str, Any]:
    stored_addr, stored_pw = get_gmail_credentials(db)
    addr = (override_addr or stored_addr).strip()
    pw = (override_pw or stored_pw).replace(" ", "").strip()

    if not addr or not pw:
        return {
            "ok": False,
            "message": "Bitte gib sowohl die Gmail-Adresse als auch das 16-stellige Google App-Passwort ein.",
        }

    # 1. SMTP_SSL Login testen (Port 465)
    try:
        with _connect_gmail_smtp(addr, pw, timeout=15):
            pass
    except Exception as exc:
        tb = traceback.format_exc()
        return {
            "ok": False,
            "message": f"SMTP-Anmeldung fehlgeschlagen: {exc}\n\nTraceback:\n{tb}",
        }

    # 2. IMAP Login testen (Port 993)
    unseen_count = 0
    try:
        with imaplib.IMAP4_SSL("imap.gmail.com", 993) as imap:
            imap.login(addr, pw)
            imap.select("INBOX")
            status, data = imap.search(None, "UNSEEN")
            if status == "OK" and data and data[0]:
                unseen_count = len(data[0].split())
    except Exception as exc:
        tb = traceback.format_exc()
        return {
            "ok": False,
            "message": f"IMAP-Posteingang fehlgeschlagen: {exc}\n\nTraceback:\n{tb}",
        }

    return {
        "ok": True,
        "email": addr,
        "unseen_count": unseen_count,
        "message": f"SMTP & IMAP erfolgreich verbunden ({addr}, {unseen_count} ungelesene E-Mail(s)).",
    }


def _summarize_email_with_gemini(
    db: Session,
    sender: str,
    subject: str,
    body_text: str,
) -> str:
    fallback = f"Neue E-Mail von {sender} zum Betreff ‚{subject}‘."
    api_key, _ = resolve_gemini_api_key(db)
    if not api_key:
        return fallback

    prompt = (
        "Fasse diese eingehende E-Mail in 1 bis 2 kurzen, klaren deutschen Sätzen zusammen "
        "(Kernaussage, z. B. ob eine Reservierung bestätigt oder abgelehnt wurde):\n"
        f"Absender: {sender}\n"
        f"Betreff: {subject}\n"
        f"Inhalt:\n{body_text[:4000]}"
    )
    try:
        client = genai.Client(api_key=api_key)
        resp = client.models.generate_content(
            model=DEFAULT_GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(temperature=0.2, max_output_tokens=160),
        )
        txt = (resp.text or "").strip()
        return txt or fallback
    except Exception:
        return fallback


def poll_gmail_inbox_once(db: Session) -> list[EmailNotification]:
    addr, pw = get_gmail_credentials(db)
    if not addr or not pw:
        return []

    created_items: list[EmailNotification] = []
    try:
        ctx = ssl.create_default_context()
        with imaplib.IMAP4_SSL("imap.gmail.com", 993, ssl_context=ctx) as imap:
            imap.login(addr, pw)
            imap.select("INBOX")
            status, data = imap.uid("search", None, "UNSEEN")
            if status != "OK" or not data or not data[0]:
                return []

            uids = data[0].split()[-10:]  # Maximal 10 neueste ungelesene pro Poll
            existing_uids = {
                row.imap_uid
                for row in db.query(EmailNotification.imap_uid)
                .filter(EmailNotification.imap_uid.in_([u.decode() for u in uids]))
                .all()
            }

            for uid_bytes in uids:
                uid_str = uid_bytes.decode(errors="ignore")
                if not uid_str or uid_str in existing_uids:
                    continue

                f_status, msg_data = imap.uid("fetch", uid_bytes, "(BODY.PEEK[])")
                if f_status != "OK" or not msg_data:
                    continue

                raw_bytes = None
                for part in msg_data:
                    if isinstance(part, tuple) and len(part) >= 2:
                        raw_bytes = part[1]
                        break
                if not raw_bytes:
                    continue

                parsed = email.message_from_bytes(raw_bytes)
                sender = _decode_mime_header(parsed.get("From")) or "Unbekannter Absender"
                subject = _decode_mime_header(parsed.get("Subject")) or "(Ohne Betreff)"
                body_text = _extract_plain_body(parsed)

                recv_dt = datetime.now(timezone.utc)
                raw_date = parsed.get("Date")
                if raw_date:
                    try:
                        dt = parsedate_to_datetime(raw_date)
                        if dt.tzinfo is None:
                            dt = dt.replace(tzinfo=timezone.utc)
                        recv_dt = dt.astimezone(timezone.utc)
                    except Exception:
                        pass

                summary = _summarize_email_with_gemini(db, sender, subject, body_text)
                item = EmailNotification(
                    imap_uid=uid_str,
                    sender=sender[:255],
                    subject=subject[:500],
                    snippet=body_text[:800],
                    summary=summary,
                    notified_ui=False,
                    announced_voice=False,
                    is_read=False,
                    received_at=recv_dt,
                )
                db.add(item)
                db.commit()
                db.refresh(item)
                created_items.append(item)
    except Exception as exc:
        logger.debug("IMAP-Polling Hinweis: %s", exc)

    return created_items


def _poll_inbox_sync() -> None:
    with SessionLocal() as db:
        poll_gmail_inbox_once(db)


async def gmail_imap_polling_scheduler(stop_event: asyncio.Event) -> None:
    """Asynchroner Hintergrund-Worker: Prüft alle 40 Sekunden auf neue Gmail-Nachrichten."""
    while not stop_event.is_set():
        try:
            await asyncio.to_thread(_poll_inbox_sync)
        except Exception as exc:
            logger.debug("Gmail-Polling Fehler: %s", exc)

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=40.0)
        except asyncio.TimeoutError:
            continue
