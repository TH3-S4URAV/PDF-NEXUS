import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  PageInspection,
  SelectedTextElement,
  ActiveTool,
  EditorMode,
  TextSpan,
  ImageElement,
} from '../../types/pdf';
import { api } from '../../services/api';
import { Trash2 } from 'lucide-react';

// Configure PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface CanvasViewportProps {
  documentId: string;
  docVersion: number;
  currentPage: number;
  zoom: number;
  pageData: PageInspection | null;
  activeTool: ActiveTool;
  editorMode: EditorMode;
  selectedText: SelectedTextElement | null;
  onSelectText: (element: SelectedTextElement) => void;
  onAddNewText: (x: number, y: number, text?: string) => void;
  onAddAnnotation: (type: string, rect?: number[], points?: number[][]) => void;
  onApplyQuickEdit: (newText: string) => void;
  onDeleteImage: (image: ImageElement) => void;
}

export const CanvasViewport: React.FC<CanvasViewportProps> = ({
  documentId,
  docVersion,
  currentPage,
  zoom,
  pageData,
  activeTool,
  selectedText,
  onSelectText,
  onAddNewText,
  onAddAnnotation,
  onApplyQuickEdit,
  onDeleteImage,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [viewportDims, setViewportDims] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [hoveredSpan, setHoveredSpan] = useState<TextSpan | null>(null);
  const [hoveredImage, setHoveredImage] = useState<ImageElement | null>(null);
  const [inlineEditing, setInlineEditing] = useState(false);
  const [inlineEditText, setInlineEditText] = useState('');

  // Pending Add Text inline prompt
  const [pendingAddTextPos, setPendingAddTextPos] = useState<{ x: number; y: number } | null>(null);
  const [pendingAddTextValue, setPendingAddTextValue] = useState('');

  // Freehand drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [currentStroke, setCurrentStroke] = useState<number[][]>([]);

  // Drag rectangle state for Highlight & Shape tools
  const [dragRectStart, setDragRectStart] = useState<[number, number] | null>(null);
  const [dragRectEnd, setDragRectEnd] = useState<[number, number] | null>(null);

  // Load PDF Document (re-fetches whenever documentId or docVersion changes)
  useEffect(() => {
    let isCancelled = false;
    const loadPdf = async () => {
      try {
        const fileUrl = api.getPDFFileUrl(documentId, docVersion);
        const loadingTask = pdfjsLib.getDocument({
          url: fileUrl,
          cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
          cMapPacked: true,
        });
        const doc = await loadingTask.promise;
        if (!isCancelled) {
          setPdfDoc(doc);
        }
      } catch (err) {
        console.error('Error loading PDF document:', err);
      }
    };
    loadPdf();
    return () => {
      isCancelled = true;
    };
  }, [documentId, docVersion]);

  // Render Page to Canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let renderTask: any = null;

    const render = async () => {
      try {
        setIsRendering(true);
        const safePage = Math.max(1, Math.min(currentPage, pdfDoc.numPages || 1));
        const page = await pdfDoc.getPage(safePage);
        const viewport = page.getViewport({ scale: zoom });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        // Support High-DPI screens
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        setViewportDims({ width: viewport.width, height: viewport.height });

        renderTask = page.render({
          canvasContext: ctx,
          viewport: viewport,
        });
        await renderTask.promise;
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          console.error('Render error:', err);
        }
      } finally {
        setIsRendering(false);
      }
    };

    render();
    return () => {
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, currentPage, zoom]);

  const pdfToScreenScale = pageData ? viewportDims.width / pageData.width : zoom;

  const getPdfCoords = (e: React.MouseEvent<HTMLDivElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - rect.left) / pdfToScreenScale, (e.clientY - rect.top) / pdfToScreenScale];
  };

  // Handle canvas click for add_text
  const handleCanvasContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === 'add_text') {
      const [clickX, clickY] = getPdfCoords(e);
      setPendingAddTextPos({ x: clickX, y: clickY });
      setPendingAddTextValue('');
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === 'draw') {
      const [x, y] = getPdfCoords(e);
      setIsDrawing(true);
      setCurrentStroke([[x, y]]);
    } else if (activeTool === 'highlight' || activeTool === 'shape') {
      const [x, y] = getPdfCoords(e);
      setDragRectStart([x, y]);
      setDragRectEnd([x, y]);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDrawing && activeTool === 'draw') {
      const [x, y] = getPdfCoords(e);
      setCurrentStroke((prev) => [...prev, [x, y]]);
    } else if (dragRectStart && (activeTool === 'highlight' || activeTool === 'shape')) {
      const [x, y] = getPdfCoords(e);
      setDragRectEnd([x, y]);
    }
  };

  const handleMouseUp = () => {
    if (isDrawing && activeTool === 'draw') {
      setIsDrawing(false);
      if (currentStroke.length > 1) {
        onAddAnnotation('draw', undefined, currentStroke);
      }
      setCurrentStroke([]);
    } else if (dragRectStart && dragRectEnd && (activeTool === 'highlight' || activeTool === 'shape')) {
      const x0 = Math.min(dragRectStart[0], dragRectEnd[0]);
      const y0 = Math.min(dragRectStart[1], dragRectEnd[1]);
      const x1 = Math.max(dragRectStart[0], dragRectEnd[0]);
      const y1 = Math.max(dragRectStart[1], dragRectEnd[1]);
      setDragRectStart(null);
      setDragRectEnd(null);
      if (x1 - x0 > 6 && y1 - y0 > 6) {
        onAddAnnotation(activeTool === 'highlight' ? 'highlight' : 'rect', [x0, y0, x1, y1]);
      }
    }
  };

  const previewRect =
    dragRectStart && dragRectEnd
      ? {
          left: Math.min(dragRectStart[0], dragRectEnd[0]) * pdfToScreenScale,
          top: Math.min(dragRectStart[1], dragRectEnd[1]) * pdfToScreenScale,
          width: Math.abs(dragRectEnd[0] - dragRectStart[0]) * pdfToScreenScale,
          height: Math.abs(dragRectEnd[1] - dragRectStart[1]) * pdfToScreenScale,
        }
      : null;

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 p-3 sm:p-6 flex justify-center items-start transition-colors select-none"
    >
      <div
        onClick={handleCanvasContainerClick}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        style={{ width: viewportDims.width, height: viewportDims.height }}
        className={`relative bg-white shadow-2xl rounded-sm transition-all flex-shrink-0 ${
          activeTool === 'draw' || activeTool === 'highlight' || activeTool === 'shape'
            ? 'cursor-crosshair'
            : activeTool === 'add_text'
            ? 'cursor-text'
            : 'cursor-default'
        }`}
      >
        {/* PDF Canvas Rendering Layer */}
        <canvas ref={canvasRef} className="block w-full h-full" />

        {/* Loading Spinner Indicator */}
        {isRendering && (
          <div className="absolute top-3 right-3 px-2 py-1 bg-black/60 backdrop-blur rounded text-[11px] text-white flex items-center space-x-1.5 z-30">
            <div className="w-2.5 h-2.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            <span>Rendering</span>
          </div>
        )}

        {/* Freehand Drawing Preview SVG */}
        {isDrawing && currentStroke.length > 1 && (
          <svg className="absolute inset-0 w-full h-full pointer-events-none z-20">
            <polyline
              points={currentStroke
                .map((p) => `${p[0] * pdfToScreenScale},${p[1] * pdfToScreenScale}`)
                .join(' ')}
              fill="none"
              stroke="#7c3aed"
              strokeWidth={3 * zoom}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {/* Drag Preview Rectangle for Highlight / Shape */}
        {previewRect && (
          <div
            style={previewRect}
            className={`absolute pointer-events-none z-20 ${
              activeTool === 'highlight'
                ? 'bg-amber-300/45 border border-amber-500'
                : 'border-2 border-nexus-500 bg-nexus-500/10'
            }`}
          />
        )}

        {/* Inline Add New Text Popover */}
        {pendingAddTextPos && (
          <div
            style={{
              left: `${pendingAddTextPos.x * pdfToScreenScale}px`,
              top: `${pendingAddTextPos.y * pdfToScreenScale}px`,
            }}
            onClick={(e) => e.stopPropagation()}
            className="absolute z-50 flex items-center shadow-xl rounded-lg bg-white dark:bg-slate-900 border border-nexus-500 p-1.5 min-w-[230px]"
          >
            <input
              autoFocus
              type="text"
              value={pendingAddTextValue}
              onChange={(e) => setPendingAddTextValue(e.target.value)}
              placeholder="Type text & press Enter..."
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pendingAddTextValue.trim()) {
                  onAddNewText(pendingAddTextPos.x, pendingAddTextPos.y, pendingAddTextValue);
                  setPendingAddTextPos(null);
                } else if (e.key === 'Escape') {
                  setPendingAddTextPos(null);
                }
              }}
              className="flex-1 text-xs px-2 py-1 rounded bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white border-none focus:outline-none"
            />
            <button
              onClick={() => {
                if (pendingAddTextValue.trim()) {
                  onAddNewText(pendingAddTextPos.x, pendingAddTextPos.y, pendingAddTextValue);
                }
                setPendingAddTextPos(null);
              }}
              className="ml-1 px-2.5 py-1 bg-nexus-600 text-white rounded text-[11px] font-bold hover:bg-nexus-700"
            >
              Add
            </button>
          </div>
        )}

        {/* Interactive Overlay Layer (Text Spans + Image Elements) */}
        {pageData && activeTool !== 'draw' && activeTool !== 'highlight' && activeTool !== 'shape' && (
          <div className="absolute inset-0 pointer-events-none z-10">
            {/* Image Elements Overlay */}
            {pageData.images.map((img, idx) => {
              const left = img.bbox[0] * pdfToScreenScale;
              const top = img.bbox[1] * pdfToScreenScale;
              const width = Math.max(20, (img.bbox[2] - img.bbox[0]) * pdfToScreenScale);
              const height = Math.max(20, (img.bbox[3] - img.bbox[1]) * pdfToScreenScale);
              const isImgHover = hoveredImage === img;

              return (
                <div
                  key={`img_${img.xref}_${idx}`}
                  style={{ left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` }}
                  onMouseEnter={() => setHoveredImage(img)}
                  onMouseLeave={() => {
                    if (hoveredImage === img) setHoveredImage(null);
                  }}
                  className={`absolute pointer-events-auto transition-all ${
                    isImgHover ? 'ring-2 ring-indigo-500 bg-indigo-500/5' : ''
                  }`}
                >
                  {isImgHover && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteImage(img);
                      }}
                      className="absolute top-1 right-1 px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold flex items-center space-x-1 shadow-md z-30"
                      title="Delete Image"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              );
            })}

            {/* Text Spans Overlay */}
            {pageData.blocks.map((block) => (
              <React.Fragment key={block.id}>
                {block.lines.map((line, lineIdx) => (
                  <React.Fragment key={`${block.id}_l${lineIdx}`}>
                    {line.spans.map((span, spanIdx) => {
                      const isHovered = hoveredSpan === span;
                      const isSelected = selectedText?.span === span;

                      const left = span.bbox[0] * pdfToScreenScale;
                      const top = span.bbox[1] * pdfToScreenScale;
                      const width = Math.max(12, (span.bbox[2] - span.bbox[0]) * pdfToScreenScale);
                      const height = Math.max(10, (span.bbox[3] - span.bbox[1]) * pdfToScreenScale);

                      return (
                        <div
                          key={`${block.id}_s${spanIdx}`}
                          style={{
                            left: `${left}px`,
                            top: `${top}px`,
                            width: `${width}px`,
                            height: `${height}px`,
                          }}
                          onMouseEnter={() => setHoveredSpan(span)}
                          onMouseLeave={() => {
                            if (hoveredSpan === span) setHoveredSpan(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (activeTool === 'add_text') return;
                            onSelectText({
                              pageNumber: currentPage,
                              blockId: block.id,
                              spanIndex: spanIdx,
                              lineIndex: lineIdx,
                              span: span,
                              currentText: span.text,
                              fontFamily: span.font,
                              fontSize: span.size,
                              fontColor: span.color,
                              isBold: span.is_bold,
                              isItalic: span.is_italic,
                              alignment: 'left',
                              backgroundColor: '#ffffff',
                            });
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setInlineEditing(true);
                            setInlineEditText(span.text);
                          }}
                          className={`absolute pointer-events-auto cursor-text rounded-[2px] transition-all duration-75 group ${
                            isSelected
                              ? 'ring-2 ring-nexus-500 bg-nexus-500/20 shadow-sm'
                              : isHovered
                              ? 'ring-1 ring-nexus-400 bg-nexus-400/10'
                              : activeTool === 'text_edit'
                              ? 'hover:ring-1 hover:ring-nexus-400/70 hover:bg-nexus-400/5'
                              : ''
                          }`}
                          title={`Click to edit: "${span.text}" (${span.font}, ${span.size}pt)`}
                        >
                          {/* Inline Double-Click Quick Editor */}
                          {isSelected && inlineEditing && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute -top-1 -left-1 z-50 flex items-center shadow-xl rounded-lg bg-white dark:bg-slate-900 border border-nexus-500 p-1 min-w-[210px]"
                            >
                              <input
                                autoFocus
                                type="text"
                                value={inlineEditText}
                                onChange={(e) => setInlineEditText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    onApplyQuickEdit(inlineEditText);
                                    setInlineEditing(false);
                                  } else if (e.key === 'Escape') {
                                    setInlineEditing(false);
                                  }
                                }}
                                className="flex-1 text-xs px-2 py-1 rounded bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white border-none focus:outline-none font-mono"
                              />
                              <button
                                onClick={() => {
                                  onApplyQuickEdit(inlineEditText);
                                  setInlineEditing(false);
                                }}
                                className="ml-1 px-2 py-1 bg-nexus-600 text-white rounded text-[11px] font-bold hover:bg-nexus-700"
                              >
                                Save
                              </button>
                            </div>
                          )}

                          {/* Hover Tooltip showing Font Name and Size */}
                          {isHovered && !isSelected && (
                            <div className="absolute -top-6 left-0 bg-slate-900 text-white text-[10px] font-sans px-1.5 py-0.5 rounded shadow whitespace-nowrap pointer-events-none z-30">
                              {span.font} • {span.size}pt
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </React.Fragment>
                ))}
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
