'use client';

import Icon from '@/components/editorial/Icon';
import { seetiEstimateMinutes, type SeetiInfo } from '@/lib/cooking/parse';
import s from './CookingMode.module.css';

interface SeetiCardProps {
  info: SeetiInfo;
  count: number;
  target: number;
  onAdd: () => void;
  onUndo: () => void;
  onReset: () => void;
  onTarget: (n: number) => void;
}

/** Pressure-cooker whistle counter — one huge button, made for wet hands. */
export default function SeetiCard({ info, count, target, onAdd, onUndo, onReset, onTarget }: SeetiCardProps) {
  const reached = count >= target;
  const fromText = info.max != null;
  const lo = info.min != null && info.max != null && info.min < info.max && target === info.max ? info.min : target;
  const est = seetiEstimateMinutes(lo, target);

  return (
    <section className={s.card} aria-label="Seeti ginein">
      <div className={s.cardHead}>
        <Icon name="pot" size={20} color="var(--hero-dk)" />
        Seeti ginein
      </div>
      <p className={s.cardSub}>
        {fromText
          ? info.min != null && info.min !== info.max
            ? `Recipe mein ${info.min}–${info.max} seeti likhi hai. Har seeti par neeche dabayein.`
            : `Recipe mein ${info.max} seeti likhi hai. Har seeti par neeche dabayein.`
          : 'Recipe mein ginti nahi likhi — apne hisaab se lakshya chun lijiye.'}
      </p>

      <div className={s.seetiTop}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Lakshya</span>
        <div className={s.stepper}>
          <button
            type="button"
            className={s.iconBtn}
            onClick={() => onTarget(Math.max(1, target - 1))}
            disabled={target <= 1}
            aria-label="Lakshya ek seeti kam karein"
          >
            <Icon name="minus" size={20} />
          </button>
          <span style={{ minWidth: 70, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{target} seeti</span>
          <button
            type="button"
            className={s.iconBtn}
            onClick={() => onTarget(Math.min(15, target + 1))}
            disabled={target >= 15}
            aria-label="Lakshya ek seeti badhayein"
          >
            <Icon name="plus" size={20} />
          </button>
        </div>
      </div>

      <div key={count} className={`${s.seetiCount} ${count > 0 ? s.pop : ''}`} aria-live="polite" aria-atomic="true">
        {count}
        <span className={s.seetiOf}> / {target}</span>
        <span className={s.srOnly}> seeti ho gayi</span>
      </div>

      {reached ? (
        <div className={s.seetiDone} role="status">
          <strong>Ho gaya! {target} seeti poori.</strong>
          Gas band kar dijiye aur pressure apne aap utarne dein — seeti ko utha kar pressure na nikaalein. Pressure poora utarne ke baad hi cooker kholein.
        </div>
      ) : (
        <button type="button" className={s.seetiPlus} onClick={onAdd} aria-label="Ek seeti aur ginein">
          <Icon name="plus" size={28} color="#fff" sw={2.4} /> Seeti aayi
        </button>
      )}

      <div className={s.seetiFoot}>
        <button type="button" className={s.ghostBtn} onClick={onUndo} disabled={count === 0} aria-label="Ek seeti kam ginein">
          <Icon name="minus" size={18} /> Ek kam
        </button>
        <button type="button" className={s.ghostBtn} onClick={onReset} disabled={count === 0} aria-label="Seeti dobara se ginein">
          <Icon name="refresh" size={18} /> Dobara ginein
        </button>
      </div>

      <p className={s.estimate}>
        Andaaza: lagbhag {est.from}–{est.to} minute madhyam aanch par (har seeti ~3 minute). Cooker aur aanch ke hisaab se kam-zyada ho sakta hai.
      </p>
    </section>
  );
}
