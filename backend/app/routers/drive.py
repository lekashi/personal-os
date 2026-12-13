from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..schemas import (
    DriveAuthCodeExchangeRequest,
    DriveStatusOut,
    DriveSyncReportOut,
    DriveTokenRegisterRequest,
)
from ..services.drive_service import (
    DriveServiceError,
    build_oauth_authorization_url,
    disconnect_drive_session,
    exchange_oauth_code,
    get_drive_status,
    register_browser_access_token,
    sync_with_google_drive,
)

router = APIRouter(prefix="/api/drive", tags=["Google Drive Sync"])


@router.get("/status", response_model=DriveStatusOut)
def read_drive_status(db: Session = Depends(get_db)) -> DriveStatusOut:
    return get_drive_status(db)


@router.post("/session", response_model=DriveStatusOut)
async def save_drive_browser_session(
    payload: DriveTokenRegisterRequest,
    db: Session = Depends(get_db),
) -> DriveStatusOut:
    try:
        return await register_browser_access_token(
            db=db,
            access_token=payload.access_token,
            expires_in=payload.expires_in,
            user_email=payload.user_email,
        )
    except DriveServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail={"message": exc.message}) from exc


@router.get("/oauth/url")
def get_drive_oauth_url(
    redirect_uri: str = Query(..., description="OAuth Redirect URI"),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    try:
        url = build_oauth_authorization_url(db, redirect_uri=redirect_uri)
        return {"url": url}
    except DriveServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail={"message": exc.message}) from exc


@router.post("/oauth/exchange", response_model=DriveStatusOut)
async def post_drive_oauth_exchange(
    payload: DriveAuthCodeExchangeRequest,
    db: Session = Depends(get_db),
) -> DriveStatusOut:
    try:
        return await exchange_oauth_code(db, code=payload.code, redirect_uri=payload.redirect_uri)
    except DriveServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail={"message": exc.message}) from exc


@router.post("/disconnect", response_model=DriveStatusOut)
def post_drive_disconnect(db: Session = Depends(get_db)) -> DriveStatusOut:
    return disconnect_drive_session(db)


@router.post("/sync", response_model=DriveSyncReportOut)
async def trigger_drive_sync_endpoint(db: Session = Depends(get_db)) -> DriveSyncReportOut:
    try:
        return await sync_with_google_drive(db)
    except DriveServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail={"message": exc.message}) from exc
