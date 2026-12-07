'use client';

import { useRouter } from 'next/navigation';
import Sheet from '@/components/Sheet/Sheet';
import Icon from '@/components/editorial/Icon';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  feature: string;
}

export default function LoginPromptModal({ isOpen, onClose, feature }: Props) {
  const router = useRouter();

  return (
    <Sheet open={isOpen} onClose={onClose} ariaLabel="Login karein">
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <span
          className="grid h-16 w-16 place-items-center rounded-full"
          style={{ background: 'var(--hero-lt)' }}
          aria-hidden="true"
        >
          <Icon name="pot" size={30} color="var(--hero-dk)" sw={1.7} />
        </span>
        <h2 className="t-display" style={{ fontSize: 22, color: 'var(--text)', margin: 0 }}>
          Login karein
        </h2>
        <p className="text-[14px] leading-6" style={{ color: 'var(--muted)', margin: 0 }}>
          {feature} ke liye login zaroori hai.
          <br />
          Google se ek tap mein ho jayega.
        </p>
        <button type="button" onClick={() => router.push('/sign-in')} className="r-cta tap-spring mt-2">
          Google se login karein <Icon name="chevR" size={18} color="#fff" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-12 w-full text-[14px] font-medium"
          style={{ color: 'var(--muted)' }}
        >
          Abhi nahi
        </button>
      </div>
    </Sheet>
  );
}
