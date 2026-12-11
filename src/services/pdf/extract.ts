/**
 * PDF → reflowable book.
 *
 * PDFs store positioned glyph runs, not paragraphs, so reading order has to be reconstructed:
 *  1. group text runs into lines (content-stream order, broken when the baseline moves);
 *  2. drop running headers/footers and page numbers that repeat across pages;
 *  3. classify headings by font size relative to the body text;
 *  4. join lines into paragraphs using vertical gaps, indents and sentence endings;
 *  5. repair hyphenation across line and page breaks;
 *  6. split into chapters from the PDF outline, large headings, or page ranges.
 * When a PDF has almost no text (a scan), `hasText` is false and the reader stays in Original mode.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Block, BlockType, Chapter } from '../../types';
import { cleanText, splitSentences } from '../../utils/text';

interface Line {
  text: string;
  x: number;
  xEnd: number;
  y: number; // distance from page top
  size: number;
  page: number;
}

interface RawItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

export interface PdfExtraction {
  chapters: Chapter[];
  hasText: boolean;
  pageCount: number;
  title?: string;
  author?: string;
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function pageLines(items: RawItem[], pageIndex: number, pageHeight: number): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const it of items) {
    if (!it.str) {
      if (it.hasEOL && cur) cur.text += ' ';
      continue;
    }
    const [a, b, c, d, e, f] = it.transform;
    const size = Math.max(Math.hypot(c, d), Math.hypot(a, b), it.height) || 10;
    const y = pageHeight - f;
    const x = e;
    if (cur && Math.abs(y - cur.y) < size * 0.55 && x >= cur.x - size) {
      const gap = x - cur.xEnd;
      const needsSpace = gap > size * 0.12 && !cur.text.endsWith(' ') && !it.str.startsWith(' ');
      cur.text += (needsSpace ? ' ' : '') + it.str;
      cur.xEnd = Math.max(cur.xEnd, x + it.width);
      cur.size = Math.max(cur.size, size);
    } else {
      if (cur) lines.push(cur);
      cur = { text: it.str, x, xEnd: x + it.width, y, size, page: pageIndex };
    }
    if (it.hasEOL && cur) {
      lines.push(cur);
      cur = null;
    }
  }
  if (cur) lines.push(cur);
  return lines
    .map((l) => ({ ...l, text: cleanText(l.text) }))
    .filter((l) => l.text.length > 0);
}

const signature = (t: string) => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
const isPageNumber = (t: string) => /^(page\s*)?[\divxlcdm]{1,6}(\s*(of|\/)\s*\d+)?$/i.test(t.trim());
const endsSentence = (t: string) => /[.!?…:"'”’)\]]$/.test(t.trim());

function removeRunningHeads(pages: Line[][], heights: number[]): Line[][] {
  const counts = new Map<string, number>();
  pages.forEach((lines, i) => {
    const h = heights[i];
    const seen = new Set<string>();
    for (const l of lines) {
      if (l.y < h * 0.09 || l.y > h * 0.91) {
        const sig = signature(l.text);
        if (!seen.has(sig)) {
          seen.add(sig);
          counts.set(sig, (counts.get(sig) ?? 0) + 1);
        }
      }
    }
  });
  const threshold = Math.max(3, Math.floor(pages.length * 0.3));
  return pages.map((lines, i) => {
    const h = heights[i];
    return lines.filter((l) => {
      const inMargin = l.y < h * 0.09 || l.y > h * 0.91;
      if (!inMargin) return true;
      if (isPageNumber(l.text)) return false;
      return (counts.get(signature(l.text)) ?? 0) < threshold;
    });
  });
}

function joinLine(prev: string, next: string): string {
  // Repair words hyphenated across a line break: "con-" + "tinued" → "continued".
  if (/[A-Za-z]-$/.test(prev) && /^[a-z]/.test(next)) return prev.slice(0, -1) + next;
  return `${prev} ${next}`;
}

interface Para {
  type: BlockType;
  text: string;
  page: number;
  size: number;
}

function buildParagraphs(pages: Line[][], bodySize: number): Para[] {
  const paras: Para[] = [];
  for (const lines of pages) {
    if (!lines.length) continue;
    const bodyLines = lines.filter((l) => Math.abs(l.size - bodySize) < bodySize * 0.15);
    const gaps: number[] = [];
    for (let i = 1; i < bodyLines.length; i++) {
      const g = bodyLines[i].y - bodyLines[i - 1].y;
      if (g > 0 && g < bodySize * 3) gaps.push(g);
    }
    const lineGap = median(gaps) || bodySize * 1.3;
    const leftEdge = median(bodyLines.map((l) => l.x)) || lines[0].x;
    const rightEdge = Math.max(...bodyLines.map((l) => l.xEnd), 0) || Math.max(...lines.map((l) => l.xEnd));

    let cur: Para | null = null;
    let prev: Line | null = null;
    for (const l of lines) {
      const ratio = l.size / bodySize;
      const short = l.text.length < 140;
      const type: BlockType = ratio >= 1.55 && short ? 'h1' : ratio >= 1.25 && short ? 'h2' : 'p';
      const bullet = /^([•●▪◦‣–-]|\d{1,2}[.)])\s+/.test(l.text) && type === 'p';

      let startNew = !cur || type !== cur.type || bullet;
      if (!startNew && prev && cur) {
        const gap = l.y - prev.y;
        if (type !== 'p') {
          startNew = gap > l.size * 1.9 || gap < 0;
        } else {
          const bigGap = gap > lineGap * 1.45 || gap < -lineGap; // negative = new column
          const prevShort = prev.xEnd < rightEdge - bodySize * 2.5 && endsSentence(prev.text);
          const indented = l.x > leftEdge + bodySize * 1.2 && l.x < leftEdge + bodySize * 5 && prev.x <= leftEdge + bodySize * 0.5;
          startNew = bigGap || prevShort || indented;
        }
      }
      if (startNew) {
        if (cur) paras.push(cur);
        cur = { type: bullet ? 'li' : type, text: bullet ? l.text.replace(/^([•●▪◦‣–-])\s+/, '') : l.text, page: l.page, size: l.size };
      } else if (cur) {
        cur.text = joinLine(cur.text, l.text);
      }
      prev = l;
    }
    if (cur) paras.push(cur);
  }

  // Merge paragraphs split by a page break mid-sentence.
  const merged: Para[] = [];
  for (const p of paras) {
    const last = merged[merged.length - 1];
    if (last && last.type === 'p' && p.type === 'p' && p.page === last.page + 1 && !endsSentence(last.text) && /^[a-z(“"']/.test(p.text)) {
      last.text = joinLine(last.text, p.text);
    } else merged.push({ ...p });
  }
  // Merge consecutive heading lines of the same level on the same page (multi-line titles).
  const out: Para[] = [];
  for (const p of merged) {
    const last = out[out.length - 1];
    if (last && last.type === p.type && p.type !== 'p' && p.type !== 'li' && last.page === p.page && last.text.length + p.text.length < 160) {
      last.text = `${last.text} ${p.text}`;
    } else out.push(p);
  }
  return out.filter((p) => p.text.replace(/[^\p{L}\p{N}]/gu, '').length > 0);
}

function toBlocks(paras: Para[]): Block[] {
  return paras
    .map((p) => ({ type: p.type, page: p.page, sentences: p.type === 'p' || p.type === 'li' || p.type === 'quote' ? splitSentences(p.text) : [cleanText(p.text)] }))
    .filter((b) => b.sentences.length > 0);
}

export async function outlineStarts(pdf: PDFDocumentProxy): Promise<{ title: string; page: number }[]> {
  try {
    const outline = await pdf.getOutline();
    if (!outline?.length) return [];
    const out: { title: string; page: number }[] = [];
    for (const item of outline) {
      try {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (!Array.isArray(dest) || !dest[0]) continue;
        const ref = dest[0];
        const page = typeof ref === 'number' ? ref : await pdf.getPageIndex(ref);
        out.push({ title: cleanText(item.title) || `Section ${out.length + 1}`, page });
      } catch {
        /* skip unresolved destinations */
      }
    }
    return out.sort((a, b) => a.page - b.page);
  } catch {
    return [];
  }
}

export function splitChapters(blocks: Block[], starts: { title: string; page: number }[], pageCount: number): Chapter[] {
  if (!blocks.length) return [];
  if (starts.length >= 2) {
    const chapters: Chapter[] = [];
    if (starts[0].page > 0 && blocks[0].page !== undefined && blocks[0].page < starts[0].page) {
      chapters.push({ title: 'Front matter', blocks: [], page: 0 });
    }
    starts.forEach((s) => chapters.push({ title: s.title, blocks: [], page: s.page }));
    for (const b of blocks) {
      let idx = 0;
      for (let i = 0; i < chapters.length; i++) if ((chapters[i].page ?? 0) <= (b.page ?? 0)) idx = i;
      chapters[idx].blocks.push(b);
    }
    return chapters.filter((c) => c.blocks.length);
  }

  // No usable outline: split at large headings when they look like chapter titles.
  const h1 = blocks.map((b, i) => (b.type === 'h1' ? i : -1)).filter((i) => i >= 0);
  if (h1.length >= 2 && h1.length <= 300) {
    const chapters: Chapter[] = [];
    if (h1[0] > 0) chapters.push({ title: 'Opening', blocks: blocks.slice(0, h1[0]), page: blocks[0].page });
    h1.forEach((start, i) => {
      const end = h1[i + 1] ?? blocks.length;
      chapters.push({ title: blocks[start].sentences.join(' ').slice(0, 90), blocks: blocks.slice(start, end), page: blocks[start].page });
    });
    return chapters.filter((c) => c.blocks.length);
  }

  // Fall back to page ranges so a long document is never one giant chapter.
  const span = pageCount > 60 ? 20 : pageCount > 20 ? 10 : Math.max(pageCount, 1);
  const chapters: Chapter[] = [];
  for (const b of blocks) {
    const group = Math.floor((b.page ?? 0) / span);
    const from = group * span + 1;
    const to = Math.min(pageCount, from + span - 1);
    const title = span >= pageCount ? 'Full text' : `Pages ${from}–${to}`;
    let ch = chapters[chapters.length - 1];
    if (!ch || ch.title !== title) {
      ch = { title, blocks: [], page: group * span };
      chapters.push(ch);
    }
    ch.blocks.push(b);
  }
  return chapters;
}

export async function extractPdf(pdf: PDFDocumentProxy, onProgress?: (fraction: number) => void): Promise<PdfExtraction> {
  const pageCount = pdf.numPages;
  const pages: Line[][] = [];
  const heights: number[] = [];
  let chars = 0;

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const lines = pageLines(tc.items as RawItem[], i - 1, vp.height);
    chars += lines.reduce((n, l) => n + l.text.length, 0);
    pages.push(lines);
    heights.push(vp.height);
    page.cleanup();
    onProgress?.(i / pageCount);
    if (i % 4 === 0) await yieldToUi();
  }

  let title: string | undefined;
  let author: string | undefined;
  try {
    const meta = await pdf.getMetadata();
    const info = meta.info as Record<string, unknown>;
    title = typeof info?.Title === 'string' && info.Title.trim() ? cleanText(info.Title) : undefined;
    author = typeof info?.Author === 'string' && info.Author.trim() ? cleanText(info.Author) : undefined;
  } catch {
    /* metadata optional */
  }

  const hasText = chars / Math.max(pageCount, 1) >= 40;
  if (!hasText) return { chapters: [], hasText: false, pageCount, title, author };

  const cleaned = removeRunningHeads(pages, heights);
  const sizes: number[] = [];
  cleaned.flat().forEach((l) => {
    const weight = Math.min(20, Math.ceil(l.text.length / 10));
    for (let k = 0; k < weight; k++) sizes.push(Math.round(l.size * 2) / 2);
  });
  const bodySize = median(sizes) || 10;
  const blocks = toBlocks(buildParagraphs(cleaned, bodySize));
  const chapters = splitChapters(blocks, await outlineStarts(pdf), pageCount);
  return { chapters, hasText: chapters.length > 0, pageCount, title, author };
}

/** Render page 1 as a small JPEG for the library cover. */
export async function renderCover(pdf: PDFDocumentProxy): Promise<string | undefined> {
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = 360 / base.width;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return undefined;
  }
}
