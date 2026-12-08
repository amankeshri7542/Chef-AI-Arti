'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import BackButton from '@/components/BackButton/BackButton';
import Icon from '@/components/editorial/Icon';
import {
  clearAllKirana,
  clearCheckedKirana,
  combinedQty,
  groupKirana,
  kiranaWhatsAppUrl,
  removeKiranaItem,
  toggleKiranaItem,
  useKiranaItems,
} from '@/lib/kirana';
import { toast } from '@/lib/toast';
import { haptic } from '@/lib/haptics';

export default function KiranaClient() {
  const router = useRouter();
  const items = useKiranaItems();
  const [hydrated, setHydrated] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  // Two-tap confirm for "clear all" — resets itself after a few seconds.
  useEffect(() => {
    if (!confirmClearAll) return;
    const t = setTimeout(() => setConfirmClearAll(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClearAll]);

  const groups = groupKirana(items);
  const pending = items.filter((i) => !i.checked).length;
  const ticked = items.length - pending;

  function onClearAll() {
    if (!confirmClearAll) {
      haptic('warning');
      setConfirmClearAll(true);
      return;
    }
    clearAllKirana();
    setConfirmClearAll(false);
    toast('Kirana list saaf ho gayi');
  }

  return (
    <div className="app-screen safe-bottom">
      <header className="screen-header sticky top-0 z-20 flex items-start gap-3" style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
        <BackButton fallback="/home" className="bg-[var(--hero-lt)] text-[var(--hero-dk)]" />
        <div className="screen-header__copy pt-0.5">
          <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Bazaar ki taiyaari</div>
          <h1 className="screen-title">Kirana list</h1>
          <p className="screen-subtitle" aria-live="polite">
            {!hydrated || items.length === 0
              ? 'Recipe ki samagri yahan jud jaati hai'
              : `${pending} cheezein leni hain${ticked > 0 ? ` · ${ticked} le li` : ''}`}
          </p>
        </div>
      </header>

      <div className="screen-content screen-content--tight">
        {!hydrated ? (
          <div className="mt-2 flex flex-col gap-3" aria-hidden>
            {[0, 1, 2].map((i) => (
              <div key={i} className="skel-shine" style={{ height: 64, borderRadius: 16 }} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <section className="r-card card-entry mt-2 flex flex-col items-center text-center" style={{ padding: '30px 22px' }}>
            <span className="grid place-items-center rounded-full" style={{ width: 64, height: 64, background: 'var(--hero-lt)', fontSize: 30 }} aria-hidden>
              🛒
            </span>
            <h2 className="t-display" style={{ fontSize: 21, margin: '14px 0 6px', color: 'var(--text)' }}>List abhi khaali hai</h2>
            <p style={{ margin: '0 0 18px', color: 'var(--muted)', fontSize: 14, lineHeight: 1.6, maxWidth: 300 }}>
              Kisi bhi recipe mein &quot;Kirana list mein daalein&quot; dabaiye — saara saaman yahan sabzi, kirana aur doodh ke hisaab se jud jayega.
            </p>
            <button type="button" onClick={() => router.push('/search')} className="r-cta tap-spring">
              <Icon name="search" size={19} color="#fff" /> Recipe dhundhein
            </button>
            <button type="button" onClick={() => router.push('/aaj-ki-thali')} className="r-cta ghost tap-spring mt-3">
              <Icon name="thali" size={19} color="var(--hero-dk)" /> Aaj ki thali se banayein
            </button>
          </section>
        ) : (
          <>
            <div className="flex flex-col gap-5">
              {groups.map((group) => (
                <section key={group.key} aria-labelledby={`kirana-${group.key}`}>
                  <h2 id={`kirana-${group.key}`} className="t-overline mb-2 flex items-center gap-2" style={{ color: 'var(--hero-dk)' }}>
                    <span aria-hidden style={{ fontSize: 16 }}>{group.emoji}</span>
                    {group.label}
                    <span style={{ color: 'var(--muted)', fontWeight: 500 }}>· {group.items.length}</span>
                  </h2>
                  <ul className="r-card m-0 list-none overflow-hidden p-0">
                    {group.items.map((item, index) => {
                      const qty = combinedQty(item.parts);
                      const sources = item.parts.map((p) => p.source).join(', ');
                      return (
                        <li
                          key={item.id}
                          className="flex items-center gap-1"
                          style={{ borderTop: index === 0 ? 'none' : '1px solid var(--border)', background: item.checked ? 'var(--green-lt)' : undefined }}
                        >
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={item.checked}
                            onClick={() => {
                              haptic('tap');
                              toggleKiranaItem(item.id);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            style={{ minHeight: 60, padding: '10px 0 10px 14px' }}
                          >
                            <span
                              aria-hidden
                              className="grid shrink-0 place-items-center rounded-full"
                              style={{
                                width: 26,
                                height: 26,
                                border: item.checked ? 'none' : '1.5px solid #C9B29A',
                                background: item.checked ? 'var(--green)' : 'transparent',
                              }}
                            >
                              {item.checked && <Icon name="check" size={15} color="#fff" sw={2.6} />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span
                                className="block break-words font-semibold"
                                style={{
                                  fontSize: 15,
                                  color: item.checked ? 'var(--muted)' : 'var(--text)',
                                  textDecoration: item.checked ? 'line-through' : 'none',
                                }}
                              >
                                {item.name}
                                {qty && (
                                  <span style={{ fontWeight: 600, color: item.checked ? 'var(--muted)' : 'var(--saffron-dk)' }}> · {qty}</span>
                                )}
                              </span>
                              <span className="t-caption block truncate">{sources} ke liye</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              haptic('tap');
                              removeKiranaItem(item.id);
                            }}
                            className="grid shrink-0 place-items-center"
                            style={{ width: 48, height: 48, marginRight: 4 }}
                            aria-label={`${item.name} list se hatayein`}
                          >
                            <Icon name="close" size={17} color="var(--muted)" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>

            <div className="mt-6 flex flex-col gap-3">
              {pending > 0 ? (
                <a
                  href={kiranaWhatsAppUrl(items)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => haptic('tap')}
                  className="r-cta tap-spring"
                  style={{ background: '#1F8F4E' }}
                >
                  <Icon name="share" size={19} color="#fff" /> WhatsApp pe bhejein
                </a>
              ) : (
                <div className="status-banner status-banner--success flex-col items-center text-center">
                  <p className="m-0 text-[15px] font-bold">Sab saaman aa gaya 🎉</p>
                  <p className="m-0 mt-1 text-[13px]">Ab bas rasoi mein jaana hai.</p>
                </div>
              )}

              <div className="flex gap-3">
                {ticked > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearCheckedKirana();
                      toast(`${ticked} li hui cheezein hata di`);
                    }}
                    className="tap-spring flex-1 rounded-[16px] text-[14px] font-semibold"
                    style={{ minHeight: 48, background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  >
                    Li hui hatayein
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClearAll}
                  className="tap-spring flex-1 rounded-[16px] text-[14px] font-semibold"
                  style={{
                    minHeight: 48,
                    background: confirmClearAll ? 'var(--hero-dk)' : 'var(--card)',
                    border: '1px solid var(--border)',
                    color: confirmClearAll ? '#fff' : 'var(--hero-dk)',
                  }}
                >
                  {confirmClearAll ? 'Pakka? Haan, saaf karein' : 'Poori list saaf karein'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
