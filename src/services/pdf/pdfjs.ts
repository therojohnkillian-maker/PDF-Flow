// Lazily load PDF.js so it is only downloaded when a PDF is imported or opened.
import type * as PdfJs from 'pdfjs-dist';

let loader: Promise<typeof PdfJs> | null = null;

export function loadPdfJs(): Promise<typeof PdfJs> {
  if (!loader) {
    loader = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
  }
  return loader;
}

export async function openPdf(data: ArrayBuffer, onProgress?: (fraction: number) => void) {
  const lib = await loadPdfJs();
  const task = lib.getDocument({ data, isEvalSupported: false });
  if (onProgress) task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => total > 0 && onProgress(Math.min(1, loaded / total));
  return task.promise;
}
