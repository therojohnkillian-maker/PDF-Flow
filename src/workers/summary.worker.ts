/// <reference lib="webworker" />
import { summarize } from '../services/summary/summarize';
import type { BookContent } from '../types';

self.onmessage = (e: MessageEvent<{ bookId: string; content: BookContent }>) => {
  const { bookId, content } = e.data;
  try {
    const summary = summarize(bookId, content, (f) => (self as unknown as Worker).postMessage({ type: 'progress', fraction: f }));
    (self as unknown as Worker).postMessage({ type: 'done', summary });
  } catch (err) {
    (self as unknown as Worker).postMessage({ type: 'error', message: (err as Error)?.message ?? String(err) });
  }
};
