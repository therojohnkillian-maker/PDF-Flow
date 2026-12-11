/**
 * App-wide import queue. Imports run one at a time and keep going when the user moves to another page,
 * so progress is shown wherever they are (placeholder tiles in the library, a tray elsewhere).
 */
import { useSyncExternalStore } from 'react';
import { detectFormat, importFile, isAbort } from './importer';
import type { BookMeta } from '../types';

export type JobStage = 'queued' | 'reading' | 'parsing' | 'saving' | 'done' | 'error' | 'cancelled';

export interface ImportJob {
  id: string;
  fileName: string;
  format: 'pdf' | 'epub';
  size: number;
  stage: JobStage;
  fraction: number;
  message: string;
  book?: BookMeta;
}

export type ImportNotice = { tone: 'success' | 'info' | 'error'; message: string };

let jobs: ImportJob[] = [];
const files = new Map<string, File>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();
let notify: (n: ImportNotice) => void = () => undefined;
let running = false;
let seq = 0;

const emit = () => listeners.forEach((l) => l());
const patch = (id: string, p: Partial<ImportJob>) => {
  jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j));
  emit();
};
const removeLater = (id: string, ms: number) => setTimeout(() => dismissJob(id), ms);

/** Where import results are announced (set once by the app shell, which owns the toasts). */
export function setImportNotifier(fn: (n: ImportNotice) => void) {
  notify = fn;
}

export function enqueueImports(list: FileList | File[]) {
  for (const file of Array.from(list)) {
    const format = detectFormat(file);
    if (!format) {
      notify({ tone: 'error', message: `${file.name} isn't a PDF or EPUB, so it was skipped.` });
      continue;
    }
    const id = `imp-${Date.now()}-${seq++}`;
    files.set(id, file);
    jobs = [...jobs, { id, fileName: file.name, format, size: file.size, stage: 'queued', fraction: 0, message: 'Waiting' }];
  }
  emit();
  void run();
}

async function run() {
  if (running) return;
  running = true;
  try {
    for (let job = jobs.find((j) => j.stage === 'queued'); job; job = jobs.find((j) => j.stage === 'queued')) {
      const id = job.id;
      const file = files.get(id)!;
      const ctrl = new AbortController();
      controllers.set(id, ctrl);
      patch(id, { stage: 'reading', fraction: 0.01, message: 'Reading file' });
      try {
        let last = 0;
        const meta = await importFile(
          file,
          (p) => {
            // Throttle UI updates to about 12 per second.
            const now = performance.now();
            if (now - last < 80 && p.stage === 'parsing') return;
            last = now;
            patch(id, { stage: p.stage === 'done' ? 'saving' : p.stage, fraction: p.fraction, message: p.message });
          },
          ctrl.signal,
        );
        patch(id, { stage: 'done', fraction: 1, message: meta.hasText ? 'Ready' : 'Ready · no text layer', book: meta });
        notify(
          meta.hasText
            ? { tone: 'success', message: `Added “${meta.title}” to your library.` }
            : { tone: 'info', message: `Added “${meta.title}”. It has no text layer (likely scanned), so it opens as the original PDF. Open it and choose “Read the pages” to add text.` },
        );
        removeLater(id, 2500);
      } catch (e) {
        if (isAbort(e)) {
          patch(id, { stage: 'cancelled', message: 'Cancelled' });
          removeLater(id, 1500);
        } else {
          const message = (e as Error)?.message || `Couldn't import ${file.name}.`;
          patch(id, { stage: 'error', fraction: 1, message });
          notify({ tone: 'error', message });
        }
      } finally {
        controllers.delete(id);
        files.delete(id);
      }
    }
  } finally {
    running = false;
  }
}

export function cancelImport(id: string) {
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  if (job.stage === 'queued') {
    files.delete(id);
    patch(id, { stage: 'cancelled', message: 'Cancelled' });
    removeLater(id, 1500);
  } else controllers.get(id)?.abort();
}

export function dismissJob(id: string) {
  jobs = jobs.filter((j) => j.id !== id);
  emit();
}

export const getImportJobs = () => jobs;

export const isActive = (j: ImportJob) => j.stage === 'queued' || j.stage === 'reading' || j.stage === 'parsing' || j.stage === 'saving';

export function useImportJobs(): ImportJob[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => jobs,
    () => jobs,
  );
}

// Warn before closing the tab while an import is still running.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if (jobs.some(isActive)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
