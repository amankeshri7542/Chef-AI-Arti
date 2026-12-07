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

interface CelebrationProps {
  recipeName: string;
  ctaLabel: string;
  onDone: () => void;
}

/** Short "Bana liya!" moment — CSS confetti, honours reduced motion, then hands back. */
export default function Celebration({ recipeName, ctaLabel, onDone }: CelebrationProps) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef(onDone);

  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    btnRef.current?.focus();
    const t = window.setTimeout(() => doneRef.current(), 3600);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div className={s.celebrate} role="alertdialog" aria-modal="true" aria-labelledby="cook-celebrate-title" data-cook-layer="celebrate">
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

      <div className={s.medal} aria-hidden="true">
        <Icon name="check" size={48} color="var(--green)" sw={2.6} />
      </div>
      <h2 id="cook-celebrate-title" className={s.celebrateTitle}>
        Wah! Bana liya!
      </h2>
      <p className={s.celebrateText}>
        {recipeName} taiyaar hai. Garma-garam parosiye — aur batana mat bhooliye kaisa bana.
      </p>
      <button ref={btnRef} type="button" className={s.primaryBtn} style={{ marginTop: 24, minWidth: 220 }} onClick={onDone}>
        <Icon name="star" size={20} color="#fff" /> {ctaLabel}
      </button>
    </div>
  );
}
