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
    // One request at a time: a visibilitychange that lands while a request is
    // still pending must not start a second one (the first lock would leak).
    let requesting = false;
    let cancelled = false;

    const request = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (requesting) return;
      if (sentinel && !sentinel.released) return;
      requesting = true;
      void (async () => {
        try {
          const s = await wakeLock.request('screen');
          if (cancelled) {
            // hook was disabled/unmounted while we waited — don't keep it
            void s.release().catch(() => {});
            return;
          }
          if (sentinel && sentinel !== s && !sentinel.released) void sentinel.release().catch(() => {});
          sentinel = s;
          setLocked(!s.released);
          s.addEventListener('release', () => {
            if (sentinel === s) setLocked(false);
          });
        } catch {
          // denied (battery saver, not visible, policy) — stay quiet
          if (!cancelled) setLocked(false);
        } finally {
          requesting = false;
        }
      })();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') request();
    };

    request();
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
