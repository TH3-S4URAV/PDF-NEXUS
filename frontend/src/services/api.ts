/**
 * PDF NEXUS - API Service Client
 * Resolves backend URL dynamically and enforces per-session in-memory document tokens
 * so uploaded PDFs remain strictly private and are never persisted or shared.
 */

import { Capacitor } from '@capacitor/core';
import { DocumentMetadata } from '../types/pdf';

function resolveApiOrigin(): string {
  const explicitUrl = import.meta.env.VITE_API_BASE_URL;
  if (explicitUrl) {
    return explicitUrl.replace(/\/api\/?$/, '').replace(/\/$/, '');
  }
  const renderHost = import.meta.env.VITE_API_HOST;
  if (renderHost) {
    const cleanHost = renderHost.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const fqdn = cleanHost.includes('.') ? cleanHost : `${cleanHost}.onrender.com`;
    return `https://${fqdn}`;
  }
  return 'http://127.0.0.1:8000';
}

export const API_ORIGIN = resolveApiOrigin();
export const API_BASE = `${API_ORIGIN}/api`;

// Ephemeral in-memory token store (wiped automatically on page reload or tab close)
const docTokens = new Map<string, string>();

function getDocHeaders(docId: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = docTokens.get(docId);
  if (token) {
    headers['X-Doc-Token'] = token;
  }
  return headers;
}

function appendTokenQuery(url: string, docId: string): string {
  const token = docTokens.get(docId);
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

export const api = {
  async checkHealth(): Promise<boolean> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!res.ok) return false;
      const data = await res.json();
      return data?.status === 'healthy';
    } catch {
      return false;
    }
  },

  getDownloadUrl(relativePath: string): string {
    if (!relativePath) return '#';
    if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) {
      return relativePath;
    }
    return `${API_ORIGIN}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
  },

  // Document Operations
  async uploadDocument(file: File): Promise<{
    success: boolean;
    document_id: string;
    access_token?: string;
    filename: string;
    page_count: number;
    metadata: DocumentMetadata;
  }> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch(`${API_BASE}/documents/upload`, {
          method: 'POST',
          body: formData,
        });
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        if (!res.ok) {
          const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
          throw new Error(err.detail || 'Upload failed');
        }
        const data = await res.json();
        if (data?.document_id && data?.access_token) {
          docTokens.set(data.document_id, data.access_token);
        }
        return data;
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error('Upload failed');
        if (attempt < 2 && lastError.message === 'Failed to fetch') {
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        throw lastError;
      }
    }
    throw lastError || new Error('Upload failed');
  },

  async getDocument(docId: string): Promise<{
    success: boolean;
    document: any;
    inspection: DocumentMetadata;
  }> {
    const res = await fetch(`${API_BASE}/documents/${docId}`, {
      headers: getDocHeaders(docId),
    });
    if (!res.ok) throw new Error('Failed to load document');
    return res.json();
  },

  async purgeDocument(docId: string): Promise<void> {
    const token = docTokens.get(docId);
    if (!token) return;
    try {
      await fetch(`${API_BASE}/documents/${docId}`, {
        method: 'DELETE',
        headers: { 'X-Doc-Token': token },
        keepalive: true,
      });
    } catch {
      // Ignore network errors during cleanup
    } finally {
      docTokens.delete(docId);
    }
  },

  purgeDocumentBeacon(docId: string): void {
    const token = docTokens.get(docId);
    if (!token) return;
    const url = `${API_BASE}/documents/${docId}/purge?token=${encodeURIComponent(token)}`;
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      navigator.sendBeacon(url);
    } else {
      fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
    }
    docTokens.delete(docId);
  },

  getPDFFileUrl(docId: string, version: number = 0): string {
    return appendTokenQuery(`${API_BASE}/documents/${docId}/file?v=${version}`, docId);
  },

  getThumbnailUrl(docId: string, pageNum: number, version: number = 0): string {
    return appendTokenQuery(`${API_BASE}/documents/${docId}/thumbnail/${pageNum}?v=${version}`, docId);
  },

  getExportUrl(docId: string): string {
    return appendTokenQuery(`${API_BASE}/pdf/export/${docId}`, docId);
  },

  /**
   * Downloads a file via authenticated fetch + Blob object URL on web so cross-origin
   * downloads never trigger top-level navigation or premature unload/purge events.
   * On native Capacitor Android, opens the signed URL externally so Android DownloadManager handles it.
   */
  async downloadFileFromUrl(url: string, filename: string, docId?: string): Promise<void> {
    const resolvedUrl = url.startsWith('http://') || url.startsWith('https://')
      ? url
      : `${API_ORIGIN}${url.startsWith('/') ? '' : '/'}${url}`;

    if (Capacitor.isNativePlatform()) {
      const signedUrl = docId && !resolvedUrl.includes('token=')
        ? appendTokenQuery(resolvedUrl, docId)
        : resolvedUrl;
      window.open(signedUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const res = await fetch(resolvedUrl, {
      headers: docId ? getDocHeaders(docId) : undefined,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: `Download failed (${res.status})` }));
      throw new Error(err.detail || `Download failed (${res.status})`);
    }

    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
  },

  async exportDocument(docId: string, filename: string): Promise<void> {
    return this.downloadFileFromUrl(`${API_BASE}/pdf/export/${docId}`, filename, docId);
  },

  // Existing Text Editing (Direct or Overlay Mode)
  async editText(payload: {
    document_id: string;
    page_number: number;
    mode: 'direct' | 'overlay';
    target_bbox: number[];
    original_text: string;
    new_text: string;
    font_family?: string;
    font_size?: number;
    font_color?: string;
    bold?: boolean;
    italic?: boolean;
    alignment?: string;
    background_color?: string;
    apply_redaction?: boolean;
  }): Promise<{
    success: boolean;
    mode: string;
    updated_inspection: DocumentMetadata;
    font_warning?: string;
    can_undo?: boolean;
    can_redo?: boolean;
  }> {
    const res = await fetch(`${API_BASE}/pdf/edit-text`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to edit text' }));
      throw new Error(err.detail || 'Failed to edit text');
    }
    return res.json();
  },

  // Find and Replace
  async findReplace(payload: {
    document_id: string;
    find_text: string;
    replace_text: string;
    mode: 'direct' | 'overlay';
    page_number?: number;
    match_case?: boolean;
  }) {
    const res = await fetch(`${API_BASE}/pdf/find-replace`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Find & replace failed' }));
      throw new Error(err.detail || 'Find & replace failed');
    }
    return res.json();
  },

  // Undo & Redo
  async undo(docId: string) {
    const res = await fetch(`${API_BASE}/pdf/undo/${docId}`, {
      method: 'POST',
      headers: getDocHeaders(docId),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Nothing to undo' }));
      throw new Error(err.detail || 'Nothing to undo');
    }
    return res.json();
  },

  async redo(docId: string) {
    const res = await fetch(`${API_BASE}/pdf/redo/${docId}`, {
      method: 'POST',
      headers: getDocHeaders(docId),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Nothing to redo' }));
      throw new Error(err.detail || 'Nothing to redo');
    }
    return res.json();
  },

  // Add New Text Box
  async addText(payload: {
    document_id: string;
    page_number: number;
    text: string;
    position: number[];
    font_family?: string;
    font_size?: number;
    font_color?: string;
    bold?: boolean;
    italic?: boolean;
  }) {
    const res = await fetch(`${API_BASE}/pdf/add-text`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Failed to add text');
    return res.json();
  },

  // Images
  async handleImage(payload: {
    document_id: string;
    page_number: number;
    operation: 'add' | 'replace' | 'delete';
    image_xref?: number;
    position?: number[];
    image_data_base64?: string;
    opacity?: number;
  }) {
    const res = await fetch(`${API_BASE}/pdf/images`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Image operation failed');
    return res.json();
  },

  // Annotations
  async handleAnnotation(payload: {
    document_id: string;
    page_number: number;
    type: string;
    rect?: number[];
    points?: number[][];
    color?: string;
    stroke_width?: number;
    opacity?: number;
    comment?: string;
  }) {
    const res = await fetch(`${API_BASE}/pdf/annotations`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Annotation failed');
    return res.json();
  },

  // Signatures
  async handleSignature(payload: {
    document_id: string;
    page_number: number;
    signature_data_url: string;
    rect: number[];
    is_cryptographic?: boolean;
  }) {
    const res = await fetch(`${API_BASE}/pdf/signatures`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Signature application failed');
    return res.json();
  },

  // Page Operations
  async handlePage(payload: {
    document_id: string;
    operation: 'rotate' | 'delete' | 'duplicate' | 'insert_blank' | 'crop' | 'reorder';
    page_number: number;
    rotation_angle?: number;
    crop_rect?: number[];
    page_order?: number[];
  }) {
    const res = await fetch(`${API_BASE}/pdf/pages`, {
      method: 'POST',
      headers: getDocHeaders(payload.document_id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Page operation failed' }));
      throw new Error(err.detail || 'Page operation failed');
    }
    return res.json();
  },

  // Utilities
  async compressPDF(docId: string, level: string = 'medium') {
    const res = await fetch(`${API_BASE}/pdf/utils/compress`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ document_id: docId, level }),
    });
    return res.json();
  },

  async protectPDF(docId: string, password: string) {
    const res = await fetch(`${API_BASE}/pdf/utils/protect`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ document_id: docId, password }),
    });
    return res.json();
  },

  async watermarkPDF(docId: string, text: string) {
    const res = await fetch(`${API_BASE}/pdf/utils/watermark`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        document_id: docId,
        text,
        font_size: 40.0,
        opacity: 0.3,
        rotation: 45.0,
        color: '#FF0000',
      }),
    });
    return res.json();
  },

  async addPageNumbers(docId: string, position: string = 'bottom-center') {
    const res = await fetch(`${API_BASE}/pdf/utils/page-numbers`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        document_id: docId,
        position,
        start_number: 1,
        format_template: 'Page {page} of {total}',
      }),
    });
    return res.json();
  },

  async convertDoc(docId: string, targetFormat: 'docx' | 'excel' | 'pptx' | 'images') {
    const endpoint =
      targetFormat === 'docx'
        ? 'pdf-to-docx'
        : targetFormat === 'excel'
        ? 'pdf-to-excel'
        : targetFormat === 'pptx'
        ? 'pdf-to-pptx'
        : 'pdf-to-images';
    const res = await fetch(`${API_BASE}/pdf/utils/convert/${endpoint}/${docId}`, {
      method: 'POST',
      headers: getDocHeaders(docId),
    });
    return res.json();
  },

  // OCR
  async runOCR(docId: string, languages: string[] = ['eng', 'hin']) {
    const res = await fetch(`${API_BASE}/pdf/ocr`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ document_id: docId, languages, make_searchable: true }),
    });
    return res.json();
  },

  // AI Assistant
  async summarizeDoc(docId: string, mode: string = 'summary') {
    const res = await fetch(`${API_BASE}/ai/summarize`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ document_id: docId, mode }),
    });
    return res.json();
  },

  async askAI(docId: string, question: string) {
    const res = await fetch(`${API_BASE}/ai/ask`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ document_id: docId, question }),
    });
    return res.json();
  },

  async translateDoc(docId: string, targetLanguage: string, selectedText?: string) {
    const res = await fetch(`${API_BASE}/ai/translate`, {
      method: 'POST',
      headers: getDocHeaders(docId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        document_id: docId,
        target_language: targetLanguage,
        selected_text: selectedText,
      }),
    });
    return res.json();
  },
};
