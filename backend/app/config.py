from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

REPO_ROOT = Path(__file__).resolve().parents[2]

DATABASE_PATH = Path(
    os.getenv("DATABASE_PATH", str(REPO_ROOT / "data" / "personal_os.db"))
).resolve()

DATA_DIR = DATABASE_PATH.parent

BACKUP_DIR = Path(
    os.getenv("BACKUP_DIR", str(DATA_DIR / "backups"))
).resolve()

# Serverseitiger Secret-Speicher AUSSERHALB von ./data/ und ./data/backups/ (kein Backup, kein Drive-Sync, kein Git)
SECRETS_DIR = Path(
    os.getenv("SECRETS_DIR", str(REPO_ROOT / "secrets"))
).resolve()
SECRETS_ENV_FILE = (SECRETS_DIR / "atlas_secrets.env").resolve()

STUDY_DIR = (DATA_DIR / "study").resolve()
COURSES_DIR = (STUDY_DIR / "courses").resolve()
SESSIONS_DIR = (STUDY_DIR / "sessions").resolve()
SUBMISSIONS_DIR = (STUDY_DIR / "submissions").resolve()
SYNC_EXPORT_DIR = (DATA_DIR / "sync").resolve()

APP_TIMEZONE_NAME = os.getenv("TZ", "Europe/Berlin")
try:
    APP_TZ = ZoneInfo(APP_TIMEZONE_NAME)
except Exception:
    APP_TZ = ZoneInfo("UTC")

ENV_GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
ENV_ATLAS_SECRET_KEY = os.getenv("ATLAS_SECRET_KEY", "").strip()
ENV_ATLAS_GMAIL_ADDRESS = os.getenv("ATLAS_GMAIL_ADDRESS", "").strip()
ENV_ATLAS_GMAIL_APP_PASSWORD = os.getenv("ATLAS_GMAIL_APP_PASSWORD", "").strip()
ENV_GDRIVE_CLIENT_SECRET = os.getenv("GDRIVE_CLIENT_SECRET", "").strip()

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"

# Offizielle Gemini Live API Modelle (Prioritätsreihenfolge für Echtzeit-Voice-Agent)
GEMINI_LIVE_MODELS: list[str] = [
    "gemini-4-live",
    "gemini-3.8-live",
    "gemini-2.5-flash-native-audio-preview-12-2025",
    "gemini-2.0-flash-live-001",
]

# Offizielle Google Gemini 3.5 API-Modelle inkl. geschätzter Preise in EUR pro 1 Mio. Tokens
GEMINI_MODELS: list[dict[str, Any]] = [
    {
        "id": "gemini-3.5-flash-lite",
        "label": "Gemini 3.5 Flash-Lite",
        "badge": "Standard · Ultra-Schnell & Günstig",
        "description": "Minimale Latenz und geringste Token-Kosten – ideal als schnelles Standard-Modell.",
        "input_eur_per_1m": 0.092,
        "output_eur_per_1m": 0.37,
    },
    {
        "id": "gemini-3.5-flash",
        "label": "Gemini 3.5 Flash",
        "badge": "Schnell & Smart",
        "description": "Optimale Balance aus Geschwindigkeit, Qualität und niedrigen Kosten für den Alltag.",
        "input_eur_per_1m": 0.28,
        "output_eur_per_1m": 2.30,
    },
    {
        "id": "gemini-3.5-pro",
        "label": "Gemini 3.5 Pro",
        "badge": "Deep Reasoning",
        "description": "Maximale Intelligenz für komplexe Analysen, Architektur, Mathematik & Studium.",
        "input_eur_per_1m": 1.15,
        "output_eur_per_1m": 9.20,
    },
]

MODEL_PRICING_MAP: dict[str, tuple[float, float]] = {
    **{
        m["id"]: (float(m["input_eur_per_1m"]), float(m["output_eur_per_1m"]))
        for m in GEMINI_MODELS
    },
    "gemini-4-live": (0.65, 2.60),
    "gemini-3.8-live": (0.65, 2.60),
}

SUPPORTED_GEMINI_MODEL_IDS: set[str] = {m["id"] for m in GEMINI_MODELS}


def normalize_gemini_model(model: str | None) -> str:
    """Ersetzt veraltete Gemini-2.0/2.5-Modellnamen automatisch durch das neue Standard-Modell."""
    cleaned = (model or "").strip()
    if not cleaned or cleaned.startswith(("gemini-2.0-", "gemini-2.5-")):
        return DEFAULT_GEMINI_MODEL
    return cleaned


def estimate_cost_eur(model: str, input_tokens: int, output_tokens: int) -> float:
    """Berechnet die geschätzten API-Kosten einer Anfrage in Euro."""
    in_rate, out_rate = MODEL_PRICING_MAP.get(model, (0.092, 0.37))
    cost = (max(0, input_tokens) / 1_000_000.0) * in_rate + (
        max(0, output_tokens) / 1_000_000.0
    ) * out_rate
    return round(cost, 8)
