/**
 * Drives the thin loading bar at the top of the screen. Any part of the app can register work;
 * the bar shows while at least one task is running.
 */
import { useEffect, useSyncExternalStore } from 'react';

const tasks = new Map<string, number | null>();
const listeners = new Set<() => void>();
let snapshot: { active: boolean; value: number | null } = { active: false, value: null };

function emit() {
  const values = [...tasks.values()];
  const known = values.filter((v): v is number => v !== null);
  snapshot = {
    active: tasks.size > 0,
    // Determinate only when every task reports progress.
    value: tasks.size > 0 && known.length === values.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
  };
  listeners.forEach((l) => l());
}

export const loading = {
  start(key: string, value: number | null = null) {
    tasks.set(key, value);
    emit();
  },
  set(key: string, value: number) {
    if (!tasks.has(key)) return;
    tasks.set(key, value);
    emit();
  },
  done(key: string) {
    if (tasks.delete(key)) emit();
  },
};

/** Show the top bar while `active` is true. */
export function useLoadingTask(key: string, active: boolean, value: number | null = null) {
  useEffect(() => {
    if (!active) return;
    loading.start(key, value);
    return () => loading.done(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active]);
  useEffect(() => {
    if (active && value !== null) loading.set(key, value);
  }, [key, active, value]);
}

export function useLoadingState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
    () => snapshot,
  );
}
