"""
PDF NEXUS - OCR API
Endpoints for scanned page detection, text recognition, and Searchable PDF generation.
All endpoints enforce strict per-document access token verification.
"""

import uuid
from typing import Optional
from fastapi import APIRouter, HTTPException, Header, Query, Depends
from app.core.config import settings
from app.core.database import get_db
from app.core.security import get_current_user_optional, verify_document_access
from app.schemas.pdf_schemas import OCRRequest
from app.services.ocr_service import detect_scanned_pages, perform_ocr

router = APIRouter(prefix="/pdf/ocr", tags=["OCR Engine"])


@router.post("")
def run_ocr_on_document(
    req: OCRRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """
    Executes OCR on document. Identifies text, supports English and Hindi,
    and produces a searchable PDF.
    """
    row = verify_document_access(req.document_id, x_doc_token, token, user_payload)
    doc_token = row.get("access_token") or ""

    src = settings.UPLOADS_PATH / row["stored_filename"]
    out_name = f"ocr_searchable_{uuid.uuid4().hex[:6]}_{row['filename']}"
    out_path = settings.EXPORTS_PATH / out_name

    try:
        res = perform_ocr(
            doc_path=src,
            output_path=out_path,
            languages=req.languages,
            make_searchable=req.make_searchable,
        )
        if req.make_searchable and out_path.exists():
            with get_db() as conn:
                conn.execute(
                    "INSERT INTO export_history (id, document_id, access_token, export_type, stored_filename, file_size) VALUES (?, ?, ?, 'ocr', ?, ?)",
                    (str(uuid.uuid4()), req.document_id, doc_token, out_name, out_path.stat().st_size),
                )
            res["download_url"] = f"/api/pdf/utils/download/{out_name}?token={doc_token}"
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"OCR processing failed: {str(e)}")


@router.get("/detect-scanned/{document_id}")
def check_if_scanned(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Quickly scans document pages to determine if any page is an image scan."""
    row = verify_document_access(document_id, x_doc_token, token, user_payload)
    src = settings.UPLOADS_PATH / row["stored_filename"]
    results = detect_scanned_pages(src)
    is_any_scanned = any(r["is_scanned"] for r in results)
    return {
        "success": True,
        "is_scanned_document": is_any_scanned,
        "page_details": results,
    }
