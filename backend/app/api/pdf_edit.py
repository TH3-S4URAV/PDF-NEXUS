"""
PDF NEXUS - PDF Editing API
Endpoints for Direct Edit, Overlay Redaction, Text Addition, Find & Replace,
Images, Annotations, Signatures, Page Management, Undo/Redo, and Export.
All endpoints enforce strict per-document access token verification.
"""

import uuid
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, HTTPException, Header, Query, Depends
from fastapi.responses import FileResponse

from app.core.config import settings
from app.core.database import get_db
from app.core.security import get_current_user_optional, verify_document_access
from app.schemas.pdf_schemas import (
    EditTextRequest, AddTextRequest, ImageOperationRequest,
    AnnotationRequest, SignatureRequest, PageManagementRequest, FindReplaceRequest
)
from app.services.direct_text_editor import direct_edit_text
from app.services.overlay_editor import overlay_edit_text
from app.services.font_matcher import match_standard_font, hex_to_rgb, clean_font_name, detect_font_style, color_to_hex
from app.services.image_manager import add_image_to_page, replace_existing_image, delete_image_from_page, decode_base64_image
from app.services.page_manager import rotate_page, delete_page, duplicate_page, reorder_pages, insert_blank_page, crop_page
from app.services.annotations_manager import add_annotation_to_page, apply_signature
from app.services.text_inspector import inspect_document
import pymupdf

router = APIRouter(prefix="/pdf", tags=["PDF Editing"])


def get_authorized_doc_file(
    document_id: str,
    x_doc_token: Optional[str],
    token: Optional[str],
    user_payload: Optional[dict],
) -> tuple[Path, str, str]:
    row = verify_document_access(document_id, x_doc_token, token, user_payload)
    file_path = settings.UPLOADS_PATH / row["stored_filename"]
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Document file missing.")
    return file_path, row["filename"], row.get("access_token") or ""


def prepare_new_version_path(document_id: str) -> tuple[str, str, Path]:
    """Allocates a version ID and filesystem path without mutating DB before success."""
    version_id = str(uuid.uuid4())
    new_filename = f"{document_id}_v_{version_id[:8]}.pdf"
    new_path = settings.UPLOADS_PATH / new_filename
    return version_id, new_filename, new_path


def commit_new_version(
    document_id: str,
    version_id: str,
    new_filename: str,
    description: str,
    page_count: Optional[int] = None,
) -> dict:
    """Commits a newly generated PDF version and prunes any redo tail after the current version."""
    with get_db() as conn:
        doc_row = conn.execute(
            "SELECT stored_filename FROM documents WHERE id = ?", (document_id,)
        ).fetchone()
        versions = conn.execute(
            "SELECT id, version_num, stored_filename FROM document_versions WHERE document_id = ? ORDER BY version_num ASC",
            (document_id,),
        ).fetchall()

        current_ver_num = 1
        if doc_row and versions:
            for v in versions:
                if v["stored_filename"] == doc_row["stored_filename"]:
                    current_ver_num = v["version_num"]
                    break
            conn.execute(
                "DELETE FROM document_versions WHERE document_id = ? AND version_num > ?",
                (document_id, current_ver_num),
            )
            next_ver = current_ver_num + 1
        else:
            next_ver = 1

        conn.execute(
            "INSERT INTO document_versions (id, document_id, version_num, stored_filename, description) VALUES (?, ?, ?, ?, ?)",
            (version_id, document_id, next_ver, new_filename, description),
        )
        if page_count is not None:
            conn.execute(
                "UPDATE documents SET stored_filename = ?, page_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (new_filename, page_count, document_id),
            )
        else:
            conn.execute(
                "UPDATE documents SET stored_filename = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (new_filename, document_id),
            )

    return {"can_undo": next_ver > 1, "can_redo": False, "version_num": next_ver}


@router.post("/edit-text")
def edit_existing_text(
    req: EditTextRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Core Feature: Edits existing PDF text via Direct Edit Mode (Mode A) or Overlay Mode (Mode B)."""
    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    try:
        if req.mode == "direct":
            result = direct_edit_text(
                doc_path=file_path,
                output_path=new_version_path,
                page_number=req.page_number,
                target_bbox=req.target_bbox,
                original_text=req.original_text,
                new_text=req.new_text,
                font_family=req.font_family,
                font_size=req.font_size,
                font_color=req.font_color,
                bold=req.bold,
                italic=req.italic,
                alignment=req.alignment,
            )
        else:
            result = overlay_edit_text(
                doc_path=file_path,
                output_path=new_version_path,
                page_number=req.page_number,
                target_bbox=req.target_bbox,
                original_text=req.original_text,
                new_text=req.new_text,
                font_family=req.font_family,
                font_size=req.font_size,
                font_color=req.font_color,
                bold=req.bold,
                italic=req.italic,
                alignment=req.alignment,
                background_color=req.background_color,
                apply_redaction=req.apply_redaction,
            )

        inspection = inspect_document(new_version_path, req.document_id, orig_name)
        ver_state = commit_new_version(
            req.document_id,
            version_id,
            new_filename,
            f"Edit Text: '{req.original_text[:40]}' -> '{req.new_text[:40]}'",
            page_count=inspection.page_count,
        )
        result["updated_inspection"] = inspection
        result.update(ver_state)
        return result

    except Exception as e:
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=f"Text editing failed: {str(e)}")


@router.post("/find-replace")
def find_and_replace(
    req: FindReplaceRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Finds all occurrences of text across the document or a page and replaces them."""
    if not req.find_text.strip():
        raise HTTPException(status_code=400, detail="Search text cannot be empty.")

    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    doc = pymupdf.open(file_path)
    replacements = 0
    try:
        target_pages = (
            [req.page_number - 1]
            if req.page_number is not None and 1 <= req.page_number <= len(doc)
            else list(range(len(doc)))
        )

        for pno in target_pages:
            page = doc[pno]
            quads = page.search_for(req.find_text, quads=True)
            if not quads:
                continue

            text_dict = page.get_text("dict")
            spans_flat = []
            for b in text_dict.get("blocks", []):
                if b.get("type") == 0:
                    for line in b.get("lines", []):
                        for s in line.get("spans", []):
                            spans_flat.append(s)

            rects_to_replace = []
            for q in quads:
                r = q.rect
                if req.match_case:
                    extracted = page.get_textbox(r).strip()
                    if req.find_text not in extracted:
                        continue
                matched_style = {
                    "font": "Helvetica",
                    "size": 11.0,
                    "color": (0.0, 0.0, 0.0),
                    "bold": False,
                    "italic": False,
                }
                for s in spans_flat:
                    s_rect = pymupdf.Rect(s["bbox"])
                    if s_rect.intersects(r):
                        is_b, is_i = detect_font_style(s.get("font", "Helvetica"), s.get("flags", 0))
                        matched_style = {
                            "font": clean_font_name(s.get("font", "Helvetica")),
                            "size": float(s.get("size", 11.0)),
                            "color": hex_to_rgb(color_to_hex(s.get("color", 0))),
                            "bold": is_b,
                            "italic": is_i,
                        }
                        break
                rects_to_replace.append((r, matched_style))

            if not rects_to_replace:
                continue

            for r, _ in rects_to_replace:
                page.add_redact_annot(r, fill=(1, 1, 1))
            page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE)

            for r, style in rects_to_replace:
                if req.replace_text != "":
                    font_code, _, _ = match_standard_font(style["font"], style["bold"], style["italic"])
                    baseline_y = r.y1 - (style["size"] * 0.22)
                    page.insert_text(
                        (r.x0, baseline_y),
                        req.replace_text,
                        fontsize=style["size"],
                        fontname=font_code,
                        color=style["color"],
                    )
                replacements += 1

        doc.save(str(new_version_path), garbage=3, deflate=True)
    except Exception as e:
        doc.close()
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=f"Find & replace failed: {str(e)}")
    finally:
        if not doc.is_closed:
            doc.close()

    if replacements == 0:
        if new_version_path.exists():
            new_version_path.unlink()
        return {"success": True, "replacements_count": 0, "message": f"No occurrences of '{req.find_text}' found."}

    inspection = inspect_document(new_version_path, req.document_id, orig_name)
    ver_state = commit_new_version(
        req.document_id,
        version_id,
        new_filename,
        f"Find & Replace: '{req.find_text}' -> '{req.replace_text}' ({replacements}x)",
        page_count=inspection.page_count,
    )
    return {
        "success": True,
        "replacements_count": replacements,
        "updated_inspection": inspection,
        **ver_state,
    }


@router.post("/add-text")
def add_new_text(
    req: AddTextRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Adds a new text element to the specified coordinates on the page."""
    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    try:
        bbox = [req.position[0], req.position[1], req.position[0] + 220, req.position[1] + 30]
        result = overlay_edit_text(
            doc_path=file_path,
            output_path=new_version_path,
            page_number=req.page_number,
            target_bbox=bbox,
            original_text="",
            new_text=req.text,
            font_family=req.font_family,
            font_size=req.font_size,
            font_color=req.font_color,
            bold=req.bold,
            italic=req.italic,
            apply_redaction=False,
        )
        inspection = inspect_document(new_version_path, req.document_id, orig_name)
        ver_state = commit_new_version(
            req.document_id,
            version_id,
            new_filename,
            f"Add Text: '{req.text[:40]}'",
            page_count=inspection.page_count,
        )
        result["updated_inspection"] = inspection
        result.update(ver_state)
        return result
    except Exception as e:
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/images")
def handle_image_operation(
    req: ImageOperationRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Adds, replaces, or deletes images on a page."""
    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    try:
        if req.operation == "add":
            if not req.image_data_base64 or not req.position:
                raise HTTPException(status_code=400, detail="Missing image data or position.")
            img_bytes = decode_base64_image(req.image_data_base64)
            res = add_image_to_page(
                doc_path=file_path,
                output_path=new_version_path,
                page_number=req.page_number,
                image_bytes=img_bytes,
                position=req.position,
                opacity=req.opacity or 1.0,
            )
        elif req.operation == "replace":
            if not req.image_data_base64 or not req.image_xref:
                raise HTTPException(status_code=400, detail="Missing new image or xref.")
            img_bytes = decode_base64_image(req.image_data_base64)
            res = replace_existing_image(
                doc_path=file_path,
                output_path=new_version_path,
                page_number=req.page_number,
                image_xref=req.image_xref,
                new_image_bytes=img_bytes,
            )
        elif req.operation == "delete":
            res = delete_image_from_page(
                doc_path=file_path,
                output_path=new_version_path,
                page_number=req.page_number,
                image_xref=req.image_xref or 0,
                bbox=req.position,
            )
        else:
            raise HTTPException(status_code=400, detail="Unknown image operation.")

        inspection = inspect_document(new_version_path, req.document_id, orig_name)
        ver_state = commit_new_version(
            req.document_id,
            version_id,
            new_filename,
            f"Image Op: {req.operation}",
            page_count=inspection.page_count,
        )
        res["updated_inspection"] = inspection
        res.update(ver_state)
        return res
    except HTTPException:
        if new_version_path.exists():
            new_version_path.unlink()
        raise
    except Exception as e:
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/annotations")
def handle_annotation(
    req: AnnotationRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Applies highlights, shapes, freehand ink drawings, or notes."""
    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    try:
        res = add_annotation_to_page(
            doc_path=file_path,
            output_path=new_version_path,
            page_number=req.page_number,
            annot_type=req.type,
            rect=req.rect,
            points=req.points,
            color=req.color,
            stroke_width=req.stroke_width,
            opacity=req.opacity,
            comment=req.comment,
        )
        inspection = inspect_document(new_version_path, req.document_id, orig_name)
        ver_state = commit_new_version(
            req.document_id,
            version_id,
            new_filename,
            f"Annotate: {req.type}",
            page_count=inspection.page_count,
        )
        res["updated_inspection"] = inspection
        res.update(ver_state)
        return res
    except Exception as e:
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/signatures")
def handle_signature(
    req: SignatureRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Stamps user signature."""
    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    try:
        res = apply_signature(
            doc_path=file_path,
            output_path=new_version_path,
            page_number=req.page_number,
            signature_data_url=req.signature_data_url,
            rect=req.rect,
            is_cryptographic=req.is_cryptographic,
        )
        inspection = inspect_document(new_version_path, req.document_id, orig_name)
        ver_state = commit_new_version(
            req.document_id,
            version_id,
            new_filename,
            "Applied Signature",
            page_count=inspection.page_count,
        )
        res["updated_inspection"] = inspection
        res.update(ver_state)
        return res
    except Exception as e:
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/pages")
def handle_page_management(
    req: PageManagementRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Executes rotate, delete, duplicate, reorder, insert blank, or crop."""
    file_path, orig_name, _ = get_authorized_doc_file(req.document_id, x_doc_token, token, user_payload)
    version_id, new_filename, new_version_path = prepare_new_version_path(req.document_id)

    try:
        if req.operation == "rotate":
            res = rotate_page(file_path, new_version_path, req.page_number, req.rotation_angle or 90)
        elif req.operation == "delete":
            res = delete_page(file_path, new_version_path, req.page_number)
        elif req.operation == "duplicate":
            res = duplicate_page(file_path, new_version_path, req.page_number)
        elif req.operation == "insert_blank":
            res = insert_blank_page(file_path, new_version_path, req.page_number)
        elif req.operation == "reorder":
            if not req.page_order:
                raise HTTPException(status_code=400, detail="Missing page_order list.")
            res = reorder_pages(file_path, new_version_path, req.page_order)
        elif req.operation == "crop":
            if not req.crop_rect:
                raise HTTPException(status_code=400, detail="Missing crop rect coordinates.")
            res = crop_page(file_path, new_version_path, req.page_number, req.crop_rect)
        else:
            raise HTTPException(status_code=400, detail="Unsupported page operation.")

        inspection = inspect_document(new_version_path, req.document_id, orig_name)
        ver_state = commit_new_version(
            req.document_id,
            version_id,
            new_filename,
            f"Page Op: {req.operation}",
            page_count=inspection.page_count,
        )
        res["updated_inspection"] = inspection
        res.update(ver_state)
        return res
    except HTTPException:
        if new_version_path.exists():
            new_version_path.unlink()
        raise
    except Exception as e:
        if new_version_path.exists():
            new_version_path.unlink()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/undo/{document_id}")
def undo_document_change(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Reverts document to the previous version in history."""
    doc_row = verify_document_access(document_id, x_doc_token, token, user_payload)
    with get_db() as conn:
        versions = conn.execute(
            "SELECT version_num, stored_filename, description FROM document_versions WHERE document_id = ? ORDER BY version_num ASC",
            (document_id,),
        ).fetchall()

        current_idx = next(
            (i for i, v in enumerate(versions) if v["stored_filename"] == doc_row["stored_filename"]),
            len(versions) - 1,
        )
        if current_idx <= 0:
            raise HTTPException(status_code=400, detail="Nothing to undo.")

        target = versions[current_idx - 1]
        target_path = settings.UPLOADS_PATH / target["stored_filename"]
        if not target_path.exists():
            raise HTTPException(status_code=404, detail="Previous version file missing.")

        inspection = inspect_document(target_path, document_id, doc_row["filename"])
        conn.execute(
            "UPDATE documents SET stored_filename = ?, page_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (target["stored_filename"], inspection.page_count, document_id),
        )

    return {
        "success": True,
        "message": f"Reverted to version {target['version_num']}",
        "updated_inspection": inspection,
        "can_undo": (current_idx - 1) > 0,
        "can_redo": True,
    }


@router.post("/redo/{document_id}")
def redo_document_change(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Restores the next version in history after an undo."""
    doc_row = verify_document_access(document_id, x_doc_token, token, user_payload)
    with get_db() as conn:
        versions = conn.execute(
            "SELECT version_num, stored_filename, description FROM document_versions WHERE document_id = ? ORDER BY version_num ASC",
            (document_id,),
        ).fetchall()

        current_idx = next(
            (i for i, v in enumerate(versions) if v["stored_filename"] == doc_row["stored_filename"]),
            -1,
        )
        if current_idx < 0 or current_idx >= len(versions) - 1:
            raise HTTPException(status_code=400, detail="Nothing to redo.")

        target = versions[current_idx + 1]
        target_path = settings.UPLOADS_PATH / target["stored_filename"]
        if not target_path.exists():
            raise HTTPException(status_code=404, detail="Next version file missing.")

        inspection = inspect_document(target_path, document_id, doc_row["filename"])
        conn.execute(
            "UPDATE documents SET stored_filename = ?, page_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (target["stored_filename"], inspection.page_count, document_id),
        )

    return {
        "success": True,
        "message": f"Restored version {target['version_num']}",
        "updated_inspection": inspection,
        "can_undo": True,
        "can_redo": (current_idx + 1) < len(versions) - 1,
    }


@router.get("/export/{document_id}")
def export_pdf(
    document_id: str,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Generates and serves a clean, optimized download of the edited PDF."""
    file_path, orig_name, doc_token = get_authorized_doc_file(
        document_id, x_doc_token, token, user_payload
    )
    export_name = f"PDF_NEXUS_Edited_{orig_name}"
    stored_export = f"{uuid.uuid4().hex[:8]}_{export_name}"
    export_path = settings.EXPORTS_PATH / stored_export

    doc = pymupdf.open(file_path)
    doc.save(str(export_path), garbage=4, deflate=True, clean=True)
    doc.close()

    with get_db() as conn:
        conn.execute(
            "INSERT INTO export_history (id, document_id, access_token, export_type, stored_filename, file_size) VALUES (?, ?, ?, 'pdf', ?, ?)",
            (str(uuid.uuid4()), document_id, doc_token, stored_export, export_path.stat().st_size),
        )

    return FileResponse(
        path=str(export_path),
        media_type="application/pdf",
        filename=export_name,
        headers={"Cache-Control": "no-store"},
    )
