/**
 * OCR for scanned PDFs: render each page, read its text on this device, and turn the paragraphs into the same
 * chapters and sentences the reader and narration use. The result is saved with the book.
 */
import { storage } from '../storage/db';
import { abortError } from '../importer';
import { openPdf } from '../pdf/pdfjs';
import { outlineStarts, splitChapters } from '../pdf/extract';
import { cleanText, splitSentences } from '../../utils/text';
import { stopEngine, recognizeCanvas, type EngineStatus, type OcrLayoutBlock, type OcrLine } from './engine';
import type { Block, BlockType, BookContent, BookMeta, Chapter } from '../../types';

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

/** A paragraph read from one page, with the size of its lines so headings can be told apart. */
export interface OcrPara {
  text: string;
  page: number;
  /** Median line height in PDF points (0 when the engine gave no layout). */
  size: number;
  lines: number;
}

/** A change in line height at least this big (the smallest heading step) starts a new paragraph. */
const SIZE_STEP = 1.25;

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The paragraphs of one page. With the engine's layout, each paragraph keeps its line height (divided by the
 * drawing scale, so pages drawn at different scales compare); without it, the plain text is split on blank lines.
 */
export function pageParagraphs(text: string, blocks: OcrLayoutBlock[] | null | undefined, page: number, scale: number): OcrPara[] {
  if (!blocks?.length) return paragraphsOf(text).map((t) => ({ text: t, page, size: 0, lines: 1 }));
  const out: OcrPara[] = [];
  const heightOf = (l: OcrLine) => Math.max(0, (l.rowAttributes?.rowHeight || l.bbox.y1 - l.bbox.y0) / scale);
  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      const lines = (para.lines ?? []).filter((l) => l.text.trim());
      // The engine can put a heading in the same paragraph as the text before or after it. Split wherever
      // the type size changes as much as a heading's does, so each run of lines has one size.
      const runs: OcrLine[][] = [];
      for (const l of lines) {
        const run = runs[runs.length - 1];
        const prev = run?.[run.length - 1];
        const a = prev ? heightOf(prev) : 0;
        const b = heightOf(l);
        if (run && (!a || !b || Math.max(a, b) / Math.min(a, b) < SIZE_STEP)) run.push(l);
        else runs.push([l]);
      }
      for (const run of runs) {
        const [clean] = paragraphsOf(run.map((l) => l.text.trim()).join('\n'));
        if (!clean) continue;
        out.push({ text: clean, page, size: median(run.map(heightOf).filter((h) => h > 0)), lines: run.length });
      }
    }
  }
  return out;
}

/**
 * Headings, by line height against the body text, like Reading mode does for PDFs with text: about 1.55× the
 * body is a chapter heading (h1), about 1.25× a section heading (h2). A heading is at most three lines and short.
 */
export function classifyParagraphs(paras: OcrPara[]): BlockType[] {
  // Body size: the lines of paragraphs with more than one line (headings rarely wrap), else every paragraph.
  const multi = paras.filter((p) => p.size > 0 && p.lines > 1).flatMap((p) => Array<number>(p.lines).fill(p.size));
  const body = median(multi.length ? multi : paras.filter((p) => p.size > 0).map((p) => p.size));
  return paras.map((p) => {
    if (!body || !p.size || p.lines > 3 || p.text.length >= 140) return 'p';
    // A full sentence in large type (a pull quote, say) isn't a heading.
    if (/[.!?]["”’]?$/.test(p.text) && p.text.split(/\s+/).length > 8) return 'p';
    const ratio = p.size / body;
    return ratio >= 1.55 ? 'h1' : ratio >= 1.25 ? 'h2' : 'p';
  });
}

/** Paragraphs to reader blocks: headings are one line each, and a title split over two paragraphs is joined. */
export function ocrBlocks(paras: OcrPara[]): Block[] {
  const types = classifyParagraphs(paras);
  const blocks: Block[] = [];
  paras.forEach((p, i) => {
    const type = types[i];
    const last = blocks[blocks.length - 1];
    if (type !== 'p') {
      const title = cleanText(p.text);
      if (last && last.type === type && last.page === p.page && last.sentences[0].length + title.length < 160) {
        last.sentences = [`${last.sentences[0]} ${title}`];
      } else if (title) blocks.push({ type, page: p.page, sentences: [title] });
      return;
    }
    const sentences = splitSentences(p.text);
    if (sentences.length) blocks.push({ type: 'p', page: p.page, sentences });
  });
  return blocks;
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
  const paras: OcrPara[] = [];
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
      const drawScale = Math.max(scale, 1);
      const viewport = page.getViewport({ scale: drawScale });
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
      const { text, confidence, blocks: layout } = await recognizeCanvas(canvas, onStatus);
      canvas.width = 0;
      canvas.height = 0;
      const pageParas = pageParagraphs(text, layout, i - 1, drawScale);
      if (!pageParas.length) blankPages++;
      else {
        confidenceSum += confidence;
        confidencePages++;
        paras.push(...pageParas);
      }
      onProgress({ done: i, total, label: `Reading page ${i} of ${total}` });
      await yieldToUi();
    }
    if (signal.aborted) throw abortError();
    const blocks = ocrBlocks(paras);
    if (!blocks.length) {
      throw new Error('No readable text was found. The pages may be blank or too faint, or the text may not be English, which is the only language supported for now.');
    }
    const chapters = splitChapters(blocks, await outlineStarts(pdf), total);
    return {
      chapters,
      sentenceCount: blocks.reduce((n, b) => n + b.sentences.length, 0),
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
    ocrSkippedPages: result.blankPages,
  });
}
