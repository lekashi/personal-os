from __future__ import annotations

from typing import Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..schemas import SettingsResponse, SettingsUpdateRequest
from ..services.gemini_service import GeminiServiceError, verify_gemini_connection
from ..services.settings_service import build_settings_response, update_settings

router = APIRouter(prefix="/api/settings", tags=["Settings"])


class GeminiTestRequest(BaseModel):
    api_key: str | None = None


@router.get("", response_model=SettingsResponse)
def read_settings(db: Session = Depends(get_db)) -> SettingsResponse:
    return build_settings_response(db)


@router.put("", response_model=SettingsResponse)
def write_settings(payload: SettingsUpdateRequest, db: Session = Depends(get_db)) -> SettingsResponse:
    return update_settings(db, payload)


@router.post("/test-gemini")
def test_gemini_key(
    payload: GeminiTestRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        candidate = payload.api_key if payload else None
        return verify_gemini_connection(db, test_key=candidate)
    except GeminiServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
