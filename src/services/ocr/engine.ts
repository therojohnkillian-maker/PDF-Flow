/**
 * Tesseract on this device: one worker for the whole session, started the first time OCR runs.
 * The worker, the engine and the English language data are served from the app's own ocr/ folder
 * (see vite.config.ts), so scanned pages never leave the device.
 */
import type { Worker as TesseractWorker } from 'tesseract.js';

export interface EngineStatus {
  /** Human-readable step, e.g. "Loading the text engine". */
  label: string;
}

let listener: ((s: EngineStatus) => void) | null = null;
let engine: Promise<TesseractWorker> | null = null;

/** Where the app is served from (GitHub Pages sub-folder or a local preview), with the ocr/ folder appended. */
const assetUrl = (path: string) => new URL(`ocr/${path}`, new URL(import.meta.env.BASE_URL, window.location.href)).href;

function start(): Promise<TesseractWorker> {
  return import('tesseract.js').then(({ createWorker, OEM }) =>
    createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: assetUrl('worker.min.js'),
      corePath: assetUrl(''),
      langPath: assetUrl('lang/'),
      gzip: true,
      logger: (m) => {
        // The engine reports steps such as "loading language traineddata" and "recognizing text".
        if (listener && m.status && !m.status.startsWith('recognizing')) listener({ label: 'Loading the text engine' });
      },
      errorHandler: (e) => console.warn('OCR engine error', e),
    }),
  );
}

/** Start the engine if needed. Calls `onStatus` while it loads. */
export function ensureEngine(onStatus?: (s: EngineStatus) => void): Promise<TesseractWorker> {
  listener = onStatus ?? null;
  if (!engine) {
    onStatus?.({ label: 'Loading the text engine' });
    engine = start().catch((e) => {
      engine = null; // a later attempt can try again
      const detail = e instanceof Error ? e.message : typeof e === 'string' ? e : 'unknown error';
      throw new Error(`The text engine couldn't start on this device (${detail}).`);
    });
  }
  return engine;
}

/** One recognised line, as much of it as the heading detection needs. */
export interface OcrLine {
  text: string;
  bbox: { y0: number; y1: number };
  rowAttributes?: { rowHeight?: number };
}

/** The page layout: blocks of paragraphs of lines, in reading order. */
export interface OcrLayoutBlock {
  paragraphs: { lines: OcrLine[] }[];
}

/**
 * Recognise one rendered page. Returns the text (paragraphs separated by blank lines), a 0–100 confidence
 * and the layout (paragraphs with their lines' sizes), which is null if the engine didn't report it.
 */
export async function recognizeCanvas(
  canvas: HTMLCanvasElement,
  onStatus?: (s: EngineStatus) => void,
): Promise<{ text: string; confidence: number; blocks: OcrLayoutBlock[] | null }> {
  const worker = await ensureEngine(onStatus);
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  return { text: data.text, confidence: data.confidence, blocks: (data.blocks as OcrLayoutBlock[] | null) ?? null };
}

/** Free the engine's memory (after a run, or when the user leaves). */
export async function stopEngine(): Promise<void> {
  const current = engine;
  engine = null;
  listener = null;
  if (!current) return;
  try {
    await (await current).terminate();
  } catch {
    /* already stopped */
  }
}
