'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import imageCompression from 'browser-image-compression';
import type { IngredientChip, Recipe } from '@/types/index';
import IngredientChips from '@/components/IngredientChips/IngredientChips';
import { buildHinglishQuery } from '@/lib/ingredient-map';
import BackButton from '@/components/BackButton/BackButton';
import ArtiLoader from '@/components/ArtiLoader/ArtiLoader';
import Icon from '@/components/editorial/Icon';
import { SectionHead } from '@/components/editorial/SectionHead';
import { GridCard } from '@/components/editorial/RecipeCards';

type PageState = 'capture' | 'review' | 'results';

const FLOW_META: Record<PageState, { step: number; label: string }> = {
  capture: { step: 1, label: 'Photo' },
  review: { step: 2, label: 'Samagri' },
  results: { step: 3, label: 'Recipes' },
};

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('File read failed'));
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      const base64 = value.split(',')[1];
      if (!base64) {
        reject(new Error('Invalid image data'));
        return;
      }
      resolve(base64);
    };
    reader.readAsDataURL(file);
  });
}

function FlowProgress({ state }: { state: PageState }) {
  const meta = FLOW_META[state];
  return (
    <div className="flow-progress" role="group" aria-label={`Kadam ${meta.step} / 3: ${meta.label}`}>
      <span className="flow-progress__label">{meta.step}/3 · {meta.label}</span>
      <span className="flow-progress__track" aria-hidden>
        <span className="flow-progress__bar" style={{ width: `${(meta.step / 3) * 100}%` }} />
      </span>
    </div>
  );
}

function scansLeftText(remaining: number | null): string {
  if (remaining === null) return 'Photo lijiye, Arti samagri pehchanegi';
  if (remaining <= 0) return 'Aaj ke scans ho gaye — kal phir';
  return `Aaj ${remaining} scan baaki`;
}

export default function FridgeClient({ initialRemaining }: { initialRemaining: number | null }) {
  const router = useRouter();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const [state, setState] = useState<PageState>('capture');
  const [chips, setChips] = useState<IngredientChip[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [isEmptyStateFallback, setIsEmptyStateFallback] = useState(false);
  const [triggerCase2, setTriggerCase2] = useState(false);
  // Real count from the server (null = unknown → don't block, don't invent).
  const [remaining, setRemaining] = useState<number | null>(initialRemaining);
  const outOfScans = remaining !== null && remaining <= 0;
  // Local preview of the photo being scanned (object URL, revoked on change).
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setGenError(null);
    try {
      const response = await fetch('/api/recipes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ingredients: chips.map((chip) => chip.name),
          query: chips.map((chip) => chip.name).join(', '),
        }),
      });

      if (response.status === 429) {
        setGenError('Aaj ki recipe generation limit ho gayi. Kal phir try karein.');
        return;
      }
      if (!response.ok) {
        setGenError('Recipe abhi nahi ban saki. Dobara try karein.');
        return;
      }

      const data: { pendingId?: string } = await response.json();
      if (data.pendingId) {
        router.push('/recipe/pending/' + data.pendingId);
        return;
      }
      setGenError('Recipe abhi nahi ban saki. Dobara try karein.');
    } catch {
      setGenError('Internet connection check karke dobara try karein.');
    } finally {
      setGenerating(false);
    }
  }

  const handleFile = useCallback(async (file: File) => {
    setError(null);
    setLoading(true);
    setPreviewUrl(URL.createObjectURL(file));

    try {
      const compressed = await imageCompression(file, {
        maxWidthOrHeight: 800,
        maxSizeMB: 1.5,
        useWebWorker: true,
      });
      const imageBase64 = await fileToBase64(compressed);

      const validateResponse = await fetch('/api/fridge/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 }),
      });

      if (validateResponse.status === 429) {
        const data = await validateResponse.json();
        setError(data.error ?? 'Aaj ke scans khatam ho gaye.');
        setRemaining(0);
        return;
      }
      if (!validateResponse.ok) {
        const data = await validateResponse.json().catch(() => null);
        setError(data?.error ?? 'Photo clear nahi lagi. Fridge ko saamne se dobara photo lein.');
        return;
      }

      const scanResponse = await fetch('/api/fridge/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 }),
      });

      if (scanResponse.status === 429) {
        const data = await scanResponse.json();
        setError(data.error ?? 'Aaj ke scans khatam ho gaye.');
        setRemaining(0);
        return;
      }
      if (!scanResponse.ok) {
        setError('Scan complete nahi hua. Photo clear karke dobara try karein.');
        return;
      }

      const data: { chips: IngredientChip[]; remaining: number } = await scanResponse.json();
      setChips(data.chips);
      setRemaining(data.remaining);
      setState('review');
    } catch {
      setError('Photo process nahi ho saki. Internet aur photo format check karke dobara try karein.');
    } finally {
      setLoading(false);
    }
  }, []);

  function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void handleFile(file);
    event.target.value = '';
  }

  async function handleConfirm() {
    if (chips.length === 0 || loading) return;
    setLoading(true);
    setError(null);
    try {
      const query = buildHinglishQuery(chips.map((chip) => chip.name));
      const response = await fetch('/api/recipes/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });

      if (!response.ok) {
        setError('Recipes abhi load nahi hui. Dobara try karein.');
        return;
      }

      const data: { recipes: Recipe[]; isEmptyStateFallback?: boolean } = await response.json();
      if (!data.recipes || data.recipes.length === 0) {
        setTriggerCase2(true);
        setRecipes([]);
      } else {
        setRecipes(data.recipes);
        setIsEmptyStateFallback(data.isEmptyStateFallback ?? false);
        setTriggerCase2(false);
      }
      setState('results');
    } catch {
      setError('Internet connection check karke dobara try karein.');
    } finally {
      setLoading(false);
    }
  }

  function resetToCapture() {
    setState('capture');
    setPreviewUrl(null);
    setChips([]);
    setRecipes([]);
    setError(null);
    setGenError(null);
    setTriggerCase2(false);
    setIsEmptyStateFallback(false);
  }

  const hiddenInputs = (
    <>
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFileChange} />
      <input ref={galleryInputRef} type="file" accept="image/*" className="hidden" onChange={onFileChange} />
    </>
  );

  const renderHeader = (title: string, subtitle: string, onBack?: () => void) => (
    <>
      <header className="screen-header flex items-start gap-3">
        <BackButton fallback="/home" onClick={onBack} className="bg-[var(--hero-lt)] text-[var(--hero-dk)]" />
        <div className="screen-header__copy pt-0.5">
          <div className="t-overline mb-0.5 flex items-center gap-1.5" style={{ color: 'var(--hero-dk)' }}>
            <Icon name="fridge" size={14} color="var(--hero-dk)" /> Smart rasoi
          </div>
          <h1 className="screen-title">{title}</h1>
          <p className="screen-subtitle">{subtitle}</p>
        </div>
      </header>
      <FlowProgress state={state} />
    </>
  );

  if (state === 'capture') {
    return (
      <div className="app-screen safe-bottom">
        {hiddenInputs}
        {renderHeader('Fridge Scan', scansLeftText(remaining))}

        <div className="screen-content screen-content--tight fade-in">
          {loading && previewUrl ? (
            <div className="scan-preview is-scanning" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element -- local object URL, not optimisable */}
              <img src={previewUrl} alt="" />
            </div>
          ) : (
            <section className="camera-stage">
              <div className="camera-stage__orb"><Icon name="camera" size={38} color="var(--hero)" sw={1.7} /></div>
              <div className="t-overline mt-5" style={{ color: 'var(--hero-dk)' }}>Photo se samagri</div>
              <h2 className="t-display mt-2" style={{ fontSize: 25, color: 'var(--text)' }}>Fridge ka ek clear photo</h2>
              <p className="mx-auto mt-2 max-w-[310px] text-[14px] leading-6" style={{ color: 'var(--muted)' }}>
                Arti samagri pehchan kar sirf wahi recipes dikhayegi jo sach mein ban sakti hain.
              </p>
              <div className="camera-tips" aria-label="Photo ke liye tips">
                <span className="camera-tip">💡 Light achhi ho</span>
                <span className="camera-tip">📦 Items visible ho</span>
                <span className="camera-tip">📷 Camera seedha ho</span>
              </div>
            </section>
          )}

          <div className="my-7 flex flex-col items-center">
            <button type="button" aria-label="Camera se fridge ki photo lein" disabled={outOfScans || loading} onClick={() => cameraInputRef.current?.click()} className="capture-button tap-spring">
              <Icon name="camera" size={36} color="#fff" sw={1.8} />
            </button>
            <span className="mt-3 text-[13px] font-semibold" style={{ color: 'var(--text)' }}>{loading ? 'Photo process ho rahi hai…' : 'Camera kholne ke liye tap karein'}</span>
          </div>

          <button type="button" disabled={outOfScans || loading} onClick={() => galleryInputRef.current?.click()} className="r-cta ghost tap-spring disabled:opacity-40">
            <Icon name="gallery" size={19} color="var(--hero-dk)" /> Gallery se photo choose karein
          </button>

          <div aria-live="polite" aria-busy={loading}>
            {loading && <ArtiLoader className="mt-6" message="Photo samajh rahi hoon" />}
          </div>

          {error && !loading && (
            <div role="alert" className="status-banner status-banner--error mt-4">
              <Icon name="alert" size={18} color="var(--danger-dk)" />
              <p className="m-0 text-[13px] leading-5">{error}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (state === 'review') {
    return (
      <div className="app-screen safe-bottom">
        {renderHeader('Samagri check karein', 'Galat cheez hataiye, chhooti hui cheez jodiye', () => setState('capture'))}

        <div className="screen-content screen-content--tight fade-in">
          <div className="status-banner status-banner--success mb-5">
            <Icon name="check" size={20} color="var(--green)" sw={2.4} />
            <p className="m-0 text-[13.5px] leading-5"><strong>{chips.length} cheezein</strong> pehchani gayi. Recipe dhoondhne se pehle list ek baar dekh lijiye.</p>
          </div>

          {previewUrl && (
            <div className="scan-preview mb-4" style={{ maxWidth: 180 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- local object URL, not optimisable */}
              <img src={previewUrl} alt="Aapki fridge photo" style={{ maxHeight: 130 }} />
            </div>
          )}
          <SectionHead over="Arti ne pehchana" title="Aapke fridge mein" style={{ marginBottom: 14 }} />
          <div className="surface-card p-4">
            <IngredientChips chips={chips} onChange={setChips} />
          </div>

          {error && (
            <div role="alert" className="status-banner status-banner--error mt-4">
              <Icon name="alert" size={18} color="var(--danger-dk)" /><p className="m-0 text-[13px]">{error}</p>
            </div>
          )}

          <button type="button" disabled={chips.length === 0 || loading} onClick={() => void handleConfirm()} className="r-cta tap-spring mt-5 disabled:opacity-40" style={{ background: 'var(--green)' }} aria-busy={loading}>
            <Icon name="sparkle" size={20} color="#fff" /> {loading ? 'Recipes dhoondh rahi hoon…' : `${chips.length} cheezon se recipes dekhein`}
          </button>
          <button type="button" onClick={() => setState('capture')} className="mt-2 min-h-12 w-full text-center text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>Nayi photo lena hai</button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-screen safe-bottom">
      {renderHeader('Aap kya bana sakte hain', 'Aapki confirm ki hui samagri ke hisaab se', () => setState('review'))}

      <div className="screen-content screen-content--tight">
        {triggerCase2 ? (
          <div className="r-card card-entry p-6 text-center">
            {generating ? (
              <ArtiLoader message="Arti custom recipe bana rahi hai" />
            ) : (
              <>
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-[22px]" style={{ background: 'var(--hero-lt)' }}><Icon name="pot" size={30} color="var(--hero-dk)" sw={1.6} /></span>
                <div className="t-overline mt-4" style={{ color: 'var(--hero-dk)' }}>Poora match nahi mila</div>
                <h2 className="t-display mt-2" style={{ fontSize: 22, color: 'var(--text)' }}>In ingredients ke liye custom recipe?</h2>
                <p className="mt-2 text-[14px] leading-6" style={{ color: 'var(--muted)' }}>Arti trusted video sources se ek workable recipe bana sakti hai.</p>
                <button type="button" onClick={() => void handleGenerate()} className="r-cta tap-spring mt-5" aria-busy={generating}>
                  <Icon name="sparkle" size={20} color="#fff" /> Custom recipe banaiye
                </button>
                {genError && <p role="alert" className="mt-3 text-[13px]" style={{ color: 'var(--danger-dk)' }}>{genError}</p>}
              </>
            )}
          </div>
        ) : (
          <>
            {isEmptyStateFallback && <div className="status-banner status-banner--warning mb-4"><p className="m-0 text-[13px]">Bilkul yahi combination nahi mila, isliye sabse kareeb wali recipes dikh rahi hain.</p></div>}
            <SectionHead over="Samagri se match" title="Yeh ban sakti hain" style={{ marginBottom: 14 }} />
            <div className="card-grid">
              {recipes.map((recipe, index) => <GridCard key={recipe.id} recipe={recipe} idx={index % 6} onOpen={(id) => router.push('/recipe/' + id)} />)}
            </div>
          </>
        )}

        <button type="button" onClick={resetToCapture} className="r-cta ghost tap-spring mt-5">
          <Icon name="camera" size={19} color="var(--hero-dk)" /> Naya fridge scan
        </button>
      </div>
    </div>
  );
}
