"""Optional SMTP transactional email helper for password reset and email verification."""

import asyncio
from email.message import EmailMessage
import logging
import smtplib
from typing import Any

from app.core.config import get_settings

logger = logging.getLogger(__name__)


def is_email_configured() -> bool:
    settings = get_settings()
    return bool(settings.SMTP_HOST.strip() and settings.EMAIL_FROM.strip())


def _send_smtp_sync(to_email: str, subject: str, body: str) -> None:
    settings = get_settings()
    msg = EmailMessage()
    msg["From"] = settings.EMAIL_FROM.strip()
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)

    with smtplib.SMTP(settings.SMTP_HOST.strip(), settings.SMTP_PORT, timeout=10) as client:
        if settings.SMTP_USE_TLS:
            client.starttls()
        if settings.SMTP_USER.strip():
            client.login(settings.SMTP_USER.strip(), settings.SMTP_PASSWORD)
        client.send_message(msg)


async def send_transactional_email(to_email: str, subject: str, body: str) -> dict[str, Any]:
    """Send an email if SMTP credentials are configured; otherwise report missing configuration honestly."""
    if not is_email_configured():
        return {
            "configured": False,
            "sent": False,
            "detail": "Email delivery provider is not configured (set SMTP_HOST and EMAIL_FROM in backend .env).",
        }
    try:
        await asyncio.to_thread(_send_smtp_sync, to_email, subject, body)
        return {
            "configured": True,
            "sent": True,
            "detail": "Email dispatched successfully.",
        }
    except Exception as exc:
        logger.warning("SMTP dispatch failed for %s: %s", to_email, exc)
        return {
            "configured": True,
            "sent": False,
            "detail": f"Email delivery failed: {exc}",
        }
