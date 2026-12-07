'use client';

import { useState } from 'react';
import AnimatedNumber from '@/components/AnimatedNumber/AnimatedNumber';
import Sheet from '@/components/Sheet/Sheet';
import Icon from '@/components/editorial/Icon';
import { haptic } from '@/lib/haptics';
import type { SubscriptionStatus } from '@/types/index';

interface PortionSelectorProps {
  /** Base family size the recipe is written for. Kept for callers; warning is rendered by the parent. */
  baseSize?: number;
  currentSize: number;
  onChange: (size: number) => void;
  subscriptionStatus: SubscriptionStatus;
  onUpgradeClick?: () => void;
}

const FREE_MAX = 6;
const PAID_MAX = 15;
const MIN = 1;
const COLS = 5;
const SEAT = 48; // min tap target
const GAP = 10;

export default function PortionSelector({
  currentSize,
  onChange,
  subscriptionStatus,
  onUpgradeClick,
}: PortionSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const isPaid = subscriptionStatus === 'paid';

  function openUpgrade() {
    // Close this sheet first so the premium sheet isn't stacked on top of it.
    setIsOpen(false);
    onUpgradeClick?.();
  }

  function handleSeatTap(n: number) {
    if (n < MIN) return;
    if (!isPaid && n > FREE_MAX) {
      haptic('warning');
      openUpgrade();
      return;
    }
    haptic('tap');
    onChange(n);
  }

  const seats = Array.from({ length: PAID_MAX }, (_, i) => i + 1);

  return (
    <>
      {/* Closed state — pill trigger */}
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-haspopup="dialog"
        className="tap-spring flex min-h-12 items-center gap-2 rounded-full px-4 text-[14px] font-semibold"
        style={{ background: 'var(--card)', border: '1.5px solid var(--hero)', color: 'var(--hero-dk)' }}
      >
        <Icon name="users" size={18} color="var(--hero-dk)" />
        <span><AnimatedNumber value={currentSize} /> log ke liye</span>
        <Icon name="chevD" size={16} color="var(--hero-dk)" sw={2.2} />
      </button>

      <Sheet open={isOpen} onClose={() => setIsOpen(false)} title="Kitne logon ke liye pakana hai?">
        {/* Seat grid — 5 cols × 3 rows */}
        <div
          role="group"
          aria-label="Log chunein"
          className="mx-auto mb-4 grid justify-center"
          style={{
            gridTemplateColumns: `repeat(${COLS}, ${SEAT}px)`,
            gap: GAP,
            maxWidth: COLS * SEAT + (COLS - 1) * GAP,
          }}
        >
          {seats.map((n) => {
            const isSelected = n <= currentSize;
            const isLocked = !isPaid && n > FREE_MAX;

            return (
              <button
                key={n}
                type="button"
                onClick={() => handleSeatTap(n)}
                aria-pressed={isLocked ? undefined : n === currentSize}
                aria-label={isLocked ? `${n} log — Premium mein milega` : `${n} log`}
                className="flex items-center justify-center rounded-full transition-transform active:scale-90"
                style={{
                  width: SEAT,
                  height: SEAT,
                  background: isLocked ? 'var(--hero-lt)' : isSelected ? 'var(--hero)' : 'var(--card)',
                  border: isLocked ? '1px dashed var(--border)' : '2px solid var(--hero)',
                  color: isLocked ? 'var(--muted)' : isSelected ? '#fff' : 'var(--hero-dk)',
                  fontSize: 15,
                  fontWeight: 700,
                }}
              >
                {isLocked ? <Icon name="lock" size={17} color="var(--muted)" /> : n}
              </button>
            );
          })}
        </div>

        {/* Live label */}
        <p className="mb-4 text-center text-[13px]" style={{ color: 'var(--muted)' }} aria-live="polite">
          <AnimatedNumber value={currentSize} className="font-semibold" /> logon ke hisaab se samagri ban rahi hai
        </p>

        <button type="button" onClick={() => setIsOpen(false)} className="r-cta tap-spring">
          <Icon name="check" size={18} color="#fff" sw={2.4} /> Theek hai
        </button>

        {!isPaid && (
          <button
            type="button"
            onClick={openUpgrade}
            className="mt-2 min-h-12 w-full text-center text-[13.5px] font-medium"
            style={{ color: 'var(--hero-dk)' }}
          >
            15 logon tak ke liye Premium lein — ₹150/mahina
          </button>
        )}
      </Sheet>
    </>
  );
}
