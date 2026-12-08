'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Scroll positions per URL (path + query), captured on every click — i.e. the
 * moment before an in-app navigation — so the clamped scroll events fired
 * while the next page swaps in can never overwrite them.
 */
const scrollPositions = new Map<string, number>();

function locationKey(): string {
  return window.location.pathname + window.location.search;
}

/**
 * Fade + translateY page transition.
 * Keyed by pathname so the .page-enter animation replays on every route change.
 * Bottom nav must stay OUTSIDE this wrapper (it lives in the layout).
 *
 * Scroll: forward navigations open at the top. Back/forward (popstate)
 * restores where she was — retrying briefly while client-fetched content
 * (search results, etc.) grows the page tall enough.
 */
export default function PageTransition({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  // Timestamp of the last popstate; a path change shortly after it is a
  // back/forward navigation. (Sheets/modals may push same-path history
  // entries, so a stale flag must not leak into a later forward nav.)
  const popAtRef = useRef(0);

  useEffect(() => {
    const onPop = () => {
      popAtRef.current = performance.now();
    };
    const onClick = () => {
      popAtRef.current = 0;
      scrollPositions.set(locationKey(), window.scrollY);
    };
    window.addEventListener('popstate', onPop);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  useEffect(() => {
    const wasPop = popAtRef.current > 0 && performance.now() - popAtRef.current < 2000;
    popAtRef.current = 0;

    if (!wasPop) {
      // Pages must open from the top — never inherit the previous page's scroll.
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    const target = scrollPositions.get(locationKey());
    if (!target) return; // leave whatever the browser restored

    let cancelled = false;
    let raf = 0;
    const started = performance.now();
    const cancel = () => {
      cancelled = true;
    };
    // If she starts scrolling herself, stop fighting her.
    window.addEventListener('touchstart', cancel, { passive: true, once: true });
    window.addEventListener('wheel', cancel, { passive: true, once: true });

    const tick = () => {
      if (cancelled) return;
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      if (maxScroll >= target - 4) {
        window.scrollTo({ top: target, behavior: 'instant' });
        return;
      }
      if (performance.now() - started > 1500) {
        window.scrollTo({ top: maxScroll, behavior: 'instant' });
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('touchstart', cancel);
      window.removeEventListener('wheel', cancel);
    };
  }, [pathname]);

  // Fallback: if animationend never fires (interrupted/blocked), still drop
  // the class shortly after the 300ms animation window.
  useEffect(() => {
    const t = setTimeout(() => {
      document.getElementById('page-transition-root')?.classList.remove('page-enter');
    }, 500);
    return () => clearTimeout(t);
  }, [pathname]);

  // The class is REMOVED once the entry animation ends: its retained
  // `transform` makes this div a containing block for position:fixed, which
  // pins bottom sheets / modals to the page bottom instead of the viewport
  // (portion-selector "freeze" bug). Keyed remount restores it per navigation.
  return (
    <div
      key={pathname}
      id="page-transition-root"
      className="page-enter"
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) {
          e.currentTarget.classList.remove('page-enter');
        }
      }}
    >
      {children}
    </div>
  );
}
