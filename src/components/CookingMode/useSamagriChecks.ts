'use client';

import { useCallback, useEffect, useState } from 'react';
import { COOK_STATE_TTL_MS, cookKeys, readJSON, removeKey, writeJSON } from '@/lib/cooking/storage';

interface SavedChecks {
  keys: string[];
  ts: number;
}

const SYNC_EVENT = 'arti-samagri-change';

/** Stable key for an ingredient row — survives portion changes (same order/names). */
export function samagriKey(index: number, name: string): string {
  return `${index}|${name.trim().toLowerCase()}`;
}

function load(recipeId: string): Set<string> {
  const saved = readJSON<SavedChecks>('local', cookKeys.samagri(recipeId));
  if (!saved || !Array.isArray(saved.keys) || typeof saved.ts !== 'number') return new Set();
  if (Date.now() - saved.ts > COOK_STATE_TTL_MS) {
    removeKey('local', cookKeys.samagri(recipeId));
    return new Set();
  }
  return new Set(saved.keys.filter((k): k is string => typeof k === 'string'));
}

/**
 * Ingredient tick-list, persisted per recipe in localStorage (12h). Every hook
 * instance for the same recipe stays in sync (recipe page grid ⇄ Cook Mode sheet).
 */
export function useSamagriChecks(recipeId: string) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setChecked(load(recipeId));
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<{ recipeId: string }>).detail;
      if (detail?.recipeId === recipeId) setChecked(load(recipeId));
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === cookKeys.samagri(recipeId)) setChecked(load(recipeId));
    };
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener('storage', onStorage);
    };
  }, [recipeId]);

  const persist = useCallback(
    (next: Set<string>) => {
      if (next.size === 0) removeKey('local', cookKeys.samagri(recipeId));
      else writeJSON('local', cookKeys.samagri(recipeId), { keys: [...next], ts: Date.now() } satisfies SavedChecks);
      window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { recipeId } }));
    },
    [recipeId],
  );

  const toggle = useCallback(
    (key: string) => {
      const next = new Set(load(recipeId));
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setChecked(next);
      persist(next);
    },
    [recipeId, persist],
  );

  const reset = useCallback(() => {
    setChecked(new Set());
    persist(new Set());
  }, [persist]);

  return { checked, toggle, reset };
}
