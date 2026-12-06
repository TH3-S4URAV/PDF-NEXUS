"""
PDF NEXUS - Database Engine
High-performance SQLite engine with WAL mode, foreign key support,
ephemeral document cleanup, and migration readiness for PostgreSQL.
"""

import sqlite3
import contextlib
from typing import Generator
from app.core.config import settings


def init_db():
    """Initializes tables and indexes for PDF NEXUS."""
    conn = get_db_connection()
    try:
        with conn:
            conn.executescript("""
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            -- Users
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                hashed_password TEXT NOT NULL,
                full_name TEXT,
                role TEXT DEFAULT 'user',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Documents
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                user_id TEXT,
                access_token TEXT,
                filename TEXT NOT NULL,
                stored_filename TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                page_count INTEGER DEFAULT 1,
                thumbnail_path TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                is_deleted INTEGER DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            );

            -- Document Versions
            CREATE TABLE IF NOT EXISTS document_versions (
                id TEXT PRIMARY KEY,
                document_id TEXT NOT NULL,
                version_num INTEGER NOT NULL,
                stored_filename TEXT NOT NULL,
                description TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
            );

            -- Editing Sessions
            CREATE TABLE IF NOT EXISTS editing_sessions (
                id TEXT PRIMARY KEY,
                document_id TEXT NOT NULL,
                user_id TEXT,
                active_page INTEGER DEFAULT 1,
                zoom_level REAL DEFAULT 1.0,
                edit_mode TEXT DEFAULT 'direct',
                last_active_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
            );

            -- Document Operations
            CREATE TABLE IF NOT EXISTS document_operations (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                operation_type TEXT NOT NULL,
                page_number INTEGER NOT NULL,
                data_json TEXT NOT NULL,
                applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (session_id) REFERENCES editing_sessions(id) ON DELETE CASCADE
            );

            -- User Signatures
            CREATE TABLE IF NOT EXISTS signatures (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                name TEXT NOT NULL,
                signature_data_url TEXT NOT NULL,
                is_cryptographic INTEGER DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            -- Export History
            CREATE TABLE IF NOT EXISTS export_history (
                id TEXT PRIMARY KEY,
                document_id TEXT,
                access_token TEXT,
                export_type TEXT NOT NULL,
                stored_filename TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);
            CREATE INDEX IF NOT EXISTS idx_doc_versions ON document_versions(document_id);
            CREATE INDEX IF NOT EXISTS idx_doc_ops ON document_operations(session_id);
            """)

            # Safe schema migrations for existing SQLite databases
            doc_cols = [r["name"] for r in conn.execute("PRAGMA table_info(documents)").fetchall()]
            if "access_token" not in doc_cols:
                conn.execute("ALTER TABLE documents ADD COLUMN access_token TEXT")

            exp_cols = [r["name"] for r in conn.execute("PRAGMA table_info(export_history)").fetchall()]
            if "access_token" not in exp_cols:
                conn.execute("ALTER TABLE export_history ADD COLUMN access_token TEXT")
    finally:
        conn.close()


def get_db_connection() -> sqlite3.Connection:
    """Returns a new SQLite connection with row_factory as Row."""
    conn = sqlite3.connect(str(settings.DATABASE_PATH), check_same_thread=False, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


@contextlib.contextmanager
def get_db() -> Generator[sqlite3.Connection, None, None]:
    """Context manager for DB transactions."""
    conn = get_db_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def purge_document_completely(document_id: str) -> None:
    """
    Physically removes a document, all its version files, exports,
    and database records so nothing remains saved on the server.
    """
    files_to_remove = set()
    with get_db() as conn:
        doc_row = conn.execute(
            "SELECT stored_filename FROM documents WHERE id = ?", (document_id,)
        ).fetchone()
        if doc_row and doc_row["stored_filename"]:
            files_to_remove.add(settings.UPLOADS_PATH / doc_row["stored_filename"])

        ver_rows = conn.execute(
            "SELECT stored_filename FROM document_versions WHERE document_id = ?",
            (document_id,),
        ).fetchall()
        for vr in ver_rows:
            if vr["stored_filename"]:
                files_to_remove.add(settings.UPLOADS_PATH / vr["stored_filename"])

        exp_rows = conn.execute(
            "SELECT stored_filename FROM export_history WHERE document_id = ?",
            (document_id,),
        ).fetchall()
        for er in exp_rows:
            if er["stored_filename"]:
                files_to_remove.add(settings.EXPORTS_PATH / er["stored_filename"])

        conn.execute("DELETE FROM export_history WHERE document_id = ?", (document_id,))
        conn.execute("DELETE FROM documents WHERE id = ?", (document_id,))

    for fpath in files_to_remove:
        try:
            if fpath.exists() and fpath.is_file():
                fpath.unlink()
        except Exception:
            pass


def cleanup_expired_documents(max_age_minutes: int = 30) -> int:
    """
    Automatically purges guest documents and stale exports older than max_age_minutes
    so temporary files never accumulate or leak across sessions.
    """
    import time

    with get_db() as conn:
        expired_docs = conn.execute(
            """
            SELECT id FROM documents
            WHERE user_id IS NULL
              AND datetime(updated_at) < datetime('now', ?)
            """,
            (f"-{max_age_minutes} minutes",),
        ).fetchall()

    purged = 0
    for row in expired_docs:
        purge_document_completely(row["id"])
        purged += 1

    # Also sweep orphaned files in uploads/ and exports/ older than max_age_minutes
    cutoff = time.time() - (max_age_minutes * 60)
    for folder in (settings.UPLOADS_PATH, settings.EXPORTS_PATH):
        if not folder.exists():
            continue
        for item in folder.iterdir():
            if item.name == ".gitkeep":
                continue
            try:
                if item.stat().st_mtime < cutoff:
                    if item.is_file():
                        item.unlink()
                    elif item.is_dir():
                        import shutil
                        shutil.rmtree(item, ignore_errors=True)
            except Exception:
                pass

    return purged
