"""
PDF NEXUS - Security Utilities
Bcrypt password hashing, JWT authorization, per-document token isolation,
and path traversal prevention.
"""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
import secrets
import bcrypt
import jwt
from fastapi import HTTPException, status, Header, Query
from app.core.config import settings
from app.core.database import get_db


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt."""
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a bcrypt hash."""
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT access token."""
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire, "iat": datetime.now(timezone.utc)})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_access_token(token: str) -> Optional[dict]:
    """Decode and validate a JWT access token."""
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except jwt.PyJWTError:
        return None


def get_current_user_optional(authorization: Optional[str] = Header(None)) -> Optional[dict]:
    """Extract user payload if Authorization bearer header is present, else None (guest mode)."""
    if not authorization or not authorization.startswith("Bearer "):
        return None
    token = authorization.split(" ")[1]
    return decode_access_token(token)


def safe_resolve_path(base_dir: Path, filename: str) -> Path:
    """
    Prevents path traversal attacks by resolving path and verifying that
    the target stays strictly within the intended directory.
    """
    clean_name = Path(filename).name
    target = (base_dir / clean_name).resolve()
    if not str(target).startswith(str(base_dir.resolve())):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid filename: path traversal attempted.",
        )
    return target


def verify_document_access(
    document_id: str,
    x_doc_token: Optional[str] = None,
    token: Optional[str] = None,
    user_payload: Optional[dict] = None,
) -> dict:
    """
    Enforces strict per-document isolation:
    Every document carries a 256-bit secret access_token generated at upload time.
    Requests without a matching token (via X-Doc-Token header or ?token= query param)
    or matching authenticated owner are rejected with 403 Forbidden.
    """
    provided_token = x_doc_token or token
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM documents WHERE id = ? AND is_deleted = 0",
            (document_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Document not found or already purged.")

        stored_token = row["access_token"]
        owner_id = row["user_id"]
        caller_id = user_payload.get("sub") if user_payload else None

        is_owner = bool(owner_id and caller_id and owner_id == caller_id)
        has_valid_token = bool(
            stored_token and provided_token and secrets.compare_digest(stored_token, provided_token)
        )

        if not (is_owner or has_valid_token):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: invalid or missing document access token.",
            )

        # Refresh activity timestamp while user is actively editing
        conn.execute(
            "UPDATE documents SET updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (document_id,),
        )
        return dict(row)
