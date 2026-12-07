'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Recipe } from '@/types/index';
import BackButton from '@/components/BackButton/BackButton';
import ArtiLoader from '@/components/ArtiLoader/ArtiLoader';
import Icon from '@/components/editorial/Icon';
import DishImage from '@/components/editorial/DishArt';
import { istDateString } from '@/lib/ist-date';
import { scaleIngredients } from '@/lib/portion';
import { addToKirana } from '@/lib/kirana';
import { toast } from '@/lib/toast';
import { haptic } from '@/lib/haptics';
import { spiceLabel } from '@/lib/labels';
import { displayMinutes } from '@/lib/recipe-time';

type SlotKey = 'nashta' | 'dopahar' | 'raat';

interface ThaliData {
  nashta: Recipe | null;
  dopahar: Recipe | null;
  raat: Recipe | null;
}

interface StoredThali {
  /** IST calendar day (YYYY-MM-DD) the plan belongs to — expires next day. */
  date: string;
  confirmed: boolean;
  familySize: number;
  thali: ThaliData;
}

const MEAL_SLOTS = [
  { key: 'nashta' as const, index: '01', label: 'Nashta', time: 'Subah · 8:30', helper: 'Din ki easy shuruaat' },
  { key: 'dopahar' as const, index: '02', label: 'Dopahar', time: 'Dopahar · 1:00', helper: 'Balanced ghar ka khaana' },
  { key: 'raat' as const, index: '03', label: 'Raat', time: 'Raat · 8:00', helper: 'Halka aur satisfying' },
];

const EMPTY_THALI: ThaliData = { nashta: null, dopahar: null, raat: null };

function storageKey(userId: string): string {
  return `aaj_ki_thali_v2_${userId}`;
}

function readStored(userId: string): StoredThali | null {
  try {
    // Drop the old ids-only format (aaj_ki_thali_<user>_<date>).
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(`aaj_ki_thali_${userId}_`)) localStorage.removeItem(k);
    }
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredThali;
    if (!parsed || parsed.date !== istDateString() || !parsed.thali) {
      localStorage.removeItem(storageKey(userId));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStored(userId: string, value: StoredThali): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(value));
  } catch {
    // storage full / private mode — plan just won't survive a reload
  }
}

function idsOf(thali: ThaliData | null): string[] {
  if (!thali) return [];
  return [thali.nashta?.id, thali.dopahar?.id, thali.raat?.id].filter((id): id is string => Boolean(id));
}

export default function ThaliClient({ userId }: { userId: string }) {
  const router = useRouter();
  const [thali, setThali] = useState<ThaliData | null>(null);
  const [familySize, setFamilySize] = useState(4);
  const [loading, setLoading] = useState(true);
  const [planned, setPlanned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [swapping, setSwapping] = useState<SlotKey | null>(null);

  const persist = useCallback(
    (next: ThaliData, confirmed: boolean, size: number) => {
      writeStored(userId, { date: istDateString(), confirmed, familySize: size, thali: next });
    },
    [userId],
  );

  const fetchThali = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/thali/suggest');
      if (!response.ok) {
        setError('Aaj ka meal plan abhi load nahi hua. Dobara try karein.');
        return;
      }
      const data: ThaliData & { familySize?: number } = await response.json();
      const next: ThaliData = { nashta: data.nashta ?? null, dopahar: data.dopahar ?? null, raat: data.raat ?? null };
      const size = data.familySize ?? 4;
      setThali(next);
      setFamilySize(size);
      setPlanned(false);
      persist(next, false, size);
    } catch {
      setError('Internet connection check karke dobara try karein.');
    } finally {
      setLoading(false);
    }
  }, [persist]);

  // Restore today's plan exactly (draft or confirmed); fetch only if none.
  useEffect(() => {
    const stored = readStored(userId);
    if (stored) {
      setThali(stored.thali);
      setFamilySize(stored.familySize || 4);
      setPlanned(stored.confirmed);
      setLoading(false);
      return;
    }
    void fetchThali();
  }, [userId, fetchThali]);

  const hasMeals = idsOf(thali).length > 0;

  async function swapSlot(slot: SlotKey) {
    if (swapping || !thali) return;
    haptic('tap');
    setSwapping(slot);
    try {
      const exclude = idsOf(thali).join(',');
      const response = await fetch(`/api/thali/suggest?slot=${slot}&exclude=${encodeURIComponent(exclude)}`);
      if (!response.ok) throw new Error(String(response.status));
      const data: Partial<ThaliData> = await response.json();
      const recipe = data[slot] ?? null;
      if (!recipe) {
        toast('Is meal ke liye aur option nahi mila');
        return;
      }
      const next = { ...thali, [slot]: recipe };
      setThali(next);
      persist(next, false, familySize);
    } catch {
      toast.error('Abhi badal nahi paaye. Dobara try karein.');
    } finally {
      setSwapping(null);
    }
  }

  function confirmThali() {
    if (!hasMeals || !thali) return;
    haptic('success');
    persist(thali, true, familySize);
    setPlanned(true);
  }

  function resetThali() {
    if (thali) persist(thali, false, familySize);
    setPlanned(false);
  }

  function addThaliToKirana() {
    if (!thali) return;
    let total = 0;
    for (const slot of MEAL_SLOTS) {
      const recipe = thali[slot.key];
      if (!recipe?.ingredients?.length) continue;
      const scaled = scaleIngredients(recipe.ingredients, recipe.base_family_size || familySize, familySize);
      total += addToKirana(
        recipe.name_hinglish,
        scaled.map((ing) => ({ name: ing.name, qty: ing.qty_desi })),
      );
    }
    if (total === 0) {
      toast('Thali ki samagri abhi nahi mili');
      return;
    }
    haptic('success');
    toast.success('Poori thali ka saaman kirana list mein aa gaya 🛒');
  }

  return (
    <div className="app-screen safe-bottom">
      <header className="screen-header sticky top-0 z-20 flex items-start gap-3" style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
        <BackButton fallback="/home" className="bg-[var(--hero-lt)] text-[var(--hero-dk)]" />
        <div className="screen-header__copy pt-0.5">
          <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Din bhar ka khaana</div>
          <h1 className="screen-title">Aaj ki Thali</h1>
          <p className="screen-subtitle">Teen meals, ek clear plan</p>
        </div>
      </header>

      <div className="screen-content screen-content--tight">
        <section className="home-hero r-card card-entry stg-1">
          <div className="t-overline" style={{ color: 'var(--hero-dk)', marginBottom: 8 }}>Aaj ka plan</div>
          <h2 className="t-display" style={{ margin: 0, fontSize: 25, color: 'var(--text)', maxWidth: 330 }}>Har meal ka decision ek baar mein</h2>
          <p style={{ margin: '8px 0 0', color: 'var(--muted)', fontSize: 14, lineHeight: 1.6 }}>
            Arti aapki pasand ke hisaab se nashta, dopahar aur raat ka khaana chunti hai. Koi dish na jache toh &quot;Badlein&quot; dabaiye.
          </p>
        </section>

        <div aria-live="polite" aria-busy={loading}>
          {loading && <ArtiLoader className="py-16" message="Aaj ke meals balance kar rahi hoon" />}
        </div>

        {!loading && error && (
          <div role="alert" className="status-banner status-banner--error mt-5">
            <span aria-hidden>!</span>
            <div className="flex-1">
              <p className="m-0 text-[13.5px] leading-5">{error}</p>
              <button type="button" onClick={() => void fetchThali()} className="mt-2 text-[13px] font-semibold underline" style={{ color: 'inherit', minHeight: 48 }}>Dobara try karein</button>
            </div>
          </div>
        )}

        {!loading && !error && (
          <div className="animate-content-fade mt-5 flex flex-col gap-3.5">
            {MEAL_SLOTS.map((slot, index) => {
              const recipe = (thali ?? EMPTY_THALI)[slot.key];
              const isSwapping = swapping === slot.key;
              return (
                <article key={slot.key} className={`meal-card r-card card-entry stg-${index + 1}`} aria-busy={isSwapping}>
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="meal-card__number">{slot.index}</span>
                      <div>
                        <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>{slot.label}</div>
                        <p className="m-0 text-[11.5px]" style={{ color: 'var(--muted)' }}>{slot.helper}</p>
                      </div>
                    </div>
                    <span className="r-pill" style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}>
                      <Icon name="clock" size={12} color="var(--muted)" /> {slot.time}
                    </span>
                  </div>

                  {recipe ? (
                    <div className="flex items-center gap-2" style={{ opacity: isSwapping ? 0.5 : 1, transition: 'opacity .2s' }}>
                      <button type="button" onClick={() => router.push(`/recipe/${recipe.id}`)} className="tap-spring flex min-w-0 flex-1 items-center gap-3 text-left" style={{ minHeight: 76 }} aria-label={`${recipe.name_hinglish} recipe kholein`}>
                        <DishImage recipe={recipe} sizes="76px" style={{ width: 76, height: 76, borderRadius: 18, flexShrink: 0 }} />
                        <span className="min-w-0 flex-1">
                          <span className="t-display block" style={{ fontSize: 18, color: 'var(--text)', lineHeight: 1.25 }}>{recipe.name_hinglish}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: 'var(--muted)' }}>
                            <span>{displayMinutes(recipe)} min</span>
                            <span aria-hidden>·</span>
                            <span>{spiceLabel(recipe.spice_level)}</span>
                          </span>
                        </span>
                      </button>
                      {!planned && (
                        <button
                          type="button"
                          onClick={() => void swapSlot(slot.key)}
                          disabled={swapping !== null}
                          className="tap-spring flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-[16px] text-[12px] font-semibold disabled:opacity-50"
                          style={{ width: 56, minHeight: 56, background: 'var(--hero-lt)', color: 'var(--hero-dk)' }}
                          aria-label={`${slot.label} ki dish badlein`}
                        >
                          <span className={isSwapping ? 'animate-spin' : undefined} style={{ display: 'inline-flex' }}>
                            <Icon name="refresh" size={18} color="var(--hero-dk)" />
                          </span>
                          Badlein
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-[18px] border border-dashed p-4 text-center" style={{ borderColor: 'var(--border)', background: 'var(--hero-lt)' }}>
                      <p className="t-caption m-0">Is meal ke liye match nahi mila.</p>
                      <button type="button" onClick={() => router.push('/search')} className="r-chip on tap-spring mt-3">
                        <Icon name="search" size={15} color="#fff" /> Khud chunein
                      </button>
                    </div>
                  )}
                </article>
              );
            })}

            {planned ? (
              <div className="status-banner status-banner--success mt-1 flex-col items-center text-center">
                <span className="grid h-11 w-11 place-items-center rounded-[15px]" style={{ background: 'rgba(45,106,79,.12)' }}><Icon name="check" size={22} color="var(--green)" sw={2.4} /></span>
                <div>
                  <p className="m-0 text-[15px] font-bold">Aaj ki thali set hai</p>
                  <p className="mt-1 text-[13px] leading-5">Ab cooking ke waqt sirf recipe follow karni hai.</p>
                </div>
                <button type="button" onClick={resetThali} className="text-[13px] font-semibold underline" style={{ color: 'var(--green)', minHeight: 48 }}>Plan khol ke badlein</button>
              </div>
            ) : (
              <button type="button" onClick={confirmThali} disabled={!hasMeals || swapping !== null} className="r-cta tap-spring mt-1" style={{ background: 'var(--green)' }}>
                <Icon name="check" size={20} color="#fff" sw={2.4} /> Aaj ka plan pakka karein
              </button>
            )}

            {hasMeals && (
              <button type="button" onClick={addThaliToKirana} className="r-cta ghost tap-spring">
                <Icon name="plus" size={19} color="var(--hero-dk)" /> Poori thali ka saaman list mein daalein
              </button>
            )}

            {!planned && (
              <button type="button" onClick={() => void fetchThali()} disabled={loading || swapping !== null} className="r-cta ghost tap-spring">
                <Icon name="refresh" size={19} color="var(--hero-dk)" /> Naya combination dikhaiye
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
