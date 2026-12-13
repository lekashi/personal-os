from __future__ import annotations

from collections.abc import Generator
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import (
    BACKUP_DIR,
    COURSES_DIR,
    DATABASE_PATH,
    SESSIONS_DIR,
    SUBMISSIONS_DIR,
    SYNC_EXPORT_DIR,
)

# Alle persistenten Datenverzeichnisse unter /app/data beim Start sicherstellen
for directory in (
    DATABASE_PATH.parent,
    BACKUP_DIR,
    COURSES_DIR,
    SESSIONS_DIR,
    SUBMISSIONS_DIR,
    SYNC_EXPORT_DIR,
):
    directory.mkdir(parents=True, exist_ok=True)

SQLALCHEMY_DATABASE_URL = f"sqlite:///{DATABASE_PATH.as_posix()}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False, "timeout": 30},
    pool_pre_ping=True,
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA synchronous=NORMAL;")
    cursor.execute("PRAGMA foreign_keys=ON;")
    cursor.execute("PRAGMA busy_timeout=10000;")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    from . import models  # noqa: F401
    from .migrations import run_schema_migrations

    Base.metadata.create_all(bind=engine)
    run_schema_migrations(engine)
