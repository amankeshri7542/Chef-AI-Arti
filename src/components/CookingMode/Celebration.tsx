'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import Icon from '@/components/editorial/Icon';
import s from './CookingMode.module.css';

const COLORS = ['#E8640C', '#2D6A4F', '#E9A23B', '#C4621E', '#A53224', '#F5C16C'];
const PIECES = 34;

// Deterministic "random" spread — same burst every time, no hydration surprises.
const pieces = Array.from({ length: PIECES }, (_, i) => {
  const angle = (i / PIECES) * Math.PI * 2 + (i % 3) * 0.21;
  const dist = 120 + ((i * 37) % 90);
  return {
    dx: Math.round(Math.cos(angle) * dist),
    dy: Math.round(Math.sin(angle) * dist * 0.9 + 60 + ((i * 13) % 50)),
    rot: ((i * 71) % 540) - 270,
    color: COLORS[i % COLORS.length],
    delay: (i % 6) * 25,
    round: i % 4 === 0,
  };
});

export type CelebrationStatus = 'saving' | 'saved' | 'failed' | 'guest';

interface CelebrationProps {
  recipeName: string;
  ctaLabel: string;
  /** Result of the page's save. Confetti only once it is actually saved (or for a guest). */
  status: CelebrationStatus;
  onDone: () => void;
  onRetry: () => void;
  onLogin: () => void;
}

/**
 * "Bana liya!" moment — CSS confetti, honours reduced motion, then hands back.
 * Auto-closes only after a successful save; the failed / guest variants wait
 * for her tap so the retry or login choice isn't lost.
 */
export default function Celebration({ recipeName, ctaLabel, status, onDone, onRetry, onLogin }: CelebrationProps) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef(onDone);

  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  // Keep focus on the main action as the variant changes.
  useEffect(() => {
    btnRef.current?.focus();
  }, [status]);

  useEffect(() => {
    if (status !== 'saved') return;
    const t = window.setTimeout(() => doneRef.current(), 3600);
    return () => window.clearTimeout(t);
  }, [status]);

  const showConfetti = status === 'saved' || status === 'guest';
  const failed = status === 'failed';

  let text: string;
  if (status === 'failed') text = 'Save nahi hua — dobara koshish karein.';
  else if (status === 'guest') text = `${recipeName} taiyaar hai. Login karke save karein — taaki aapki cooking yaad rahe.`;
  else if (status === 'saving') text = `${recipeName} taiyaar hai. Aapki cooking save ho rahi hai…`;
  else text = `${recipeName} taiyaar hai. Garma-garam parosiye — aur batana mat bhooliye kaisa bana.`;

  return (
    <div className={s.celebrate} role="alertdialog" aria-modal="true" aria-labelledby="cook-celebrate-title" aria-describedby="cook-celebrate-text" data-cook-layer="celebrate">
      {showConfetti && (
        <div className={s.burst} aria-hidden="true">
          {pieces.map((p, i) => (
            <i
              key={i}
              className={s.piece}
              style={
                {
                  background: p.color,
                  borderRadius: p.round ? '50%' : 3,
                  height: p.round ? 10 : 14,
                  animationDelay: `${p.delay}ms`,
                  '--dx': `${p.dx}px`,
                  '--dy': `${p.dy}px`,
                  '--rot': `${p.rot}deg`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}

      <div className={s.medal} aria-hidden="true">
        {failed ? (
          <Icon name="alert" size={48} color="var(--hero-dk)" sw={2.2} />
        ) : (
          <Icon name="check" size={48} color="var(--green)" sw={2.6} />
        )}
      </div>
      <h2 id="cook-celebrate-title" className={s.celebrateTitle}>
        {failed ? 'Bana liya!' : 'Wah! Bana liya!'}
      </h2>
      <p id="cook-celebrate-text" className={s.celebrateText} aria-live="polite">
        {text}
      </p>

      {status === 'failed' ? (
        <>
          <button ref={btnRef} type="button" className={s.primaryBtn} style={{ marginTop: 24, minWidth: 220 }} onClick={onRetry}>
            <Icon name="refresh" size={20} color="#fff" /> Dobara koshish karein
          </button>
          <button type="button" className={s.ghostBtn} style={{ marginTop: 10, minWidth: 220, minHeight: 52, flex: 'none' }} onClick={onDone}>
            Baad mein
          </button>
        </>
      ) : status === 'guest' ? (
        <>
          <button ref={btnRef} type="button" className={s.primaryBtn} style={{ marginTop: 24, minWidth: 220 }} onClick={onLogin}>
            Login karke save karein
          </button>
          <button type="button" className={s.ghostBtn} style={{ marginTop: 10, minWidth: 220, minHeight: 52, flex: 'none' }} onClick={onDone}>
            Abhi nahi
          </button>
        </>
      ) : (
        <button ref={btnRef} type="button" className={s.primaryBtn} style={{ marginTop: 24, minWidth: 220 }} onClick={onDone}>
          <Icon name="star" size={20} color="#fff" /> {ctaLabel}
        </button>
      )}
    </div>
  );
}
