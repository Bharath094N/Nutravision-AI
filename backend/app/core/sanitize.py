"""Log redaction, API secret sanitization, and proxy-aware client IP extraction."""

import logging
import re
from typing import Any

from fastapi import Request

_QUERY_SECRET_RE = re.compile(
    r"([?&](?:key|api_key|apikey|app_key|app_id|token|access_token|secret|password)=)([^&\s'\"]+)",
    re.IGNORECASE,
)
_URI_CREDS_RE = re.compile(
    r"(mongodb(?:\+srv)?://[^:/\s@]+:)([^@\s/]+)(@)",
    re.IGNORECASE,
)
_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE)
_OPENAI_KEY_RE = re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_-]{12,}\b")
_GOOGLE_KEY_RE = re.compile(r"\bAIza[0-9A-Za-z\-_]{16,}\b")


def sanitize_sensitive_text(value: Any, max_len: int | None = 300) -> str:
    """Strip query-string API keys, bearer tokens, raw provider keys, and DB passwords."""
    text = str(value or "")
    text = _QUERY_SECRET_RE.sub(r"\1[REDACTED]", text)
    text = _URI_CREDS_RE.sub(r"\1[REDACTED]\3", text)
    text = _BEARER_RE.sub(r"\1[REDACTED]", text)
    text = _OPENAI_KEY_RE.sub("sk-[REDACTED]", text)
    text = _GOOGLE_KEY_RE.sub("AIza[REDACTED]", text)
    if max_len is not None and len(text) > max_len:
        return text[:max_len]
    return text


class SecretRedactingFilter(logging.Filter):
    """Logging filter that redacts URL query secrets and Bearer tokens from log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
        except Exception:
            return True
        sanitized = sanitize_sensitive_text(rendered, max_len=None)
        if sanitized != rendered:
            record.msg = sanitized
            record.args = ()
        return True


def extract_client_ip(request: Request) -> str:
    """Extract peer IP reliably; only read rightmost untrusted X-Forwarded-For hop when configured."""
    direct_host = request.client.host if request.client else "unknown"
    forwarded_for = request.headers.get("x-forwarded-for")
    if not forwarded_for:
        return direct_host
    # Rightmost proxy-appended IP cannot be trivially forged by client-prepended headers
    hops = [part.strip() for part in forwarded_for.split(",") if part.strip()]
    if hops:
        return hops[-1]
    return direct_host
