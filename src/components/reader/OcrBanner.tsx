import { useEffect, useRef, useState } from 'react';
import { ScanText } from 'lucide-react';
import type { BookMeta } from '../../types';
import { runOcr, saveOcrText, type OcrProgress } from '../../services/ocr/runOcr';
import { stopEngine } from '../../services/ocr/engine';
import { isAbort } from '../../services/importer';
import { storage } from '../../services/storage/db';
import { useToast } from '../common/Toast';

interface Props {
  book: BookMeta;
  /** Called after the text is saved, so the reader can reload the book as readable text. */
  onDone: () => void;
}

/** Shown for a scanned PDF (no text layer): offers to read the pages on this device. */
export function OcrBanner({ book, onDone }: Props) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const toast = useToast();

  useEffect(
    () => () => {
      abort.current?.abort();
      void stopEngine();
    },
    [],
  );

  async function start() {
    setError(null);
    setRunning(true);
    setProgress({ done: 0, total: book.pageCount ?? 0, label: 'Starting' });
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const result = await runOcr(book, setProgress, ctl.signal);
      await saveOcrText(book, result);
      await storage.savePosition({ bookId: book.id, chapter: 0, block: 0, sentence: 0, viewMode: 'reading', updatedAt: Date.now() });
      const skipped = result.blankPages;
      toast(
        skipped
          ? `The pages are read. ${skipped} ${skipped === 1 ? 'page had' : 'pages had'} no readable text (blank or too faint) and ${skipped === 1 ? 'was' : 'were'} left out.`
          : 'The pages are read.',
        'success',
      );
      // The reader loads the book again as readable text, so this banner goes away.
      onDone();
    } catch (e) {
      if (!isAbort(e)) setError((e as Error).message || 'OCR could not read this PDF.');
    } finally {
      abort.current = null;
      setRunning(false);
      setProgress(null);
    }
  }

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="border-b border-line bg-accent/30 px-4 py-3 text-[13px] leading-snug" role="note">
      <div className="flex gap-3">
        <ScanText size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <b className="font-semibold">No text found in this PDF.</b>{' '}
          <span className="text-muted">It looks like a scan, so Reading mode, search and narration need text. Read the pages on this device to add it. English only for now; the pages stay on your device and the first run downloads the text engine (about 7 MB).</span>
          {error && <p className="mt-1.5 text-danger" role="alert">{error}</p>}
          {running && progress && (
            <div className="mt-2.5">
              <div className="mb-1 text-[12px] text-muted" aria-live="polite">{progress.label}</div>
              <div className="h-[5px] overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Reading the scanned pages" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%`, transition: 'width 300ms ease-out' }} />
              </div>
            </div>
          )}
          <div className="mt-2.5 flex">
            {running ? (
              <button className="rounded-full border border-line px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-bg" onClick={() => abort.current?.abort()}>
                Cancel
              </button>
            ) : (
              <button className="rounded-full bg-primary px-3.5 py-1.5 text-[12.5px] font-medium text-onprimary hover:opacity-90" onClick={start}>
                Read the pages
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
