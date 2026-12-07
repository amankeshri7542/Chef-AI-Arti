'use client';

import { useEffect, useRef } from 'react';
import Icon from '@/components/editorial/Icon';
import { samagriKey } from './useSamagriChecks';
import type { CookIngredient } from './types';
import s from './CookingMode.module.css';

interface SamagriSheetProps {
  ingredients: CookIngredient[];
  servingsLabel?: string;
  checked: Set<string>;
  onToggle: (key: string) => void;
  onReset: () => void;
  onClose: () => void;
}

/** Bottom sheet tick-list — "x / y taiyaar". Quantities arrive pre-scaled. */
export default function SamagriSheet({ ingredients, servingsLabel, checked, onToggle, onReset, onClose }: SamagriSheetProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const ready = ingredients.reduce((n, ing, i) => n + (checked.has(samagriKey(i, ing.name)) ? 1 : 0), 0);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <>
      <div className={s.backdrop} onClick={onClose} aria-hidden="true" />
      <div className={s.sheet} role="dialog" aria-modal="true" aria-labelledby="cook-samagri-title" data-cook-layer="sheet">
        <div className={s.grabber} aria-hidden="true" />
        <div className={s.sheetHead}>
          <div>
            <h2 id="cook-samagri-title" ref={titleRef} tabIndex={-1} className={`${s.sheetTitle} ${s.focusTitle}`}>
              Samagri
            </h2>
            <div className={s.sheetMeta} aria-live="polite">
              {ready} / {ingredients.length} taiyaar{servingsLabel ? ` · ${servingsLabel}` : ''}
            </div>
          </div>
          <button type="button" className={s.iconBtn} onClick={onClose} aria-label="Samagri band karein">
            <Icon name="close" size={20} />
          </button>
        </div>

        <div className={s.sheetList}>
          {ingredients.map((ing, i) => {
            const key = samagriKey(i, ing.name);
            const on = checked.has(key);
            return (
              <button
                key={key}
                type="button"
                role="checkbox"
                aria-checked={on}
                className={`${s.row} ${on ? s.rowOn : ''}`}
                onClick={() => onToggle(key)}
              >
                <span className={`${s.tick} ${on ? s.tickOn : ''}`} aria-hidden="true">
                  {on && <Icon name="check" size={16} color="#fff" sw={2.6} />}
                </span>
                <span className={s.rowName}>
                  <span className={on ? s.rowNameOn : undefined}>{ing.name}</span>
                  {ing.prep && <span className={s.rowPrep}> · {ing.prep}</span>}
                </span>
                {ing.qty && <span className={s.rowQty}>{ing.qty}</span>}
              </button>
            );
          })}
        </div>

        <div className={s.sheetFoot}>
          <button type="button" className={s.ghostBtn} onClick={onReset} disabled={ready === 0}>
            <Icon name="refresh" size={18} /> Saaf karein
          </button>
          <button type="button" className={`${s.primaryBtn}`} style={{ flex: 1.4 }} onClick={onClose}>
            <Icon name="check" size={18} color="#fff" sw={2.4} /> Theek hai
          </button>
        </div>
      </div>
    </>
  );
}
