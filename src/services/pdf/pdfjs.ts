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

export async function openPdf(data: ArrayBuffer) {
  const lib = await loadPdfJs();
  return lib.getDocument({ data, isEvalSupported: false }).promise;
}
