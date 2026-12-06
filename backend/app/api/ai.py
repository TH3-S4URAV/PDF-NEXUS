"""
PDF NEXUS - AI Document Assistant API
Endpoints for document summarization, Q&A, and translation.
All endpoints enforce strict per-document access token verification.
"""

from typing import Optional
from fastapi import APIRouter, HTTPException, Header, Query, Depends
from app.core.config import settings
from app.core.security import get_current_user_optional, verify_document_access
from app.schemas.pdf_schemas import AISummaryRequest, AIQuestionRequest, AITranslateRequest
from app.services.ai_service import summarize_pdf, ask_document_question, translate_document_text

router = APIRouter(prefix="/ai", tags=["AI Assistant"])


def get_authorized_file(
    doc_id: str,
    x_doc_token: Optional[str],
    token: Optional[str],
    user_payload: Optional[dict],
):
    row = verify_document_access(doc_id, x_doc_token, token, user_payload)
    p = settings.UPLOADS_PATH / row["stored_filename"]
    if not p.exists():
        raise HTTPException(status_code=404, detail="File missing.")
    return p


@router.post("/summarize")
def summarize(
    req: AISummaryRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Generates executive summary or bullet points."""
    src = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    return summarize_pdf(src, mode=req.mode)


@router.post("/ask")
def ask_question(
    req: AIQuestionRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Answers questions based on document text."""
    src = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    return ask_document_question(src, req.question)


@router.post("/translate")
def translate(
    req: AITranslateRequest,
    x_doc_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    user_payload: Optional[dict] = Depends(get_current_user_optional),
):
    """Translates selected excerpt or document text."""
    src = get_authorized_file(req.document_id, x_doc_token, token, user_payload)
    if not req.selected_text:
        from app.services.ai_service import extract_document_text
        text_to_translate = extract_document_text(src, max_pages=3)
    else:
        text_to_translate = req.selected_text

    return translate_document_text(text_to_translate, req.target_language)
