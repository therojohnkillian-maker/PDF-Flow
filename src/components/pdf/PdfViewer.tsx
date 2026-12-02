import { ChevronLeft, ChevronRight, Expand, Minimize, MoveHorizontal, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { loadPdfJs, openPdf } from '../../services/pdf/pdfjs';
import { LoadingPanel } from '../common/LoadingPanel';
import { useLoadingTask } from '../../services/loading';

interface Props {
  blob: Blob;
  initialPage: number;
  /** Changes whenever the reader asks to go to a page (search results, bookmarks). */
  goTo?: { page: number; n: number };
  query?: string;
  onPageChange: (page: number) => void;
}

const GAP = 18;

function PdfPage({ pdf, index, scale, visible, query, width, height }: { pdf: PDFDocumentProxy; index: number; scale: number; visible: boolean; query?: string; width: number; height: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: width, h: height });
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    setSize({ w: width, h: height });
  }, [width, height]);

  useEffect(() => {
    if (!visible) {
      // Release memory for pages far from the viewport.
      const c = canvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
      if (textRef.current) textRef.current.innerHTML = '';
      setRendered(false);
      return;
    }
    let task: RenderTask | null = null;
    let cancelled = false;
    (async () => {
      const lib = await loadPdfJs();
      const page = await pdf.getPage(index + 1);
      if (cancelled) return;
      const vp = page.getViewport({ scale });
      setSize({ w: vp.width, h: vp.height });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      task = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      try {
        await task.promise;
      } catch {
        return;
      }
      if (cancelled || !textRef.current) return;
      textRef.current.innerHTML = '';
      const textContent = await page.getTextContent();
      if (cancelled || !textRef.current) return;
      const layer = new lib.TextLayer({ textContentSource: textContent, container: textRef.current, viewport: vp });
      await layer.render();
      setRendered(true);
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, index, scale, visible]);

  useEffect(() => {
    const root = textRef.current;
    if (!root || !rendered) return;
    const needle = query?.trim().toLowerCase();
    root.querySelectorAll('span.match').forEach((s) => s.classList.remove('match'));
    if (!needle || needle.length < 2) return;
    const words = needle.split(/\s+/).filter((w) => w.length > 1);
    root.querySelectorAll<HTMLSpanElement>('span:not(.markedContent)').forEach((s) => {
      const t = s.textContent?.toLowerCase() ?? '';
      if (t.includes(needle) || (words.length > 1 && words.every((w) => t.includes(w)))) s.classList.add('match');
    });
  }, [query, rendered]);

  return (
    <div className="pdf-page" data-page={index} style={{ width: size.w, height: size.h, ['--scale-factor' as string]: scale }} aria-label={`Page ${index + 1}`}>
      <canvas ref={canvasRef} />
      <div ref={textRef} className="textLayer" />
      {visible && !rendered && (
        <div className="skeleton absolute inset-0 grid place-items-end p-4" data-page-loading>
          <span className="rounded-full bg-surface/80 px-2.5 py-1 font-sans text-[11px] font-medium text-muted">Rendering page {index + 1}…</span>
        </div>
      )}
    </div>
  );
}

export function PdfViewer({ blob, initialPage, goTo, query, onPageChange }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState({ w: 612, h: 792 });
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [containerW, setContainerW] = useState(800);
  const [page, setPage] = useState(initialPage);
  const [visibleRange, setVisibleRange] = useState<[number, number]>([0, 2]);
  const [fullscreen, setFullscreen] = useState(false);
  const pendingPage = useRef<number | null>(initialPage);
  const [prep, setPrep] = useState({ value: 0.05, ceiling: 0.3, label: 'Loading the PDF engine' });
  useLoadingTask('open-pdf', !pdf && !error, prep.value);

  useEffect(() => {
    let doc: PDFDocumentProxy | null = null;
    let alive = true;
    setPrep({ value: 0.05, ceiling: 0.3, label: 'Loading the PDF engine' });
    loadPdfJs()
      .then(() => {
        if (alive) setPrep({ value: 0.3, ceiling: 0.45, label: 'Reading the file' });
        return blob.arrayBuffer();
      })
      .then((buf) => {
        if (alive) setPrep({ value: 0.45, ceiling: 0.8, label: 'Opening the document' });
        return openPdf(buf, (f) => alive && setPrep({ value: 0.45 + f * 0.35, ceiling: 0.85, label: 'Opening the document' }));
      })
      .then(async (d) => {
        doc = d;
        if (!alive) return d.destroy();
        setPrep({ value: 0.85, ceiling: 0.97, label: `Preparing ${d.numPages} ${d.numPages === 1 ? 'page' : 'pages'}` });
        const p1 = await d.getPage(1);
        const vp = p1.getViewport({ scale: 1 });
        setBase({ w: vp.width, h: vp.height });
        setPdf(d);
      })
      .catch(() => alive && setError('This PDF could not be displayed.'));
    return () => {
      alive = false;
      void doc?.destroy();
    };
  }, [blob]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerW(el.clientWidth));
    ro.observe(el);
    setContainerW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const fitScale = Math.max(0.3, Math.min(3, (containerW - 32) / base.w));
  const scale = zoom === 'fit' ? fitScale : zoom;
  const pageH = base.h * scale;
  const pageW = base.w * scale;
  const numPages = pdf?.numPages ?? 0;

  const scrollToPage = useCallback(
    (p: number) => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTop = 24 + p * (pageH + GAP);
    },
    [pageH],
  );

  const updateFromScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !numPages) return;
    const stride = pageH + GAP;
    const top = el.scrollTop - 24;
    const current = Math.min(numPages - 1, Math.max(0, Math.floor((top + el.clientHeight * 0.35) / stride)));
    const first = Math.max(0, Math.floor(top / stride) - 2);
    const last = Math.min(numPages - 1, Math.ceil((top + el.clientHeight) / stride) + 2);
    setVisibleRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    setPage((p) => {
      if (p !== current) onPageChange(current);
      return current;
    });
  }, [numPages, pageH, onPageChange]);

  // Restore position once the document and layout are known, and keep it across zoom changes.
  useLayoutEffect(() => {
    if (!pdf) return;
    const target = pendingPage.current ?? page;
    pendingPage.current = null;
    scrollToPage(target);
    updateFromScroll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, scale]);

  useEffect(() => {
    if (goTo && pdf) {
      scrollToPage(goTo.page);
      updateFromScroll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goTo?.n, pdf]);

  const changeZoom = (next: 'fit' | number) => {
    pendingPage.current = page;
    setZoom(next);
  };

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await wrapRef.current?.requestFullscreen();
    } catch {
      /* refused */
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        scrollToPage(Math.min(numPages - 1, page + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        scrollToPage(Math.max(0, page - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, numPages, scrollToPage]);

  if (error) return <div className="grid h-full place-items-center p-8 text-sm text-danger">{error}</div>;

  return (
    <div ref={wrapRef} className="relative flex h-full flex-col bg-bg">
      <div ref={scrollRef} onScroll={updateFromScroll} className="min-h-0 flex-1 overflow-auto scrollbar-thin" tabIndex={0} aria-label="PDF pages">
        {!pdf ? (
          <LoadingPanel compact label={prep.label} value={prep.value} ceiling={prep.ceiling} />
        ) : (
          <div className="flex flex-col items-center px-4 pb-28 pt-6" style={{ gap: GAP, minWidth: pageW + 32 }}>
            {Array.from({ length: numPages }, (_, i) => (
              <PdfPage key={i} pdf={pdf} index={i} scale={scale} width={pageW} height={pageH} visible={i >= visibleRange[0] && i <= visibleRange[1]} query={query} />
            ))}
          </div>
        )}
      </div>
      {pdf && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-3">
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-line bg-surface/95 p-1 text-[13px] shadow-soft backdrop-blur" role="toolbar" aria-label="PDF controls">
            <button className="btn-icon" aria-label="Previous page" onClick={() => scrollToPage(Math.max(0, page - 1))}>
              <ChevronLeft size={17} />
            </button>
            <label className="flex items-center gap-1.5 px-1 tabular-nums text-muted">
              <span className="sr-only">Page number</span>
              <input
                key={page}
                defaultValue={page + 1}
                inputMode="numeric"
                className="w-10 rounded-md border border-line bg-bg px-1 py-0.5 text-center text-ink"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const n = parseInt((e.target as HTMLInputElement).value, 10);
                    if (n >= 1 && n <= numPages) scrollToPage(n - 1);
                  }
                }}
              />
              / {numPages}
            </label>
            <button className="btn-icon" aria-label="Next page" onClick={() => scrollToPage(Math.min(numPages - 1, page + 1))}>
              <ChevronRight size={17} />
            </button>
            <span className="mx-1 h-5 w-px bg-line" />
            <button className="btn-icon" aria-label="Zoom out" onClick={() => changeZoom(Math.max(0.4, Math.round((scale - 0.15) * 100) / 100))}>
              <ZoomOut size={17} />
            </button>
            <span className="w-11 text-center text-xs tabular-nums text-muted">{Math.round(scale * 100)}%</span>
            <button className="btn-icon" aria-label="Zoom in" onClick={() => changeZoom(Math.min(4, Math.round((scale + 0.15) * 100) / 100))}>
              <ZoomIn size={17} />
            </button>
            <button className="btn-icon" aria-label="Fit width" aria-pressed={zoom === 'fit'} onClick={() => changeZoom('fit')}>
              <MoveHorizontal size={17} />
            </button>
            {canFullscreen && (
              <button className="btn-icon" aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={toggleFullscreen}>
                {fullscreen ? <Minimize size={16} /> : <Expand size={16} />}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
