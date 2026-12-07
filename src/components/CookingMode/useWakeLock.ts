'use client';

import { useEffect, useState } from 'react';

// Minimal local types — avoids depending on the lib.dom version shipped with TS.
interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', cb: () => void) => void;
}
interface WakeLockLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

function getWakeLock(): WakeLockLike | null {
  if (typeof navigator === 'undefined') return null;
  const wl = (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock;
  return wl && typeof wl.request === 'function' ? wl : null;
}

/**
 * Keeps the screen on while `active` (phone propped up next to the stove).
 * Browsers drop the lock when the tab is hidden, so it is re-requested when the
 * page becomes visible again. Silently does nothing where unsupported.
 */
export function useWakeLock(active: boolean): { supported: boolean; locked: boolean } {
  const [supported, setSupported] = useState(false);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    setSupported(getWakeLock() !== null);
  }, []);

  useEffect(() => {
    const wakeLock = getWakeLock();
    if (!active || !wakeLock) return;

    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;

    const request = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (sentinel && !sentinel.released) return;
      try {
        const s = await wakeLock.request('screen');
        if (cancelled) {
          void s.release().catch(() => {});
          return;
        }
        sentinel = s;
        setLocked(true);
        s.addEventListener('release', () => {
          if (sentinel === s) setLocked(false);
        });
      } catch {
        // denied (battery saver, not visible, policy) — stay quiet
        setLocked(false);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void request();
    };

    void request();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
      sentinel = null;
      setLocked(false);
    };
  }, [active]);

  return { supported, locked };
}
