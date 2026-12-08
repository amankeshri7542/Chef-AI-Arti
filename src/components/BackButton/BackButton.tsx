'use client';

import { useBackNavigation } from '@/hooks/useBackNavigation';
import Icon from '@/components/editorial/Icon';

interface BackButtonProps {
  fallback?: string;
  variant?: 'arrow' | 'x';
  onClick?: () => void;
  className?: string;
}

export default function BackButton({
  fallback = '/home',
  variant = 'arrow',
  onClick,
  className = '',
}: BackButtonProps) {
  const goBack = useBackNavigation(fallback);
  const handleClick = onClick ?? goBack;

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={variant === 'arrow' ? 'Wapas jaayein' : 'Band karein'}
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-opacity active:opacity-70 ${className}`}
    >
      <Icon name={variant === 'arrow' ? 'back' : 'close'} size={20} sw={2.2} />
    </button>
  );
}
