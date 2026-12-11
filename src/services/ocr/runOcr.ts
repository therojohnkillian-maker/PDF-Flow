/**
 * OCR for scanned PDFs: render each page, read its text on this device, and turn the paragraphs into the same
 * chapters and sentences the reader and narration use. The result is saved with the book.
 */
import { storage } from '../storage/db';
import { abortError } from '../importer';
import { openPdf } from '../pdf/pdfjs';
import { outlineStarts, splitChapters } from '../pdf/extract';
import { cleanText, splitSentences } from '../../utils/text';
import { stopEngine, recognizeCanvas, type EngineStatus } from './engine';
import type { Block, BookContent, BookMeta, Chapter } from '../../types';

/** About 200 dpi for a letter-size page; smaller pages get a bigger scale, huge ones are capped so a phone can hold them. */
const TARGET_SIDE = 2200;
const MAX_SCALE = 2.4;

export interface OcrProgress {
  done: number;
  total: number;
  label: string;
}

export interface OcrResult {
  chapters: Chapter[];
  sentenceCount: number;
  pageCount: number;
  /** Mean recognition confidence across pages that had text, 0–100. */
  confidence: number;
  /** Pages where nothing readable was found. */
  blankPages: number;
}

/** Turn one page of OCR output into paragraphs: blank lines separate paragraphs, line breaks are joined. */
export function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => cleanText(p.replace(/-\n(?=[a-z])/g, '').replace(/\s*\n\s*/g, ' ')))
    .filter((p) => {
      const letters = p.replace(/[^\p{L}\p{N}]/gu, '');
      // Drop page numbers and specks that OCR reads from the page edges.
      return letters.length >= 3 && /\p{L}/u.test(p);
    });
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

/**
 * Read every page of a scanned PDF. Throws an AbortError when cancelled and a readable message when nothing
 * can be read. Always stops the engine and frees the PDF.
 */
export async function runOcr(
  book: BookMeta,
  onProgress: (p: OcrProgress) => void,
  signal: AbortSignal,
): Promise<OcrResult> {
  const blob = await storage.getFile(book.id);
  if (!blob) throw new Error('The original PDF is no longer on this device, so it can’t be read.');
  const pdf = await openPdf(await blob.arrayBuffer());
  const total = pdf.numPages;
  const blocks: Block[] = [];
  let sentenceCount = 0;
  let confidenceSum = 0;
  let confidencePages = 0;
  let blankPages = 0;
  let engineLabel = 'Loading the text engine';
  try {
    for (let i = 1; i <= total; i++) {
      if (signal.aborted) throw abortError();
      onProgress({ done: i - 1, total, label: `${engineLabel} · page ${i} of ${total}` });
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(MAX_SCALE, TARGET_SIDE / Math.max(base.width, base.height, 1), 2.5);
      const viewport = page.getViewport({ scale: Math.max(scale, 1) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This device can’t draw the page for reading.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      page.cleanup();
      const onStatus = (s: EngineStatus) => {
        engineLabel = s.label;
      };
      const { text, confidence } = await recognizeCanvas(canvas, onStatus);
      canvas.width = 0;
      canvas.height = 0;
      const paras = paragraphsOf(text);
      if (!paras.length) blankPages++;
      else {
        confidenceSum += confidence;
        confidencePages++;
      }
      for (const p of paras) {
        const sentences = splitSentences(p);
        if (!sentences.length) continue;
        blocks.push({ type: 'p', page: i - 1, sentences });
        sentenceCount += sentences.length;
      }
      onProgress({ done: i, total, label: `Reading page ${i} of ${total}` });
      await yieldToUi();
    }
    if (signal.aborted) throw abortError();
    if (!blocks.length) {
      throw new Error('No readable text was found. The pages may be blank or too faint, or the text may not be English, which is the only language supported for now.');
    }
    const chapters = splitChapters(blocks, await outlineStarts(pdf), total);
    return {
      chapters,
      sentenceCount,
      pageCount: total,
      confidence: confidencePages ? Math.round(confidenceSum / confidencePages) : 0,
      blankPages,
    };
  } finally {
    void pdf.destroy();
    await stopEngine();
  }
}

/** Save the recognised text as the book's text and make it a normal, readable book. */
export async function saveOcrText(book: BookMeta, result: OcrResult) {
  const content: BookContent = { id: book.id, chapters: result.chapters };
  await storage.replaceText(book.id, content, {
    hasText: true,
    ocr: true,
    chapterCount: result.chapters.length,
    sentenceCount: result.sentenceCount,
  });
}
