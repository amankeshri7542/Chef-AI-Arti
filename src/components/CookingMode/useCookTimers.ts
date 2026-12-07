'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cookKeys, readJSON, removeKey, writeJSON } from '@/lib/cooking/storage';
import { primeAudio } from '@/lib/cooking/alarm';

export type CookTimerStatus = 'running' | 'paused' | 'done';

export interface CookTimer {
  id: string;
  /** 0-based step index the timer belongs to. */
  stepIndex: number;
  /** Short label, e.g. "Dal" or "Pyaaz ko sunehra". */
  label: string;
  durationMs: number;
  /** Absolute epoch ms when a running timer ends — immune to tab throttling. */
  endsAt: number | null;
  /** Remaining ms while paused (or 0 once done). */
  remainingMs: number;
  status: CookTimerStatus;
}

interface SavedTimers {
  v: 1;
  timers: CookTimer[];
}

function isTimer(t: unknown): t is CookTimer {
  if (!t || typeof t !== 'object') return false;
  const o = t as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.stepIndex === 'number' &&
    typeof o.label === 'string' &&
    typeof o.durationMs === 'number' &&
    typeof o.remainingMs === 'number' &&
    (o.status === 'running' || o.status === 'paused' || o.status === 'done') &&
    (o.endsAt === null || typeof o.endsAt === 'number')
  );
}

export function remainingMs(t: CookTimer, now: number): number {
  if (t.status === 'running' && t.endsAt != null) return Math.max(0, t.endsAt - now);
  if (t.status === 'done') return 0;
  return t.remainingMs;
}

/**
 * A timer restored from storage that ended longer ago than this is marked done
 * silently — she left the page and missed it; ringing minutes later would only
 * confuse. Ones that ended just now still ring once.
 */
const RESTORE_RING_GRACE_MS = 60_000;

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `t${Date.now().toString(36)}${idCounter}`;
}

/**
 * Several kitchen timers at once (dal in the cooker, chawal on the side).
 * Every running timer stores an absolute end time, so a backgrounded tab or a
 * locked phone never drifts. State is mirrored to sessionStorage per recipe.
 * `onFinished` fires once per timer when it reaches zero — only while the hook
 * is mounted (i.e. the recipe page is open). On restore, timers that ended more
 * than a minute ago are marked done without ringing.
 */
export function useCookTimers(recipeId: string, onFinished: (t: CookTimer) => void) {
  const [timers, setTimers] = useState<CookTimer[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [loaded, setLoaded] = useState(false);
  const timersRef = useRef<CookTimer[]>([]);
  const finishedRef = useRef(onFinished);

  useEffect(() => {
    finishedRef.current = onFinished;
  }, [onFinished]);

  useEffect(() => {
    timersRef.current = timers;
  }, [timers]);

  // Restore
  useEffect(() => {
    const saved = readJSON<SavedTimers>('session', cookKeys.timers(recipeId));
    const at = Date.now();
    const restored = (saved && saved.v === 1 && Array.isArray(saved.timers) ? saved.timers.filter(isTimer) : []).map(
      (t) =>
        t.status === 'running' && t.endsAt != null && t.endsAt <= at - RESTORE_RING_GRACE_MS
          ? { ...t, status: 'done' as const, endsAt: null, remainingMs: 0 }
          : t,
    );
    timersRef.current = restored;
    setTimers(restored);
    setNow(at);
    setLoaded(true);
  }, [recipeId]);

  // Persist
  useEffect(() => {
    if (!loaded) return;
    if (timers.length === 0) removeKey('session', cookKeys.timers(recipeId));
    else writeJSON('session', cookKeys.timers(recipeId), { v: 1, timers } satisfies SavedTimers);
  }, [timers, loaded, recipeId]);

  const tick = useCallback(() => {
    const t = Date.now();
    setNow(t);
    const finished = timersRef.current.filter((x) => x.status === 'running' && x.endsAt != null && x.endsAt <= t);
    if (finished.length === 0) return;
    const ids = new Set(finished.map((f) => f.id));
    const next = timersRef.current.map((x) =>
      ids.has(x.id) ? { ...x, status: 'done' as const, endsAt: null, remainingMs: 0 } : x,
    );
    timersRef.current = next;
    setTimers(next);
    for (const f of finished) finishedRef.current(f);
  }, []);

  const anyRunning = timers.some((t) => t.status === 'running');

  // One shared clock while anything runs; also catch up the instant the tab returns.
  useEffect(() => {
    if (!anyRunning) return;
    tick();
    const iv = window.setInterval(tick, 500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [anyRunning, tick]);

  const update = useCallback((fn: (list: CookTimer[]) => CookTimer[]) => {
    const next = fn(timersRef.current);
    timersRef.current = next;
    setTimers(next);
    setNow(Date.now());
  }, []);

  /** Start a timer. If the same step already has one of this length that isn't done, it's reused. */
  const addTimer = useCallback(
    (stepIndex: number, label: string, seconds: number): string => {
      primeAudio(); // we're inside the tap — unlock the chime for later
      const durationMs = Math.max(1, Math.round(seconds)) * 1000;
      const existing = timersRef.current.find(
        (t) => t.stepIndex === stepIndex && t.durationMs === durationMs && t.status !== 'done',
      );
      if (existing) {
        if (existing.status === 'paused') {
          const at = Date.now();
          update((list) =>
            list.map((t) => (t.id === existing.id ? { ...t, status: 'running' as const, endsAt: at + t.remainingMs } : t)),
          );
        }
        return existing.id;
      }
      const id = newId();
      const at = Date.now();
      update((list) => [
        ...list,
        { id, stepIndex, label, durationMs, endsAt: at + durationMs, remainingMs: durationMs, status: 'running' as const },
      ]);
      return id;
    },
    [update],
  );

  const pauseTimer = useCallback(
    (id: string) => {
      const at = Date.now();
      update((list) =>
        list.map((t) =>
          t.id === id && t.status === 'running'
            ? { ...t, status: 'paused' as const, remainingMs: Math.max(0, (t.endsAt ?? at) - at), endsAt: null }
            : t,
        ),
      );
    },
    [update],
  );

  const resumeTimer = useCallback(
    (id: string) => {
      primeAudio();
      const at = Date.now();
      update((list) =>
        list.map((t) => (t.id === id && t.status === 'paused' ? { ...t, status: 'running' as const, endsAt: at + t.remainingMs } : t)),
      );
    },
    [update],
  );

  /** Back to full length and running again ("Dobara"). */
  const restartTimer = useCallback(
    (id: string) => {
      primeAudio();
      const at = Date.now();
      update((list) =>
        list.map((t) =>
          t.id === id ? { ...t, status: 'running' as const, endsAt: at + t.durationMs, remainingMs: t.durationMs } : t,
        ),
      );
    },
    [update],
  );

  const removeTimer = useCallback(
    (id: string) => {
      update((list) => list.filter((t) => t.id !== id));
    },
    [update],
  );

  /** Drop everything that isn't still counting down (used after finishing). */
  const clearInactive = useCallback(() => {
    update((list) => list.filter((t) => t.status === 'running'));
  }, [update]);

  return { timers, now, addTimer, pauseTimer, resumeTimer, restartTimer, removeTimer, clearInactive };
}
