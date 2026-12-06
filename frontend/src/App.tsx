import React, { useState, useEffect, useCallback } from 'react';
import { Dashboard } from './components/dashboard/Dashboard';
import { TopToolbar } from './components/editor/TopToolbar';
import { LeftSidebar } from './components/editor/LeftSidebar';
import { RightSidebar } from './components/editor/RightSidebar';
import { CanvasViewport } from './components/editor/CanvasViewport';
import { SignatureModal } from './components/modals/SignatureModal';
import { OCRModal } from './components/modals/OCRModal';
import { AIModal } from './components/modals/AIModal';
import { UtilitiesModal } from './components/modals/UtilitiesModal';
import { Search, X, Replace } from 'lucide-react';

import {
  DocumentMetadata,
  ActiveTool,
  EditorMode,
  SelectedTextElement,
  ImageElement,
} from './types/pdf';
import { api } from './services/api';

export const App: React.FC = () => {
  // Theme state
  const [isDark, setIsDark] = useState<boolean>(() => {
    return (
      localStorage.getItem('theme') === 'dark' ||
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  });

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDark]);

  const toggleTheme = () => setIsDark((prev) => !prev);

  // View state
  const [view, setView] = useState<'dashboard' | 'editor'>('dashboard');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [docMetadata, setDocMetadata] = useState<DocumentMetadata | null>(null);
  const [docVersion, setDocVersion] = useState<number>(1);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);

  // Editor states
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1.0);
  const [activeTool, setActiveTool] = useState<ActiveTool>('text_edit');
  const [editorMode, setEditorMode] = useState<EditorMode>('direct');
  const [selectedText, setSelectedText] = useState<SelectedTextElement | null>(null);
  const [isApplyingText, setIsApplyingText] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [rightSidebarCollapsed, setRightSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  // Find & Replace bar state
  const [isFindReplaceOpen, setIsFindReplaceOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [isFindingReplacing, setIsFindingReplacing] = useState(false);

  // Modals state
  const [isSignaturesOpen, setIsSignaturesOpen] = useState(false);
  const [isOCROpen, setIsOCROpen] = useState(false);
  const [isAIOpen, setIsAIOpen] = useState(false);
  const [isUtilitiesOpen, setIsUtilitiesOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const applyServerUpdate = (res: any) => {
    if (res.updated_inspection) {
      setDocMetadata(res.updated_inspection);
    }
    if (typeof res.can_undo === 'boolean') setCanUndo(res.can_undo);
    if (typeof res.can_redo === 'boolean') setCanRedo(res.can_redo);
    setDocVersion((v) => v + 1);
  };

  // Open Document from Upload
  const handleOpenDocument = async (docId: string) => {
    try {
      const res = await api.getDocument(docId);
      if (res.success && res.inspection) {
        setDocumentId(docId);
        setDocMetadata(res.inspection);
        setDocVersion(1);
        setCanUndo(false);
        setCanRedo(false);
        setCurrentPage(1);
        setSelectedText(null);
        // Auto-fit zoom on narrow mobile viewports so the full page fits cleanly
        if (typeof window !== 'undefined' && window.innerWidth < 640) {
          const pageW = res.inspection?.pages?.[0]?.width || 612;
          const fitZoom = Math.max(0.45, Math.min(0.85, Number(((window.innerWidth - 32) / pageW).toFixed(2))));
          setZoom(fitZoom);
          setLeftSidebarCollapsed(true);
          setRightSidebarCollapsed(true);
        }
        setView('editor');
      }
    } catch (err: any) {
      showToast(`Failed to open document: ${err.message}`);
    }
  };

  // Close editor and immediately wipe document from server
  const handleCloseEditor = useCallback(() => {
    if (documentId) {
      api.purgeDocument(documentId);
    }
    setDocumentId(null);
    setDocMetadata(null);
    setSelectedText(null);
    setIsFindReplaceOpen(false);
    setView('dashboard');
    showToast('Session closed & file wiped from server.');
  }, [documentId]);

  // Automatically purge document if user closes or refreshes tab
  useEffect(() => {
    if (!documentId) return;
    const handleUnload = () => {
      api.purgeDocumentBeacon(documentId);
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [documentId]);

  // Text Editing Apply
  const handleApplyTextEdit = async () => {
    if (!selectedText || !documentId) return;
    setIsApplyingText(true);

    try {
      const res = await api.editText({
        document_id: documentId,
        page_number: currentPage,
        mode: editorMode,
        target_bbox: selectedText.span.bbox,
        original_text: selectedText.span.text,
        new_text: selectedText.currentText,
        font_family: selectedText.fontFamily,
        font_size: selectedText.fontSize,
        font_color: selectedText.fontColor,
        bold: selectedText.isBold,
        italic: selectedText.isItalic,
        alignment: selectedText.alignment,
        background_color: selectedText.backgroundColor,
        apply_redaction: true,
      });

      if (res.success) {
        applyServerUpdate(res);
        if (res.font_warning) {
          showToast(`Warning: ${res.font_warning}`);
        } else {
          showToast(
            `Text updated successfully via ${
              editorMode === 'direct' ? 'Mode A (Direct)' : 'Mode B (Overlay)'
            }!`
          );
        }
        setSelectedText(null);
      }
    } catch (err: any) {
      showToast(`Error: ${err.message}`);
    } finally {
      setIsApplyingText(false);
    }
  };

  // Delete Selected Text
  const handleDeleteSelectedText = async () => {
    if (!selectedText || !documentId) return;
    setIsApplyingText(true);
    try {
      const res = await api.editText({
        document_id: documentId,
        page_number: currentPage,
        mode: editorMode,
        target_bbox: selectedText.span.bbox,
        original_text: selectedText.span.text,
        new_text: '',
        font_family: selectedText.fontFamily,
        font_size: selectedText.fontSize,
        font_color: selectedText.fontColor,
        bold: selectedText.isBold,
        italic: selectedText.isItalic,
        alignment: selectedText.alignment,
        background_color: selectedText.backgroundColor,
        apply_redaction: true,
      });
      if (res.success) {
        applyServerUpdate(res);
        setSelectedText(null);
        showToast('Text deleted from PDF.');
      }
    } catch (err: any) {
      showToast(`Delete failed: ${err.message}`);
    } finally {
      setIsApplyingText(false);
    }
  };

  // In-line Quick Text Edit (double click on canvas)
  const handleApplyQuickEdit = async (newText: string) => {
    if (!selectedText || !documentId) return;
    try {
      const res = await api.editText({
        document_id: documentId,
        page_number: currentPage,
        mode: editorMode,
        target_bbox: selectedText.span.bbox,
        original_text: selectedText.span.text,
        new_text: newText,
        font_family: selectedText.fontFamily,
        font_size: selectedText.fontSize,
        font_color: selectedText.fontColor,
        bold: selectedText.isBold,
        italic: selectedText.isItalic,
        alignment: selectedText.alignment,
        background_color: selectedText.backgroundColor,
        apply_redaction: true,
      });
      if (res.success) {
        applyServerUpdate(res);
        setSelectedText(null);
        showToast('Text updated!');
      }
    } catch (err: any) {
      showToast(`Edit failed: ${err.message}`);
    }
  };

  // Find & Replace
  const handleFindReplaceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!documentId || !findText.trim()) return;
    setIsFindingReplacing(true);
    try {
      const res = await api.findReplace({
        document_id: documentId,
        find_text: findText,
        replace_text: replaceText,
        mode: editorMode,
      });
      if (res.replacements_count > 0) {
        applyServerUpdate(res);
        showToast(`Replaced ${res.replacements_count} occurrence(s)!`);
      } else {
        showToast(res.message || 'No matching text found.');
      }
    } catch (err: any) {
      showToast(`Find & Replace failed: ${err.message}`);
    } finally {
      setIsFindingReplacing(false);
    }
  };

  // Add New Text Box
  const handleAddNewText = async (x: number, y: number, text: string = 'New Text') => {
    if (!documentId) return;
    try {
      const res = await api.addText({
        document_id: documentId,
        page_number: currentPage,
        text,
        position: [x, y],
        font_family: 'Helvetica',
        font_size: 14.0,
        font_color: '#000000',
        bold: false,
        italic: false,
      });
      if (res.success) {
        applyServerUpdate(res);
        setActiveTool('text_edit');
        showToast('New text element added!');
      }
    } catch (err: any) {
      showToast(`Add text failed: ${err.message}`);
    }
  };

  // Upload & Place Image onto Current Page
  const handleUploadImage = async (file: File) => {
    if (!documentId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64 = reader.result as string;
        const res = await api.handleImage({
          document_id: documentId,
          page_number: currentPage,
          operation: 'add',
          position: [80, 120, 280, 280],
          image_data_base64: base64,
        });
        if (res.success) {
          applyServerUpdate(res);
          showToast('Image inserted onto current page!');
        }
      } catch (err: any) {
        showToast(`Image upload failed: ${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  };

  // Delete Existing Image
  const handleDeleteImage = async (img: ImageElement) => {
    if (!documentId) return;
    try {
      const res = await api.handleImage({
        document_id: documentId,
        page_number: currentPage,
        operation: 'delete',
        image_xref: img.xref,
        position: img.bbox,
      });
      if (res.success) {
        applyServerUpdate(res);
        showToast('Image removed from PDF.');
      }
    } catch (err: any) {
      showToast(`Failed to remove image: ${err.message}`);
    }
  };

  // Page Operations
  const handlePageOperation = async (
    op: 'rotate' | 'duplicate' | 'delete' | 'insert_blank' | 'reorder',
    pageNum: number,
    pageOrder?: number[]
  ) => {
    if (!documentId) return;
    try {
      const res = await api.handlePage({
        document_id: documentId,
        operation: op,
        page_number: pageNum,
        rotation_angle: 90,
        page_order: pageOrder,
      });
      if (res.success) {
        applyServerUpdate(res);
        if (op === 'delete' && res.updated_inspection && currentPage > res.updated_inspection.pages.length) {
          setCurrentPage(res.updated_inspection.pages.length);
        }
        showToast(`Page operation '${op}' executed!`);
      }
    } catch (err: any) {
      showToast(`Page operation failed: ${err.message}`);
    }
  };

  // Freehand drawing / vector annotations
  const handleAddAnnotation = async (
    type: string,
    rect?: number[],
    points?: number[][]
  ) => {
    if (!documentId) return;
    try {
      const res = await api.handleAnnotation({
        document_id: documentId,
        page_number: currentPage,
        type,
        rect,
        points,
        color: type === 'highlight' ? '#FFD700' : type === 'rect' ? '#0c86eb' : '#7c3aed',
        stroke_width: 2.5,
        opacity: type === 'highlight' ? 0.45 : 0.85,
      });
      applyServerUpdate(res);
      showToast('Annotation saved!');
    } catch (err: any) {
      showToast(`Annotation failed: ${err.message}`);
    }
  };

  // Signature Apply
  const handleApplySignature = async (dataUrl: string, isCryptographic: boolean) => {
    if (!documentId) return;
    try {
      const res = await api.handleSignature({
        document_id: documentId,
        page_number: currentPage,
        signature_data_url: dataUrl,
        rect: [200, 650, 350, 720],
        is_cryptographic: isCryptographic,
      });
      applyServerUpdate(res);
      showToast(
        isCryptographic ? 'Cryptographic digital signature applied!' : 'Signature stamped!'
      );
    } catch (err: any) {
      showToast(`Signature failed: ${err.message}`);
    }
  };

  // Undo & Redo
  const handleUndo = useCallback(async () => {
    if (!documentId || !canUndo) return;
    try {
      const res = await api.undo(documentId);
      if (res.success) {
        applyServerUpdate(res);
        setSelectedText(null);
        showToast(res.message || 'Undid last action');
      }
    } catch (err: any) {
      showToast(err.message || 'Nothing to undo');
    }
  }, [documentId, canUndo]);

  const handleRedo = useCallback(async () => {
    if (!documentId || !canRedo) return;
    try {
      const res = await api.redo(documentId);
      if (res.success) {
        applyServerUpdate(res);
        setSelectedText(null);
        showToast(res.message || 'Redid action');
      }
    } catch (err: any) {
      showToast(err.message || 'Nothing to redo');
    }
  }, [documentId, canRedo]);

  // Export & Download Edited PDF
  const handleExport = useCallback(() => {
    if (!documentId) return;
    setIsExporting(true);
    const exportUrl = api.getExportUrl(documentId);
    const a = document.createElement('a');
    a.href = exportUrl;
    a.download = `PDF_NEXUS_Edited_${docMetadata?.filename || 'document.pdf'}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => setIsExporting(false), 1000);
    showToast('Download initiated!');
  }, [documentId, docMetadata]);

  // Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleExport();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (view === 'editor') {
          e.preventDefault();
          setIsFindReplaceOpen((prev) => !prev);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isInput) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !isInput) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Delete' && selectedText && !isInput) {
        e.preventDefault();
        handleDeleteSelectedText();
      } else if (e.key === 'Escape') {
        setSelectedText(null);
        setIsFindReplaceOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [view, handleExport, handleUndo, handleRedo, selectedText]);

  const currentPageData =
    docMetadata?.pages.find((p) => p.page_number === currentPage) || null;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-sans transition-colors">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-2xl border border-slate-700">
          {toastMessage}
        </div>
      )}

      {view === 'dashboard' ? (
        <Dashboard
          onOpenDocument={handleOpenDocument}
          isDark={isDark}
          onToggleTheme={toggleTheme}
        />
      ) : (
        /* 3-Panel Editor Workspace Layout */
        <div className="flex-1 flex flex-col h-full overflow-hidden relative">
          {/* Top Bar */}
          <TopToolbar
            filename={docMetadata?.filename || 'Document.pdf'}
            activeTool={activeTool}
            setActiveTool={setActiveTool}
            editorMode={editorMode}
            setEditorMode={setEditorMode}
            zoom={zoom}
            setZoom={setZoom}
            onBackToDashboard={handleCloseEditor}
            onExport={handleExport}
            isExporting={isExporting}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={canUndo}
            canRedo={canRedo}
            onOpenFindReplace={() => setIsFindReplaceOpen((prev) => !prev)}
            onUploadImage={handleUploadImage}
            onOpenOCR={() => setIsOCROpen(true)}
            onOpenAI={() => setIsAIOpen(true)}
            onOpenSignatures={() => setIsSignaturesOpen(true)}
            onOpenUtilities={() => setIsUtilitiesOpen(true)}
            onToggleLeftSidebar={() =>
              setLeftSidebarCollapsed((prev) => {
                const next = !prev;
                if (!next && typeof window !== 'undefined' && window.innerWidth < 768) {
                  setRightSidebarCollapsed(true);
                }
                return next;
              })
            }
            onToggleRightSidebar={() =>
              setRightSidebarCollapsed((prev) => {
                const next = !prev;
                if (!next && typeof window !== 'undefined' && window.innerWidth < 768) {
                  setLeftSidebarCollapsed(true);
                }
                return next;
              })
            }
            isDark={isDark}
            onToggleTheme={toggleTheme}
          />

          {/* Floating Find & Replace Bar */}
          {isFindReplaceOpen && (
            <form
              onSubmit={handleFindReplaceSubmit}
              className="absolute top-16 right-4 z-40 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-3 flex flex-wrap items-center gap-2 max-w-md"
            >
              <div className="flex items-center space-x-1.5 flex-1 min-w-[140px]">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  autoFocus
                  type="text"
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  placeholder="Find text..."
                  className="w-full text-xs px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex items-center space-x-1.5 flex-1 min-w-[140px]">
                <Replace className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  placeholder="Replace with..."
                  className="w-full text-xs px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={isFindingReplacing || !findText.trim()}
                className="px-3 py-1.5 rounded-lg bg-nexus-600 text-white text-xs font-bold hover:bg-nexus-700 disabled:opacity-50"
              >
                {isFindingReplacing ? 'Replacing...' : 'Replace All'}
              </button>
              <button
                type="button"
                onClick={() => setIsFindReplaceOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          )}

          {/* Center + Left + Right Panes */}
          <div className="flex-1 flex overflow-hidden">
            {/* Left Sidebar: Pages & Thumbnails */}
            {documentId && docMetadata && (
              <LeftSidebar
                documentId={documentId}
                docVersion={docVersion}
                pages={docMetadata.pages}
                currentPage={currentPage}
                onSelectPage={setCurrentPage}
                onPageOperation={handlePageOperation}
                isCollapsed={leftSidebarCollapsed}
                onToggleCollapse={() => setLeftSidebarCollapsed(!leftSidebarCollapsed)}
              />
            )}

            {/* Center Canvas Viewport */}
            {documentId && (
              <CanvasViewport
                documentId={documentId}
                docVersion={docVersion}
                currentPage={currentPage}
                zoom={zoom}
                pageData={currentPageData}
                activeTool={activeTool}
                editorMode={editorMode}
                selectedText={selectedText}
                onSelectText={(el) => {
                  setSelectedText(el);
                  setRightSidebarCollapsed(false);
                  if (typeof window !== 'undefined' && window.innerWidth < 768) {
                    setLeftSidebarCollapsed(true);
                  }
                }}
                onAddNewText={handleAddNewText}
                onAddAnnotation={handleAddAnnotation}
                onApplyQuickEdit={handleApplyQuickEdit}
                onDeleteImage={handleDeleteImage}
              />
            )}

            {/* Right Sidebar: Properties & Inspector */}
            <RightSidebar
              selectedText={selectedText}
              onUpdateSelectedText={setSelectedText}
              onApplyTextEdit={handleApplyTextEdit}
              onDeleteSelectedText={handleDeleteSelectedText}
              onCancelSelection={() => setSelectedText(null)}
              isApplying={isApplyingText}
              editorMode={editorMode}
              currentPageData={currentPageData}
              isCollapsed={rightSidebarCollapsed}
              onToggleCollapse={() => setRightSidebarCollapsed(!rightSidebarCollapsed)}
            />
          </div>
        </div>
      )}

      {/* Interactive Modals */}
      <SignatureModal
        isOpen={isSignaturesOpen}
        onClose={() => setIsSignaturesOpen(false)}
        onApplySignature={handleApplySignature}
      />

      {documentId && (
        <>
          <OCRModal
            isOpen={isOCROpen}
            onClose={() => setIsOCROpen(false)}
            documentId={documentId}
          />
          <AIModal
            isOpen={isAIOpen}
            onClose={() => setIsAIOpen(false)}
            documentId={documentId}
          />
          <UtilitiesModal
            isOpen={isUtilitiesOpen}
            onClose={() => setIsUtilitiesOpen(false)}
            documentId={documentId}
          />
        </>
      )}
    </div>
  );
};

export default App;
