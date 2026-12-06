import React, { useRef } from 'react';
import {
  ArrowLeft,
  FileText,
  Download,
  ZoomIn,
  ZoomOut,
  Undo2,
  Redo2,
  Type,
  Image as ImageIcon,
  Highlighter,
  PenTool,
  ShieldCheck,
  Cpu,
  Sparkles,
  Moon,
  Sun,
  PlusSquare,
  Layers,
  Search,
  Square,
  PanelLeft,
  Sliders,
} from 'lucide-react';
import { ActiveTool, EditorMode } from '../../types/pdf';

interface TopToolbarProps {
  filename: string;
  activeTool: ActiveTool;
  setActiveTool: (tool: ActiveTool) => void;
  editorMode: EditorMode;
  setEditorMode: (mode: EditorMode) => void;
  zoom: number;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
  onBackToDashboard: () => void;
  onExport: () => void;
  isExporting: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onOpenFindReplace: () => void;
  onUploadImage: (file: File) => void;
  onOpenOCR: () => void;
  onOpenAI: () => void;
  onOpenSignatures: () => void;
  onOpenUtilities: () => void;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  filename,
  activeTool,
  setActiveTool,
  editorMode,
  setEditorMode,
  zoom,
  setZoom,
  onBackToDashboard,
  onExport,
  isExporting,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onOpenFindReplace,
  onUploadImage,
  onOpenOCR,
  onOpenAI,
  onOpenSignatures,
  onOpenUtilities,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  isDark,
  onToggleTheme,
}) => {
  const imageInputRef = useRef<HTMLInputElement>(null);

  return (
    <header className="min-h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 sm:px-4 py-1.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-2 select-none z-30 transition-colors">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadImage(f);
          e.target.value = '';
        }}
      />

      {/* Left: Back, Sidebar Toggle & Document Title */}
      <div className="flex items-center space-x-2 min-w-0">
        <button
          onClick={onBackToDashboard}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          title="Back to Dashboard"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          onClick={onToggleLeftSidebar}
          className="md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          title="Toggle Pages Panel"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="hidden sm:flex items-center space-x-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-nexus-500 text-white flex items-center justify-center flex-shrink-0 shadow-sm">
            <FileText className="w-4 h-4" />
          </div>
          <span
            className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate max-w-[140px] lg:max-w-[200px]"
            title={filename}
          >
            {filename}
          </span>
        </div>

        {/* Mode Selector Pill */}
        <div className="hidden xl:flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium">
          <button
            onClick={() => setEditorMode('direct')}
            className={`px-2 py-1 rounded-md transition ${
              editorMode === 'direct'
                ? 'bg-white dark:bg-slate-900 text-nexus-600 dark:text-nexus-400 shadow-sm font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Mode A: Edit original text through native PDF structures"
          >
            Direct Edit
          </button>
          <button
            onClick={() => setEditorMode('overlay')}
            className={`px-2 py-1 rounded-md transition ${
              editorMode === 'overlay'
                ? 'bg-white dark:bg-slate-900 text-nexus-600 dark:text-nexus-400 shadow-sm font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Mode B: Redacts original text genuinely and overlays matched typography"
          >
            Overlay Redact
          </button>
        </div>
      </div>

      {/* Center: Editing Tools & Undo/Redo */}
      <div className="order-3 md:order-2 w-full md:w-auto flex items-center justify-start md:justify-center space-x-1 overflow-x-auto pb-0.5 md:pb-0">
        <button
          onClick={onUndo}
          disabled={!canUndo}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-30 transition"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-30 transition"
          title="Redo (Ctrl+Y)"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="h-5 w-px bg-slate-200 dark:bg-slate-800 mx-1" />

        <button
          onClick={() => setActiveTool('text_edit')}
          className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1 transition ${
            activeTool === 'text_edit' || activeTool === 'select'
              ? 'bg-nexus-500 text-white shadow-sm'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
          title="Click to edit existing PDF text"
        >
          <Type className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Edit Text</span>
        </button>

        <button
          onClick={() => setActiveTool('add_text')}
          className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1 transition ${
            activeTool === 'add_text'
              ? 'bg-nexus-500 text-white shadow-sm'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
          title="Click anywhere on page to insert new text"
        >
          <PlusSquare className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Add Text</span>
        </button>

        <button
          onClick={() => imageInputRef.current?.click()}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          title="Insert Image (PNG, JPG, WebP)"
        >
          <ImageIcon className="w-4 h-4" />
        </button>

        <button
          onClick={() => setActiveTool(activeTool === 'highlight' ? 'select' : 'highlight')}
          className={`p-1.5 rounded-lg transition ${
            activeTool === 'highlight'
              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
          title="Drag to Highlight Area"
        >
          <Highlighter className="w-4 h-4" />
        </button>

        <button
          onClick={() => setActiveTool(activeTool === 'shape' ? 'select' : 'shape')}
          className={`p-1.5 rounded-lg transition ${
            activeTool === 'shape'
              ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
          title="Drag to Draw Rectangle Shape"
        >
          <Square className="w-4 h-4" />
        </button>

        <button
          onClick={() => setActiveTool(activeTool === 'draw' ? 'select' : 'draw')}
          className={`p-1.5 rounded-lg transition ${
            activeTool === 'draw'
              ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
          title="Freehand Pen / Markup"
        >
          <PenTool className="w-4 h-4" />
        </button>

        <button
          onClick={onOpenFindReplace}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          title="Find & Replace (Ctrl+F)"
        >
          <Search className="w-4 h-4" />
        </button>

        <div className="h-5 w-px bg-slate-200 dark:bg-slate-800 mx-1 hidden sm:block" />

        <button
          onClick={onOpenSignatures}
          className="px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold flex items-center space-x-1 transition"
          title="Draw or Apply Signatures"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
          <span className="hidden lg:inline">Sign</span>
        </button>

        <button
          onClick={onOpenOCR}
          className="px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold flex items-center space-x-1 transition"
          title="OCR Engine (English & Hindi)"
        >
          <Cpu className="w-3.5 h-3.5 text-purple-500" />
          <span className="hidden lg:inline">OCR</span>
        </button>

        <button
          onClick={onOpenAI}
          className="px-2 py-1 rounded-lg bg-gradient-to-r from-indigo-500 to-purple-600 text-white text-xs font-semibold flex items-center space-x-1 shadow-sm hover:opacity-90 transition"
          title="AI Document Intelligence"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">AI</span>
        </button>

        <button
          onClick={onOpenUtilities}
          className="px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold flex items-center space-x-1 transition"
          title="PDF Conversions & Utilities"
        >
          <Layers className="w-3.5 h-3.5 text-blue-500" />
          <span className="hidden xl:inline">Tools</span>
        </button>
      </div>

      {/* Right: Zoom, Inspector Toggle, Theme & Export */}
      <div className="order-2 md:order-3 flex items-center space-x-1.5 flex-shrink-0">
        <div className="hidden sm:flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5 border border-slate-200 dark:border-slate-700 text-xs">
          <button
            onClick={() => setZoom((z: number) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
            className="p-1 hover:bg-white dark:hover:bg-slate-900 rounded text-slate-600 dark:text-slate-300 transition"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 font-semibold text-slate-700 dark:text-slate-300 min-w-[40px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z: number) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
            className="p-1 hover:bg-white dark:hover:bg-slate-900 rounded text-slate-600 dark:text-slate-300 transition"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          onClick={onToggleRightSidebar}
          className="md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          title="Toggle Properties Panel"
        >
          <Sliders className="w-4 h-4" />
        </button>

        <button
          onClick={onToggleTheme}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          title="Toggle Dark/Light Theme"
        >
          {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          onClick={onExport}
          disabled={isExporting}
          className="px-3 py-1.5 rounded-lg bg-nexus-600 hover:bg-nexus-700 text-white text-xs font-bold flex items-center space-x-1.5 shadow-md shadow-nexus-500/20 transition disabled:opacity-50"
        >
          {isExporting ? (
            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          <span className="hidden sm:inline">Download PDF</span>
        </button>
      </div>
    </header>
  );
};
