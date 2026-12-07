'use client';

import Icon from '@/components/editorial/Icon';
import { formatClock } from '@/lib/cooking/parse';
import { remainingMs, type CookTimer } from './useCookTimers';
import { PauseIcon } from './CookIcons';
import s from './CookingMode.module.css';

interface TimerTrayProps {
  timers: CookTimer[];
  now: number;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRestart: (id: string) => void;
  onRemove: (id: string) => void;
}

/** Every timer, on every step — "dal" and "chawal" side by side. */
export default function TimerTray({ timers, now, onPause, onResume, onRestart, onRemove }: TimerTrayProps) {
  if (timers.length === 0) return null;

  return (
    <section className={s.tray} aria-label="Chalti ghadiyan">
      {timers.map((t) => {
        const left = remainingMs(t, now);
        const done = t.status === 'done';
        const name = `Step ${t.stepIndex + 1} ${t.label}`;
        return (
          <div key={t.id} className={`${s.trayRow} ${done ? s.trayRowDone : ''}`}>
            <div className={s.trayLabel}>
              <div className={s.trayStep}>
                Step {t.stepIndex + 1}
                {t.status === 'paused' ? ' · ruki hui' : ''}
              </div>
              <div className={s.trayName}>{t.label}</div>
            </div>
            <div className={`${s.trayClock} ${done ? s.trayClockDone : ''}`}>
              {done ? 'Samay ho gaya' : formatClock(left)}
            </div>

            {t.status === 'running' && (
              <button type="button" className={s.trayBtn} onClick={() => onPause(t.id)} aria-label={`${name} ki ghadi rokein`}>
                <PauseIcon size={22} />
              </button>
            )}
            {t.status === 'paused' && (
              <button type="button" className={s.trayBtn} onClick={() => onResume(t.id)} aria-label={`${name} ki ghadi phir chalayein`}>
                <Icon name="play" size={22} color="#FFF8F0" />
              </button>
            )}
            <button type="button" className={s.trayBtn} onClick={() => onRestart(t.id)} aria-label={`${name} ki ghadi dobara shuru karein`}>
              <Icon name="refresh" size={21} color="#FFF8F0" />
            </button>
            <button type="button" className={s.trayBtn} onClick={() => onRemove(t.id)} aria-label={`${name} ki ghadi hatayein`}>
              <Icon name="close" size={20} color="#FFF8F0" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
