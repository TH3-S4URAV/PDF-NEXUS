"""
PDF NEXUS - Utilities API
Endpoints for conversions (Word, Excel, PPT, Images), Compress, Merge, Split, Protect, Watermark, and Page Numbering.
All endpoints enforce strict per-document access token verification.
"""

import uuid
import secrets
import zipfile
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, HTTPException, Header, Query, Depends
from fastapi.responses import FileResponse

from app.core.config import settings
from app.core.database import get_db
from app.core.security import safe_resolve_path, get_current_user_optional, verify_document_access
from app.schemas.pdf_schemas import (
    MergeRequest, SplitRequest, CompressRequest,
    ProtectRequest, UnlockRequest, WatermarkRequest, PageNumberRequest
)
from app.services.converter import (
    pdf_to_docx, pdf_to_excel, pdf_to_pptx, pdf_to_images,
    compress_pdf, merge_pdfs, split_pdf,
    protect_pdf, unlock_pdf, watermark_pdf, add_page_numbers
)

router = APIRouter(prefix="/pdf/utils", tags=["PDF Utilities"])


def get_authorized_file(
    doc_id: str,
    x_doc_token: Optional[str],
    token: Optional[str],
    user_payload: Optional[dict],
) -> tuple[Path, str, str]:
    row = verify_document_access(doc_id, x_doc_token, token, user_payload)
    p = settings.UPLOADS_PATH / row["stored_filename"]
    if not p.exists():
        raise HTTPException(status_code=404, detail="File missing.")
    return p, row["filename"], row.get("access_token") or ""


def register_export(doc_id: Optional[str], doc_token: str, export_type: str, out_name: str, out_path: Path) -> str:
    with get_db() as conn:
        conn.execute(
            "INSERT INTO export_history (id, document_id, access_token, export_type, stored_filename, file_size) VALUES (?, ?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), doc_id, doc_token, export_type, out_name, out_path.stat().st_size if out_path.exists() else 0),
        )
    return f"/api/pdf/utils/download/{out_name}?token={doc_token}"


@router.post("/compress")
def compress_document(
    req: CompressRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Compresses PDF document and returns authorized download link."""
    src, orig_name, doc_token = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    out_name = f"compressed_{uuid.uuid4().hex[:6]}_{orig_name}"
    out_path = settings.EXPORTS_PATH / out_name

    res = compress_pdf(src, out_path, level=req.level)
    res["download_url"] = register_export(req.document_id, doc_token, "compress", out_name, out_path)
    return res


@router.post("/merge")
def merge_documents(
    req: MergeRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Merges multiple authorized documents into one."""
    if len(req.document_ids) < 2:
        raise HTTPException(status_code=400, detail="At least 2 documents required to merge.")

    doc_paths = []
    for idx, d_id in enumerate(req.document_ids):
        t = req.tokens[idx] if (req.tokens and idx < len(req.tokens)) else (x_doc_token or token)
        p, _, _ = get_authorized_file(d_id, t, t, user_payload)
        doc_paths.append(p)

    merged_name = f"merged_{uuid.uuid4().hex[:8]}.pdf"
    out_path = settings.EXPORTS_PATH / merged_name
    res = merge_pdfs(doc_paths, out_path)
    merge_token = secrets.token_urlsafe(24)
    res["download_url"] = register_export(req.document_ids[0], merge_token, "merge", merged_name, out_path)
    return res


@router.post("/split")
def split_document(
    req: SplitRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Splits PDF by page ranges and bundles into a zip archive."""
    src, orig_name, doc_token = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    temp_dir = settings.EXPORTS_PATH / f"split_{uuid.uuid4().hex[:8]}"
    temp_dir.mkdir(parents=True, exist_ok=True)

    parts = split_pdf(src, temp_dir, req.page_ranges)

    zip_name = f"split_{uuid.uuid4().hex[:6]}_{Path(orig_name).stem}.zip"
    zip_path = settings.EXPORTS_PATH / zip_name
    with zipfile.ZipFile(zip_path, "w") as zf:
        for p in parts:
            zf.write(p, arcname=p.name)

    return {
        "success": True,
        "parts_count": len(parts),
        "download_url": register_export(req.document_id, doc_token, "split", zip_name, zip_path),
    }


@router.post("/convert/pdf-to-docx/{document_id}")
def convert_to_word(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Converts PDF to Microsoft Word .docx document."""
    src, orig_name, doc_token = get_authorized_file(document_id, x_doc_token, token, user_payload)
    stem = Path(orig_name).stem
    out_name = f"{stem}_{uuid.uuid4().hex[:6]}.docx"
    out_path = settings.EXPORTS_PATH / out_name

    try:
        pdf_to_docx(src, out_path)
        return {"success": True, "download_url": register_export(document_id, doc_token, "docx", out_name, out_path)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Word conversion failed: {str(e)}")


@router.post("/convert/pdf-to-excel/{document_id}")
def convert_to_excel(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Extracts tables from PDF into an Excel spreadsheet (.xlsx)."""
    src, orig_name, doc_token = get_authorized_file(document_id, x_doc_token, token, user_payload)
    stem = Path(orig_name).stem
    out_name = f"{stem}_{uuid.uuid4().hex[:6]}.xlsx"
    out_path = settings.EXPORTS_PATH / out_name

    try:
        pdf_to_excel(src, out_path)
        return {"success": True, "download_url": register_export(document_id, doc_token, "xlsx", out_name, out_path)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Excel conversion failed: {str(e)}")


@router.post("/convert/pdf-to-pptx/{document_id}")
def convert_to_pptx(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Converts PDF pages into PowerPoint slides (.pptx)."""
    src, orig_name, doc_token = get_authorized_file(document_id, x_doc_token, token, user_payload)
    stem = Path(orig_name).stem
    out_name = f"{stem}_{uuid.uuid4().hex[:6]}.pptx"
    out_path = settings.EXPORTS_PATH / out_name

    try:
        pdf_to_pptx(src, out_path)
        return {"success": True, "download_url": register_export(document_id, doc_token, "pptx", out_name, out_path)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"PowerPoint conversion failed: {str(e)}")


@router.post("/convert/pdf-to-images/{document_id}")
def convert_to_images(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Converts PDF pages into high-res PNG images bundled in a zip."""
    src, orig_name, doc_token = get_authorized_file(document_id, x_doc_token, token, user_payload)
    temp_dir = settings.EXPORTS_PATH / f"imgs_{uuid.uuid4().hex[:8]}"
    temp_dir.mkdir(parents=True, exist_ok=True)

    img_paths = pdf_to_images(src, temp_dir)
    zip_name = f"images_{uuid.uuid4().hex[:6]}_{Path(orig_name).stem}.zip"
    zip_path = settings.EXPORTS_PATH / zip_name
    with zipfile.ZipFile(zip_path, "w") as zf:
        for p in img_paths:
            zf.write(p, arcname=p.name)

    return {
        "success": True,
        "images_count": len(img_paths),
        "download_url": register_export(document_id, doc_token, "images", zip_name, zip_path),
    }


@router.post("/protect")
def protect_document(
    req: ProtectRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Encrypts document with password."""
    src, orig_name, doc_token = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    out_name = f"protected_{uuid.uuid4().hex[:6]}_{orig_name}"
    out_path = settings.EXPORTS_PATH / out_name

    res = protect_pdf(src, out_path, req.password)
    res["download_url"] = register_export(req.document_id, doc_token, "protect", out_name, out_path)
    return res


@router.post("/unlock")
def unlock_document(
    req: UnlockRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Decrypts document."""
    src, orig_name, doc_token = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    out_name = f"unlocked_{uuid.uuid4().hex[:6]}_{orig_name}"
    out_path = settings.EXPORTS_PATH / out_name

    try:
        res = unlock_pdf(src, out_path, req.password)
        res["download_url"] = register_export(req.document_id, doc_token, "unlock", out_name, out_path)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/watermark")
def watermark_document(
    req: WatermarkRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Stamps semi-transparent watermark across all pages."""
    src, orig_name, doc_token = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    out_name = f"watermarked_{uuid.uuid4().hex[:6]}_{orig_name}"
    out_path = settings.EXPORTS_PATH / out_name

    res = watermark_pdf(src, out_path, req.text, req.font_size, req.opacity, req.rotation, req.color)
    res["download_url"] = register_export(req.document_id, doc_token, "watermark", out_name, out_path)
    return res


@router.post("/page-numbers")
def page_numbers_document(
    req: PageNumberRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Adds styled page numbers across all pages."""
    src, orig_name, doc_token = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    out_name = f"numbered_{uuid.uuid4().hex[:6]}_{orig_name}"
    out_path = settings.EXPORTS_PATH / out_name

    res = add_page_numbers(src, out_path, req.position, req.start_number, req.format_template)
    res["download_url"] = register_export(req.document_id, doc_token, "page_numbers", out_name, out_path)
    return res


@router.get("/download/{filename}")
def download_utility_export(
    filename: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
):
    """Serves generated utility output safely after validating export ownership token."""
    file_path = safe_resolve_path(settings.EXPORTS_PATH, filename)
    provided_token = x_doc_token or token

    with get_db() as conn:
        exp_row = conn.execute(
            "SELECT access_token FROM export_history WHERE stored_filename = ?",
            (file_path.name,),
        ).fetchone()

    if not exp_row:
        raise HTTPException(status_code=404, detail="Exported file not found or already purged.")

    expected_token = exp_row["access_token"]
    if expected_token and (not provided_token or not secrets.compare_digest(expected_token, provided_token)):
        raise HTTPException(status_code=403, detail="Access denied: invalid download token.")

    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Exported file not found on disk.")
    return FileResponse(path=str(file_path), filename=file_path.name, headers={"Cache-Control": "no-store"})
