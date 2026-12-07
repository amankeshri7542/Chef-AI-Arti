'use client';

// Sheet — the one accessible bottom sheet for Chef Arti.
//  • Portal to <body>, role="dialog" + aria-modal, labelled by its title.
//  • Focus moves in on open, Tab is trapped inside, focus returns on close.
//  • Escape and a backdrop tap close it (unless `dismissible` is false, e.g.
//    while a save is in flight). Only the top-most sheet reacts to Escape.
//  • Page scroll is locked while any sheet is open.
//  • Safe-area bottom padding, drag-handle look, and a max-height that
//    follows window.visualViewport so the on-screen keyboard never covers
//    the sheet's inputs.

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import Icon from '@/components/editorial/Icon';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Visible heading; also names the dialog for screen readers. */
  title?: ReactNode;
  /** Small overline above the title. */
  overline?: ReactNode;
  /** Accessible name when there is no visible title. */
  ariaLabel?: string;
  /** Backdrop tap / Escape / close button allowed. Default true. */
  dismissible?: boolean;
  /** Show a 48px close (X) button in the corner. Default false. */
  showClose?: boolean;
  /** Panel colour. Default 'card' (white); 'cream' for the premium sheet. */
  tone?: 'card' | 'cream';
  /** Element to focus first; defaults to the first focusable element. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  bodyStyle?: CSSProperties;
  children: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Stack of open sheets (by id) so nested sheets behave: only the top one
// handles Escape, and the scroll lock lifts when the last one closes.
const openStack: string[] = [];
let savedOverflow: { html: string; body: string } | null = null;

function lockScroll() {
  if (savedOverflow) return;
  savedOverflow = {
    html: document.documentElement.style.overflow,
    body: document.body.style.overflow,
  };
  document.documentElement.style.overflow = 'hidden';
  document.body.style.overflow = 'hidden';
}

function unlockScroll() {
  if (!savedOverflow || openStack.length > 0) return;
  document.documentElement.style.overflow = savedOverflow.html;
  document.body.style.overflow = savedOverflow.body;
  savedOverflow = null;
}

const noopSubscribe = () => () => {};
function useIsClient() {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

/** Space the keyboard (or browser chrome) takes from the bottom, plus usable height. */
function useVisualViewport(active: boolean) {
  const [vp, setVp] = useState<{ height: number; bottomInset: number } | null>(null);

  useEffect(() => {
    if (!active) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const bottomInset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setVp({ height: vv.height, bottomInset });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);

  return active ? vp : null;
}

export default function Sheet({
  open,
  onClose,
  title,
  overline,
  ariaLabel,
  dismissible = true,
  showClose = false,
  tone = 'card',
  initialFocusRef,
  bodyStyle,
  children,
}: SheetProps) {
  const isClient = useIsClient();
  const id = useId();
  const titleId = `${id}-title`;
  const panelRef = useRef<HTMLDivElement>(null);
  const vp = useVisualViewport(open);

  // Keep the latest callbacks without re-running the open/close effect.
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissibleRef.current = dismissible;
  });

  const requestClose = useCallback(() => {
    if (dismissibleRef.current) onCloseRef.current();
  }, []);

  // Open: register, lock scroll, move focus in. Close: restore everything.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    openStack.push(id);
    lockScroll();

    const focusFrame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target =
        initialFocusRef?.current ?? panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
      target.focus({ preventScroll: true });
    });

    function onKeyDown(event: KeyboardEvent) {
      if (openStack[openStack.length - 1] !== id) return;
      const panel = panelRef.current;
      if (!panel) return;

      if (event.key === 'Escape') {
        event.stopPropagation();
        requestClose();
        return;
      }

      if (event.key === 'Tab') {
        const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !panel.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    // Capture phase on window so Escape closes only this sheet, not a sheet
    // or panel underneath that listens for Escape itself.
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', onKeyDown, true);
      const index = openStack.lastIndexOf(id);
      if (index !== -1) openStack.splice(index, 1);
      unlockScroll();
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, id, initialFocusRef, requestClose]);

  if (!open || !isClient) return null;

  const panelStyle: CSSProperties = vp
    ? { bottom: vp.bottomInset, maxHeight: Math.max(240, vp.height - 16) }
    : {};

  return createPortal(
    <div className="sheet-root">
      <div className="sheet-backdrop" aria-hidden="true" onClick={requestClose} />
      <div
        ref={panelRef}
        className={`sheet-panel${tone === 'cream' ? ' sheet-panel--cream' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        tabIndex={-1}
        style={panelStyle}
      >
        <div className="sheet-handle" aria-hidden="true" />
        {showClose && dismissible && (
          <button type="button" className="sheet-close tap-spring" onClick={requestClose} aria-label="Band karein">
            <Icon name="close" size={20} sw={2.2} />
          </button>
        )}
        <div className="sheet-body" style={bodyStyle}>
          {(overline || title) && (
            <div style={{ marginBottom: 14, paddingRight: showClose ? 44 : 0 }}>
              {overline && (
                <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>
                  {overline}
                </div>
              )}
              {title && (
                <h2 id={titleId} className="t-display" style={{ fontSize: 21, color: 'var(--text)', margin: overline ? '4px 0 0' : 0 }}>
                  {title}
                </h2>
              )}
            </div>
          )}
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
