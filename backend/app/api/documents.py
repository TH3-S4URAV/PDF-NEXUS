"""
PDF NEXUS - Documents API
Uploads, deep page inspection, PDF streaming, thumbnails, strict per-document
token isolation, and immediate ephemeral purging.
"""

import uuid
import secrets
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, UploadFile, File, HTTPException, Depends, Response, Header, Query
from fastapi.responses import FileResponse

from app.core.config import settings
from app.core.database import get_db, purge_document_completely, cleanup_expired_documents
from app.core.security import get_current_user_optional, verify_document_access
from app.services.text_inspector import inspect_document, render_page_thumbnail

router = APIRouter(prefix="/documents", tags=["Documents"])


@router.post("/upload")
async def upload_document(
    file: UploadFile = File(...),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """
    Validates uploaded file, cleans expired guest artifacts, stores securely with
    a 256-bit per-document access_token, performs text/font inspection, and returns
    metadata + secret access_token solely to the uploading session.
    """
    cleanup_expired_documents(max_age_minutes=30)

    filename = Path(file.filename or "document.pdf").name
    ext = Path(filename).suffix.lower()
    if ext not in settings.ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format '{ext}'. Allowed: {list(settings.ALLOWED_EXTENSIONS)}",
        )

    doc_id = str(uuid.uuid4())
    doc_secret = secrets.token_urlsafe(32)
    stored_name = f"{doc_id}{ext}"
    dest_path = settings.UPLOADS_PATH / stored_name

    content = await file.read()
    if len(content) > settings.MAX_UPLOAD_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds maximum allowed size of 50MB.")

    if ext == ".pdf" and not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF file: Missing %PDF- signature.")

    with open(dest_path, "wb") as f:
        f.write(content)

    page_count = 1
    inspection_result = None
    if ext == ".pdf":
        try:
            inspection_result = inspect_document(dest_path, doc_id, filename)
            page_count = inspection_result.page_count
        except Exception:
            page_count = 1

    user_id = user_payload.get("sub") if user_payload else None

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO documents (id, user_id, access_token, filename, stored_filename, file_size, page_count)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (doc_id, user_id, doc_secret, filename, stored_name, len(content), page_count),
        )
        conn.execute(
            """
            INSERT INTO document_versions (id, document_id, version_num, stored_filename, description)
            VALUES (?, ?, 1, ?, 'Original Upload')
            """,
            (str(uuid.uuid4()), doc_id, stored_name),
        )

    return {
        "success": True,
        "document_id": doc_id,
        "access_token": doc_secret,
        "filename": filename,
        "page_count": page_count,
        "file_size": len(content),
        "metadata": inspection_result,
    }


@router.get("")
def list_documents(user_payload: Optional[dict] = Depends(get_current_user_optional)):
    """
    Privacy-first listing: Guest users NEVER see other users' uploaded documents.
    Returns [] unless authenticated with a valid account token.
    """
    user_id = user_payload.get("sub") if user_payload else None
    if not user_id:
        return []

    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, filename, file_size, page_count, created_at, updated_at FROM documents WHERE user_id = ? AND is_deleted = 0 ORDER BY created_at DESC LIMIT 30",
            (user_id,),
        ).fetchall()

    return [
        {
            "id": r["id"],
            "filename": r["filename"],
            "file_size": r["file_size"],
            "page_count": r["page_count"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


@router.get("/{document_id}")
def get_document(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Retrieves document metadata, page geometry, blocks, and fonts if authorized."""
    row = verify_document_access(document_id, x_doc_token, token, user_payload)
    file_path = settings.UPLOADS_PATH / row["stored_filename"]
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Document file missing on disk.")

    safe_doc = {
        "id": row["id"],
        "filename": row["filename"],
        "file_size": row["file_size"],
        "page_count": row["page_count"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }

    try:
        inspection = inspect_document(file_path, document_id, row["filename"])
        return {"success": True, "document": safe_doc, "inspection": inspection}
    except Exception as e:
        return {"success": True, "document": safe_doc, "inspection": None, "error": str(e)}


@router.get("/{document_id}/file")
def get_document_file(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Streams the raw PDF file for in-browser rendering via PDF.js if authorized."""
    row = verify_document_access(document_id, x_doc_token, token, user_payload)
    file_path = settings.UPLOADS_PATH / row["stored_filename"]
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Document file missing.")

    return FileResponse(
        path=str(file_path),
        media_type="application/pdf",
        filename=row["filename"],
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
    )


@router.get("/{document_id}/thumbnail/{page_num}")
def get_page_thumbnail(
    document_id: str,
    page_num: int,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Generates and returns a PNG thumbnail for the specified page if authorized."""
    row = verify_document_access(document_id, x_doc_token, token, user_payload)
    file_path = settings.UPLOADS_PATH / row["stored_filename"]
    try:
        png_bytes = render_page_thumbnail(file_path, page_num)
        return Response(
            content=png_bytes,
            media_type="image/png",
            headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate thumbnail: {str(e)}")


@router.delete("/{document_id}")
def delete_document(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Permanently purges document files, versions, exports, and database records."""
    verify_document_access(document_id, x_doc_token, token, user_payload)
    purge_document_completely(document_id)
    return {"success": True, "message": "Document and all temporary files permanently purged."}


@router.post("/{document_id}/purge")
def purge_document_beacon(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Beacon endpoint called automatically when a user closes the tab or exits the editor."""
    verify_document_access(document_id, x_doc_token, token, user_payload)
    purge_document_completely(document_id)
    return {"success": True, "purged": True}
