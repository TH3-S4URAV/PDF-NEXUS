import React, { useState, useRef } from 'react';
import {
  FileText,
  UploadCloud,
  Sparkles,
  Layers,
  Shield,
  ArrowRight,
  Clock,
  Trash2,
  Zap,
  Moon,
  Sun,
  Cpu,
  FileOutput,
  FileSpreadsheet,
  Lock,
  Search,
  CheckCircle2,
  HelpCircle,
  X,
  Smartphone,
  Download,
} from 'lucide-react';
import { api } from '../../services/api';

interface DashboardProps {
  onOpenDocument: (docId: string) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  onOpenDocument,
  isDark,
  onToggleTheme,
}) => {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [recentDocs, setRecentDocs] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [engineStatus, setEngineStatus] = useState<'waking' | 'ready'>('waking');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isNativeApp =
    typeof window !== 'undefined' && Boolean((window as any).Capacitor?.isNativePlatform?.());

  React.useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const wakeBackend = async () => {
      const ok = await api.checkHealth();
      if (!active) return;
      if (ok) {
        setEngineStatus('ready');
        api.listDocuments().then((docs) => {
          if (active) setRecentDocs(docs);
        }).catch(() => {});
      } else {
        setEngineStatus('waking');
        timer = setTimeout(wakeBackend, 4000);
      }
    };

    wakeBackend();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const handleFileUpload = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setUploadError('Please upload a valid PDF document (.pdf).');
      return;
    }
    setUploadError(null);
    setIsUploading(true);

    try {
      const res = await api.uploadDocument(file);
      if (res.success && res.document_id) {
        onOpenDocument(res.document_id);
      }
    } catch (err: any) {
      setUploadError(err.message || 'Failed to upload document');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteDoc = async (e: React.MouseEvent, docId: string) => {
    e.stopPropagation();
    try {
      await api.deleteDocument(docId);
      setRecentDocs((prev) => prev.filter((d) => d.id !== docId));
    } catch (err) {
      console.error(err);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  const filteredDocs = recentDocs.filter((doc) =>
    doc.filename?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen overflow-y-auto bg-gradient-to-b from-slate-50 via-white to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 transition-colors">
      {/* Top Navbar */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-nexus-600 to-indigo-500 flex items-center justify-center text-white shadow-lg shadow-nexus-500/30">
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <span className="text-xl font-black tracking-tight text-slate-900 dark:text-white">
                PDF <span className="text-nexus-500">NEXUS</span>
              </span>
              <span className="ml-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-nexus-100 dark:bg-nexus-900/50 text-nexus-600 dark:text-nexus-400 border border-nexus-200 dark:border-nexus-800 uppercase tracking-widest">
                v1.0 Pro
              </span>
            </div>
          </div>

          <nav className="hidden md:flex items-center space-x-6 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <a href="#toolkit" className="hover:text-nexus-500 transition">
              PDF Tools
            </a>
            <a href="#features" className="hover:text-nexus-500 transition">
              Text Editing
            </a>
            <a href="#faq" className="hover:text-nexus-500 transition">
              FAQ
            </a>
            <button
              onClick={() => setIsPrivacyOpen(true)}
              className="hover:text-nexus-500 transition"
            >
              Privacy
            </button>
          </nav>

          <div className="flex items-center space-x-2 sm:space-x-3">
            {!isNativeApp && (
              <a
                href="/PDF-NEXUS-v1.0.0.apk"
                download="PDF-NEXUS-v1.0.0.apk"
                className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-nexus-600 hover:bg-nexus-700 text-white text-xs font-bold shadow-sm shadow-nexus-500/20 transition"
                title="Download PDF NEXUS Android APK (v1.0)"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Android App</span>
                <Download className="w-3 h-3 sm:hidden" />
              </a>
            )}
            <button
              onClick={onToggleTheme}
              className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
              title="Toggle Theme"
              aria-label="Toggle Dark or Light Mode"
            >
              {isDark ? (
                <Sun className="w-5 h-5 text-amber-400" />
              ) : (
                <Moon className="w-5 h-5 text-slate-600" />
              )}
            </button>
            <div
              className={`flex items-center space-x-2 text-xs font-medium px-3 py-1.5 rounded-lg border ${
                engineStatus === 'ready'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800'
              }`}
              title={
                engineStatus === 'ready'
                  ? 'Backend PDF Engine is online and ready'
                  : 'Waking up free-tier cloud PDF engine (~20-40s on first visit)'
              }
            >
              <span
                className={`w-2 h-2 rounded-full animate-pulse ${
                  engineStatus === 'ready' ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              ></span>
              <span className="hidden sm:inline">
                {engineStatus === 'ready' ? 'Engine Ready' : 'Waking Engine...'}
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-16">
        {/* Hero Section */}
        <section className="text-center max-w-3xl mx-auto space-y-4">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-nexus-50 dark:bg-nexus-950/80 border border-nexus-200 dark:border-nexus-800 text-nexus-600 dark:text-nexus-400 text-xs font-semibold">
            <Zap className="w-3.5 h-3.5 text-nexus-500" />
            <span>Precision Vector PDF Editing & Typography Matching</span>
          </div>
          <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            The Professional Online <br />
            <span className="bg-gradient-to-r from-nexus-500 via-indigo-500 to-purple-500 bg-clip-text text-transparent">
              PDF Text & Document Editor
            </span>
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-base sm:text-lg">
            Directly edit existing PDF text, fonts, images, and pages online with true vector redaction, English &amp; Hindi OCR, and Word/Excel/PowerPoint conversions — free, fast, and no installation required.
          </p>
        </section>

        {/* Upload Zone */}
        <section aria-label="Upload PDF Document" className="max-w-2xl mx-auto -mt-8">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer relative overflow-hidden rounded-2xl border-2 border-dashed p-10 text-center transition-all duration-300 shadow-xl ${
              isDragOver
                ? 'border-nexus-500 bg-nexus-50/50 dark:bg-nexus-950/30 scale-[1.01]'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-nexus-400 hover:bg-slate-50/50 dark:hover:bg-slate-800/50'
            }`}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0])}
              accept=".pdf"
              className="hidden"
            />
            <div className="flex flex-col items-center justify-center space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-nexus-50 dark:bg-nexus-950 text-nexus-600 dark:text-nexus-400 flex items-center justify-center ring-8 ring-nexus-50/50 dark:ring-nexus-950/50">
                {isUploading ? (
                  <div className="w-8 h-8 border-4 border-nexus-500 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <UploadCloud className="w-8 h-8" />
                )}
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {isUploading
                    ? 'Inspecting & Parsing PDF Geometry...'
                    : 'Drop your PDF here, or click to browse'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Supports multi-page documents, embedded fonts, scans &amp; images (up to 50MB)
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-4 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="flex items-center">
                  <Shield className="w-3.5 h-3.5 text-emerald-500 mr-1" /> Private &amp; Secure Processing
                </span>
                <span className="flex items-center">
                  <Sparkles className="w-3.5 h-3.5 text-nexus-500 mr-1" /> Direct Text Mode &amp; True Redaction
                </span>
              </div>
            </div>
          </div>

          {uploadError && (
            <div className="mt-4 p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl text-red-600 dark:text-red-400 text-sm flex items-center justify-center">
              {uploadError}
            </div>
          )}

          {!isNativeApp && (
            <div className="mt-5 p-4 rounded-2xl bg-gradient-to-r from-nexus-50 via-white to-indigo-50 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/40 border border-nexus-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center space-x-3 text-center sm:text-left">
                <div className="w-10 h-10 rounded-xl bg-nexus-600 text-white flex items-center justify-center flex-shrink-0 shadow-md shadow-nexus-500/20">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    PDF NEXUS for Android
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Install the official Android app (v1.0 • 3.5 MB) for direct mobile PDF editing &amp; downloads
                  </p>
                </div>
              </div>
              <a
                href="/PDF-NEXUS-v1.0.0.apk"
                download="PDF-NEXUS-v1.0.0.apk"
                className="inline-flex items-center space-x-2 px-4 py-2 rounded-xl bg-nexus-600 hover:bg-nexus-700 text-white text-xs font-bold shadow-md shadow-nexus-500/20 transition flex-shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>Download APK</span>
              </a>
            </div>
          )}
        </section>

        {/* Recent Documents Section */}
        {recentDocs.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center">
                <Clock className="w-5 h-5 text-nexus-500 mr-2" />
                Recent Documents ({filteredDocs.length})
              </h2>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search recent PDFs..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-nexus-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredDocs.map((doc) => (
                <div
                  key={doc.id}
                  onClick={() => onOpenDocument(doc.id)}
                  className="cursor-pointer group p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-nexus-500 hover:shadow-md transition-all flex items-center space-x-4"
                >
                  <div className="w-12 h-16 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 group-hover:text-nexus-500 transition-colors flex-shrink-0">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate group-hover:text-nexus-500 transition-colors">
                      {doc.filename}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {doc.page_count} page{doc.page_count > 1 ? 's' : ''} •{' '}
                      {(doc.file_size / 1024).toFixed(1)} KB
                    </p>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5">
                      {new Date(doc.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="flex items-center space-x-1">
                    <button
                      onClick={(e) => handleDeleteDoc(e, doc.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
                      title="Delete Document"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <ArrowRight className="w-5 h-5 text-slate-300 dark:text-slate-600 group-hover:text-nexus-500 group-hover:translate-x-1 transition-all" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Feature Tools Grid */}
        <section id="toolkit" className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center">
              <Layers className="w-5 h-5 text-nexus-500 mr-2" />
              Integrated PDF Toolkit
            </h2>
            <span className="text-xs text-slate-500">10+ Professional Document Engines</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { title: 'Direct Text Edit', icon: FileText, color: 'text-blue-500', desc: 'Edit original words' },
              { title: 'PDF to Word', icon: FileOutput, color: 'text-indigo-500', desc: 'DOCX conversion' },
              { title: 'PDF to Excel', icon: FileSpreadsheet, color: 'text-emerald-500', desc: 'Extract tables' },
              { title: 'OCR Engine', icon: Cpu, color: 'text-purple-500', desc: 'English & Hindi' },
              { title: 'Compress PDF', icon: Zap, color: 'text-amber-500', desc: 'Reduce file size' },
              { title: 'Protect & Sign', icon: Lock, color: 'text-rose-500', desc: 'AES-256 encryption' },
            ].map((tool, idx) => (
              <article
                key={idx}
                onClick={() => fileInputRef.current?.click()}
                className="group cursor-pointer p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-nexus-500 hover:shadow-lg dark:hover:border-nexus-500 transition-all"
              >
                <tool.icon className={`w-6 h-6 ${tool.color} mb-2 group-hover:scale-110 transition-transform`} />
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">{tool.title}</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{tool.desc}</p>
              </article>
            ))}
          </div>
        </section>

        {/* SEO Feature Deep-Dive Section */}
        <section id="features" className="grid md:grid-cols-3 gap-6">
          <article className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <CheckCircle2 className="w-6 h-6 text-nexus-500" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Edit Existing PDF Text Directly
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Click any sentence or word in your uploaded PDF to inspect its original font family, size, color, and weight. Rewrite text with Mode A (Direct Stream Edit) or Mode B (True Redaction &amp; Matched Typography Overlay).
            </p>
          </article>
          <article className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <Cpu className="w-6 h-6 text-purple-500" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Searchable OCR in English &amp; Hindi
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Automatically detect scanned PDF pages and convert image-only documents into searchable, selectable PDFs while keeping the original scan appearance untouched.
            </p>
          </article>
          <article className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <Shield className="w-6 h-6 text-emerald-500" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Complete PDF Suite &amp; AES-256 Security
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Convert PDFs to Word, Excel, PowerPoint, and PNGs. Reorder, rotate, duplicate, or delete pages, draw signatures, add watermarks, compress files, and encrypt PDFs with AES-256 passwords.
            </p>
          </article>
        </section>

        {/* FAQ Section for Users & Search Engines */}
        <section id="faq" className="space-y-4">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center">
            <HelpCircle className="w-5 h-5 text-nexus-500 mr-2" />
            Frequently Asked Questions
          </h2>
          <div className="grid md:grid-cols-2 gap-4">
            {[
              {
                q: 'Can I edit existing text in a PDF without installing software?',
                a: 'Yes! PDF NEXUS works directly in your desktop or mobile browser. Upload your PDF, click any existing text, and modify its wording, font size, color, bold/italic style, or alignment.',
              },
              {
                q: 'What is the difference between Direct Edit Mode and Overlay Redact Mode?',
                a: 'Direct Edit Mode modifies the underlying vector text stream directly. Overlay Redact Mode permanently removes the original glyphs from the PDF (true redaction) and places matched typography in its exact position.',
              },
              {
                q: 'Does PDF NEXUS support scanned documents and Hindi text?',
                a: 'Yes, the built-in OCR engine detects scanned pages and recognizes both English and Hindi (Devanagari) text to produce searchable PDFs.',
              },
              {
                q: 'Are my uploaded PDF documents kept private?',
                a: 'Your documents are processed directly by the PDF NEXUS engine without uploading them to unrelated third-party services, and you can delete your documents anytime.',
              },
            ].map((item, idx) => (
              <div
                key={idx}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
              >
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{item.q}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.a}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-8 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center space-x-2">
            <span className="font-bold text-slate-800 dark:text-slate-200">PDF NEXUS</span>
            <span>• Online PDF Editor &amp; Document Management Platform</span>
          </div>
          <div className="flex items-center space-x-4">
            {!isNativeApp && (
              <a
                href="/PDF-NEXUS-v1.0.0.apk"
                download="PDF-NEXUS-v1.0.0.apk"
                className="hover:text-nexus-500 font-semibold"
              >
                Android APK
              </a>
            )}
            <button onClick={() => setIsPrivacyOpen(true)} className="hover:text-nexus-500">
              Privacy Policy
            </button>
            <a href="#toolkit" className="hover:text-nexus-500">
              PDF Tools
            </a>
            <a href="#faq" className="hover:text-nexus-500">
              FAQ
            </a>
          </div>
        </div>
      </footer>

      {/* Privacy Policy Modal */}
      {isPrivacyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center">
                <Shield className="w-4 h-4 text-emerald-500 mr-2" />
                PDF NEXUS Privacy &amp; Security Policy
              </h3>
              <button
                onClick={() => setIsPrivacyOpen(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-2.5 leading-relaxed">
              <p>
                <strong>Local &amp; Direct Processing:</strong> PDF NEXUS processes uploaded files directly on its dedicated PDF engine without sharing them with external third-party PDF services.
              </p>
              <p>
                <strong>True Redaction:</strong> When redacting text in Overlay Redact Mode, underlying vector text is physically excised from the PDF stream rather than merely covered visually.
              </p>
              <p>
                <strong>File Validation &amp; Deletion:</strong> Uploaded files are verified via magic-byte headers (`%PDF-`) and stored with sanitized UUID filenames. You can delete any document from Recent Documents at any time.
              </p>
              <p>
                <strong>Optional AI Features:</strong> Document text is only sent to an AI provider if you explicitly click an AI action (Summarize, Ask PDF, Translate) and an AI API key is configured.
              </p>
            </div>
            <div className="flex justify-end pt-2">
              <button
                onClick={() => setIsPrivacyOpen(false)}
                className="px-4 py-2 rounded-xl bg-nexus-600 text-white text-xs font-bold hover:bg-nexus-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
