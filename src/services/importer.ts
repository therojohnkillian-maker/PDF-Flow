import type { BookContent, BookMeta } from '../types';
import { uid } from '../utils/format';
import { storage, requestPersistentStorage } from './storage/db';

export interface ImportProgress {
  fileName: string;
  stage: 'reading' | 'parsing' | 'saving' | 'done' | 'error';
  fraction: number;
  message: string;
}

export const abortError = () => new DOMException('Import cancelled', 'AbortError');
export const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError';

/** Read a file with real progress. Matters for large files and for files that the OS has to fetch from cloud storage. */
function readFile(file: File, onProgress: (f: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (typeof FileReader === 'undefined') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal?.addEventListener('abort', abort, { once: true });
    reader.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / Math.max(1, e.total));
    reader.onload = () => {
      signal?.removeEventListener('abort', abort);
      resolve(reader.result as ArrayBuffer);
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Couldn't read ${file.name}.`));
    reader.onabort = () => reject(abortError());
    reader.readAsArrayBuffer(file);
  });
}

function titleFromFile(name: string) {
  return name.replace(/\.(pdf|epub)$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
}

export function detectFormat(file: File): 'pdf' | 'epub' | null {
  const n = file.name.toLowerCase();
  if (n.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (n.endsWith('.epub') || file.type === 'application/epub+zip') return 'epub';
  return null;
}

export async function importFile(file: File, onProgress: (p: ImportProgress) => void, signal?: AbortSignal): Promise<BookMeta> {
  const format = detectFormat(file);
  // Every progress report is also a cancellation point, so long extractions stop promptly.
  const report = (stage: ImportProgress['stage'], fraction: number, message: string) => {
    if (signal?.aborted) throw abortError();
    onProgress({ fileName: file.name, stage, fraction, message });
  };
  if (!format) throw new Error(`${file.name} is not a PDF or EPUB file.`);

  report('reading', 0.01, 'Reading file');
  const buffer = await readFile(file, (f) => report('reading', 0.01 + f * 0.04, `Reading file · ${Math.round(f * 100)}%`), signal);
  const id = uid();
  let meta: BookMeta;
  let content: BookContent;

  if (format === 'pdf') {
    const [{ openPdf }, { extractPdf, renderCover }] = await Promise.all([import('./pdf/pdfjs'), import('./pdf/extract')]);
    let pdf;
    try {
      pdf = await openPdf(buffer.slice(0));
    } catch (e) {
      const msg = (e as Error)?.name === 'PasswordException' ? 'This PDF is password-protected. Remove the password and import it again.' : 'This PDF could not be opened. The file may be damaged.';
      throw new Error(msg);
    }
    report('parsing', 0.05, 'Rendering cover');
    const coverUrl = await renderCover(pdf);
    let result;
    try {
      result = await extractPdf(pdf, (f) => report('parsing', 0.05 + f * 0.85, `Extracting text · page ${Math.round(f * pdf.numPages)} of ${pdf.numPages}`));
    } finally {
      void pdf.destroy();
    }
    content = { id, chapters: result.chapters };
    meta = {
      id,
      title: result.title && result.title.length > 2 && !/^untitled|microsoft word/i.test(result.title) ? result.title : titleFromFile(file.name),
      author: result.author || 'Unknown author',
      format,
      fileName: file.name,
      size: file.size,
      addedAt: Date.now(),
      coverUrl,
      pageCount: result.pageCount,
      chapterCount: result.chapters.length,
      sentenceCount: result.chapters.reduce((n, c) => n + c.blocks.reduce((m, b) => m + b.sentences.length, 0), 0),
      hasText: result.hasText,
      progress: 0,
    };
  } else {
    const { parseEpub } = await import('./epub/parse');
    let result;
    try {
      result = await parseEpub(buffer, (f) => report('parsing', 0.05 + f * 0.85, 'Reading chapters'));
    } catch (e) {
      if (isAbort(e)) throw e;
      throw new Error((e as Error).message || 'This EPUB could not be read.');
    }
    content = { id, chapters: result.chapters };
    meta = {
      id,
      title: result.title !== 'Untitled' ? result.title : titleFromFile(file.name),
      author: result.author,
      format,
      fileName: file.name,
      size: file.size,
      addedAt: Date.now(),
      coverUrl: result.coverUrl,
      chapterCount: result.chapters.length,
      sentenceCount: result.chapters.reduce((n, c) => n + c.blocks.reduce((m, b) => m + b.sentences.length, 0), 0),
      hasText: true,
      progress: 0,
    };
  }

  report('saving', 0.95, 'Saving to this device');
  if (signal?.aborted) throw abortError();
  await storage.addBook(meta, new Blob([buffer], { type: format === 'pdf' ? 'application/pdf' : 'application/epub+zip' }), content);
  void requestPersistentStorage();
  report('done', 1, meta.hasText ? 'Ready' : 'Imported · no text layer found');
  return meta;
}
