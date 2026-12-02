import type { BookContent, BookSummary } from '../../types';
import { storage } from '../storage/db';
import { SUMMARY_VERSION, summarize } from './summarize';

const inflight = new Map<string, Promise<BookSummary>>();

function runInWorker(bookId: string, content: BookContent, onProgress?: (f: number) => void): Promise<BookSummary> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../../workers/summary.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      // No worker support: run on the main thread.
      try {
        resolve(summarize(bookId, content, onProgress));
      } catch (e) {
        reject(e);
      }
      return;
    }
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') onProgress?.(m.fraction);
      else if (m.type === 'done') {
        worker.terminate();
        resolve(m.summary);
      } else if (m.type === 'error') {
        worker.terminate();
        reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'The summary could not be generated.'));
    };
    worker.postMessage({ bookId, content });
  });
}

/** Cached summary, generated in a Web Worker the first time it's needed. */
export async function getSummary(bookId: string, onProgress?: (f: number) => void): Promise<BookSummary> {
  const cached = await storage.getSummary(bookId);
  if (cached && cached.version === SUMMARY_VERSION) return cached;
  let job = inflight.get(bookId);
  if (!job) {
    job = (async () => {
      const content = await storage.getContent(bookId);
      if (!content || !content.chapters.length) throw new Error('This book has no text to summarise.');
      const summary = await runInWorker(bookId, content, onProgress);
      await storage.putSummary(summary);
      return summary;
    })().finally(() => inflight.delete(bookId));
    inflight.set(bookId, job);
  }
  return job;
}

export async function hasSummary(bookId: string) {
  const s = await storage.getSummary(bookId);
  return !!s && s.version === SUMMARY_VERSION;
}

/** The summary as synthetic book content, so the player can narrate it. */
export function summaryAsContent(summary: BookSummary): BookContent {
  return {
    id: `summary:${summary.bookId}`,
    chapters: [
      { title: 'Key points', blocks: [{ type: 'h2', sentences: ['Key points.'] }, ...summary.keyPoints.map((p) => ({ type: 'p' as const, sentences: [p.text] }))] },
      ...summary.chapters
        .filter((c) => c.sentences.length)
        .map((c) => ({ title: c.title, blocks: [{ type: 'h2' as const, sentences: [`${c.title}.`] }, { type: 'p' as const, sentences: c.sentences.map((s) => s.text) }] })),
    ],
  };
}
