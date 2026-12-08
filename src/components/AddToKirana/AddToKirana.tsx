'use client';

import Link from 'next/link';
import Icon from '@/components/editorial/Icon';
import { addToKirana, hasKiranaSource, useKiranaItems, type KiranaInput } from '@/lib/kirana';
import { toast } from '@/lib/toast';
import { haptic } from '@/lib/haptics';

interface AddToKiranaProps {
  /** Recipe name — shown as the source of each item on the list. */
  recipeName: string;
  /** Already-scaled ingredients with the quantity string the page shows. */
  ingredients: KiranaInput[];
  className?: string;
}

/**
 * "Kirana list mein daalein" — adds this recipe's (scaled) samagri to the
 * localStorage kirana list. Once added, it offers a link to the list and a
 * quiet "update" so a changed portion size can be re-applied.
 */
export default function AddToKirana({ recipeName, ingredients, className = '' }: AddToKiranaProps) {
  const items = useKiranaItems();
  const added = hasKiranaSource(items, recipeName);

  function onAdd() {
    const count = addToKirana(recipeName, ingredients);
    if (count === 0) {
      toast('Is recipe mein list ke liye kuch nahi mila');
      return;
    }
    haptic('success');
    toast.success(added ? 'Kirana list update ho gayi 🛒' : `${count} cheezein kirana list mein daal di 🛒`);
  }

  if (added) {
    return (
      <div className={`flex gap-2 ${className}`}>
        <Link
          href="/kirana"
          className="tap-spring flex flex-1 items-center justify-center gap-2 rounded-[18px] text-[15px] font-semibold"
          style={{ minHeight: 52, background: 'var(--green-lt)', color: 'var(--green)', border: '1px solid #9CC2AD' }}
        >
          <Icon name="check" size={18} color="var(--green)" sw={2.4} /> List mein hai · Dekhein
        </Link>
        <button
          type="button"
          onClick={onAdd}
          className="tap-spring flex items-center justify-center rounded-[18px] px-4 text-[14px] font-semibold"
          style={{ minHeight: 52, minWidth: 48, background: 'var(--card)', color: 'var(--hero-dk)', border: '1px solid var(--border)' }}
          aria-label="Kirana list mein maatra update karein"
        >
          <Icon name="refresh" size={18} color="var(--hero-dk)" />
        </button>
      </div>
    );
  }

  return (
    <button type="button" onClick={onAdd} className={`r-cta ghost tap-spring ${className}`} style={{ minHeight: 52 }}>
      <Icon name="plus" size={19} color="var(--hero-dk)" /> Kirana list mein daalein
    </button>
  );
}
