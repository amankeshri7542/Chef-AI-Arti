'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import BackButton from '@/components/BackButton/BackButton';
import UpgradeModal from '@/components/UpgradeModal/UpgradeModal';
import ArtiLoader from '@/components/ArtiLoader/ArtiLoader';
import type { Recipe } from '@/types/index';
import type { GeneratedRecipe } from '@/lib/generate-recipe';
import Icon from '@/components/editorial/Icon';
import { SectionHead } from '@/components/editorial/SectionHead';
import { GridCard } from '@/components/editorial/RecipeCards';

function BachaHeader() {
  return (
    <header className="screen-header flex items-start gap-3">
      <BackButton fallback="/home" className="bg-[var(--hero-lt)] text-[var(--hero-dk)]" />
      <div className="screen-header__copy pt-0.5">
        <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Kuch bhi waste nahi</div>
        <h1 className="screen-title">Bacha Hua</h1>
        <p className="screen-subtitle">Bache khaane ko nayi dish mein badlein</p>
      </div>
    </header>
  );
}

interface Props {
  isPaid: boolean;
}

interface ChipDef {
  emoji: string;
  label: string;
}

const CHIPS: ChipDef[] = [
  { emoji: '🍚', label: 'Thanda Chawal' },
  { emoji: '🫓', label: 'Bachi Roti' },
  { emoji: '🫘', label: 'Aadhi Dal' },
  { emoji: '🥔', label: 'Pakay Aloo' },
  { emoji: '🥬', label: 'Bachi Sabzi' },
  { emoji: '🍳', label: 'Bacha Anda' },
  { emoji: '🧅', label: 'Pyaz Tamatar' },
  { emoji: '🍞', label: 'Double Roti' },
  { emoji: '🥛', label: 'Dahi/Chhachh' },
  { emoji: '➕', label: 'Kuch aur...' },
];

const CUSTOM_LABEL = 'Kuch aur...';

interface GeneratedResult {
  pendingId: string;
  recipe: GeneratedRecipe;
}

type Stage = 'select' | 'loading' | 'results';

export default function BachaHuaClient({ isPaid }: Props) {
  const router = useRouter();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  if (!isPaid) {
    return (
      <div className="app-screen safe-bottom">
        <BachaHeader />

        <div className="screen-content">
          <section className="home-hero r-card card-entry text-center">
            <span className="mx-auto grid h-20 w-20 place-items-center rounded-[26px]" style={{ background: 'var(--hero-lt)', boxShadow: 'inset 0 1px 0 white' }}>
              <Icon name="pot" size={40} color="var(--hero-dk)" sw={1.5} />
            </span>
            <div className="t-overline mt-5" style={{ color: 'var(--hero-dk)' }}>Premium rasoi saathi</div>
            <h2 className="t-display mt-2" style={{ fontSize: 26, color: 'var(--text)' }}>Bacha hua khaana waste nahi hoga</h2>
            <p className="mx-auto mt-2 max-w-[320px] text-[14px] leading-6" style={{ color: 'var(--muted)' }}>
              Roti, chawal, dal ya sabzi chuniye. Jo bacha hai, Arti usi se ek asli banne wali dish batayegi.
            </p>
          </section>

          <div className="mt-5 grid gap-2.5">
            {[
              'Ek saath kai bachi cheezein milaiye',
              'Jo ghar mein hai, usi ke hisaab se ideas',
              'Library mein na mile toh Arti nayi recipe banayegi',
            ].map((benefit) => (
              <div key={benefit} className="status-banner">
                <Icon name="check" size={18} color="var(--green)" sw={2.3} />
                <p className="m-0 text-[13.5px] leading-5">{benefit}</p>
              </div>
            ))}
          </div>

          <button type="button" onClick={() => setUpgradeOpen(true)} className="r-cta tap-spring mt-5">
            <Icon name="sparkle" size={20} color="#fff" /> Premium dekhein · ₹150/mahina
          </button>
          <p className="mt-3 text-center text-[13px] leading-5" style={{ color: 'var(--muted)' }}>Payment se pehle plan ki poori jaankari dikhegi.</p>
        </div>

        <UpgradeModal isOpen={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
      </div>
    );
  }

  return <BachaHuaPaid router={router} />;
}

function BachaHuaPaid({ router }: { router: ReturnType<typeof useRouter> }) {
  const [stage, setStage] = useState<Stage>('select');
  const [selected, setSelected] = useState<string[]>([]);
  const [customActive, setCustomActive] = useState(false);
  const [customText, setCustomText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [generated, setGenerated] = useState<GeneratedResult | null>(null);

  function toggleChip(label: string) {
    if (label === CUSTOM_LABEL) {
      setCustomActive((current) => !current);
      return;
    }
    setSelected((current) => current.includes(label) ? current.filter((item) => item !== label) : [...current, label]);
  }

  function buildIngredients(): string[] {
    const custom = customActive
      ? customText.split(',').map((item) => item.trim()).filter(Boolean)
      : [];
    return [...selected, ...custom].slice(0, 5);
  }

  const hasSelection = selected.length > 0 || (customActive && customText.trim().length > 0);
  const selectedCount = buildIngredients().length;

  async function handleSuggest() {
    const ingredients = buildIngredients();
    if (ingredients.length === 0) return;

    setError(null);
    setStage('loading');

    try {
      const response = await fetch('/api/bacha-hua/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredients }),
      });

      const data = (await response.json()) as {
        recipes?: Recipe[];
        generated?: GeneratedResult;
        error?: string;
      };

      if (response.status === 403) {
        setError('Yeh Premium wali suvidha hai.');
        setUpgradeOpen(true);
        setStage('select');
        return;
      }
      if (!response.ok) {
        setError(data.error ?? 'Suggestions abhi load nahi hui. Dobara try karein.');
        setStage('select');
        return;
      }

      setRecipes(data.recipes ?? []);
      setGenerated(data.generated ?? null);
      setStage('results');
    } catch {
      setError('Internet connection check karke dobara try karein.');
      setStage('select');
    }
  }

  function reset() {
    setSelected([]);
    setCustomActive(false);
    setCustomText('');
    setRecipes([]);
    setGenerated(null);
    setError(null);
    setStage('select');
  }

  return (
    <div className="app-screen safe-bottom">
      <BachaHeader />

      {stage === 'select' && (
        <div className="screen-content screen-content--tight">
          <section className="home-hero r-card card-entry">
            <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Kadam 1 · Bacha hua chunein</div>
            <h2 className="t-display mt-2" style={{ fontSize: 24, color: 'var(--text)' }}>Aaj kya bacha hai?</h2>
            <p className="mt-2 text-[14px] leading-6" style={{ color: 'var(--muted)' }}>Zyada se zyada 5 cheezein chuniye. Arti unhe sahi cooking time ke saath milayegi.</p>
          </section>

          {error && (
            <div role="alert" className="status-banner status-banner--error mt-4">
              <Icon name="alert" size={18} color="var(--danger-dk)" /><p className="m-0 text-[13px] leading-5">{error}</p>
            </div>
          )}

          <section className="mt-6">
            <SectionHead over="Jaldi chunein" title="Jo available hai chunein" />
            <div className="surface-card mt-4 p-4">
              <div className="flex flex-wrap gap-2">
                {CHIPS.map((chip) => {
                  const active = chip.label === CUSTOM_LABEL ? customActive : selected.includes(chip.label);
                  return (
                    <button key={chip.label} type="button" onClick={() => toggleChip(chip.label)} className={`r-chip tap-spring ${active ? 'on' : ''}`} aria-pressed={active}>
                      <span aria-hidden>{chip.emoji}</span> {chip.label}
                    </button>
                  );
                })}
              </div>

              {customActive && (
                <label className="mt-4 block">
                  <span className="mb-2 block text-[13px] font-semibold" style={{ color: 'var(--text)' }}>Baaki samagri</span>
                  <input type="text" value={customText} onChange={(event) => setCustomText(event.target.value)} placeholder="Jaise: paneer, hari chutney" className="input-surface w-full px-4 outline-none" />
                  <span className="mt-1.5 block text-[13px]" style={{ color: 'var(--muted)' }}>Ek se zyada cheezein comma se alag karein.</span>
                </label>
              )}
            </div>
          </section>

          <button type="button" onClick={() => void handleSuggest()} disabled={!hasSelection} className="r-cta tap-spring mt-5 disabled:opacity-50">
            <Icon name="sparkle" size={20} color="#fff" /> {selectedCount > 0 ? `${selectedCount} cheezon se ideas dekhein` : 'Pehle bacha hua chunein'}
          </button>
        </div>
      )}

      {stage === 'loading' && (
        <div className="screen-content flex min-h-[58vh] flex-col items-center justify-center text-center" aria-live="polite" aria-busy="true">
          <ArtiLoader message="Bache khaane ka sabse achha jod soch rahi hoon" />
          <p className="mt-4 max-w-[280px] text-[12.5px] leading-5" style={{ color: 'var(--muted)' }}>Library ki recipe aur nayi custom recipe, dono dekh rahi hoon.</p>
        </div>
      )}

      {stage === 'results' && (
        <div className="screen-content screen-content--tight">
          <section className="mb-5">
            <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Kadam 2 · Dish chunein</div>
            <h2 className="t-display mt-2" style={{ fontSize: 25, color: 'var(--text)' }}>Bache khaane se agla khaana</h2>
            <p className="mt-2 text-[13.5px] leading-5" style={{ color: 'var(--muted)' }}>Recipe kholkar samagri aur steps ek baar dekh lijiye.</p>
          </section>

          {recipes.length > 0 && (
            <div className="card-grid">
              {recipes.map((recipe, index) => <GridCard key={recipe.id} recipe={recipe} idx={index % 6} onOpen={(id) => router.push('/recipe/' + id)} />)}
            </div>
          )}

          {generated && (
            <button type="button" onClick={() => router.push('/recipe/pending/' + generated.pendingId)} className="r-card tap-spring mt-4 block w-full p-4 text-left">
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold text-white" style={{ background: 'var(--hero-dk)' }}>
                <Icon name="sparkle" size={12} color="#fff" /> Aapke liye banayi
              </span>
              <p className="t-display mt-2" style={{ fontSize: 18, color: 'var(--text)' }}>{generated.recipe.name_hinglish}</p>
              <p className="t-caption mt-1">Arti ne aapke chune hue bache khaane ke liye banayi hai.</p>
            </button>
          )}

          {recipes.length === 0 && !generated && (
            <div className="status-banner status-banner--warning">
              <p className="m-0 text-[13.5px] leading-5">Is jod ke liye abhi koi recipe nahi mili. Cheezein badalkar dobara try karein.</p>
            </div>
          )}

          <button type="button" onClick={reset} className="r-cta ghost tap-spring mt-5">
            <Icon name="refresh" size={19} color="var(--hero-dk)" /> Doosra combination try karein
          </button>
        </div>
      )}

      <UpgradeModal isOpen={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
    </div>
  );
}
