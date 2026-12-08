'use client';

import Icon from '@/components/editorial/Icon';

interface WhatsAppShareProps {
  recipeName: string;
  recipeId: string;
  isPaid: boolean;
  onUpgradeClick: () => void;
}

export default function WhatsAppShare({
  recipeName,
  recipeId,
  isPaid,
  onUpgradeClick,
}: WhatsAppShareProps) {
  function handleShare() {
    if (!isPaid) {
      onUpgradeClick();
      return;
    }
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const text = `*${recipeName}* — Chief AI Arti pe banaiye!\n${appUrl}/recipe/${recipeId}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  }

  return (
    <button
      type="button"
      onClick={handleShare}
      className="tap-spring flex h-12 items-center gap-2 rounded-full border border-border bg-card px-4 text-[14px] font-medium text-foreground active:bg-primary-light"
    >
      <Icon name={isPaid ? 'share' : 'lock'} size={17} color="var(--hero-dk)" />
      {isPaid ? 'WhatsApp par bhejein' : 'WhatsApp (Premium)'}
    </button>
  );
}
