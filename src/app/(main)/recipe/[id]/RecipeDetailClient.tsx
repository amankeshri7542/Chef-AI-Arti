'use client';

import { useState, useRef, useEffect, useMemo, type ReactNode } from 'react';
import { stopSpeaking } from '@/lib/tts';
import { useRouter } from 'next/navigation';
import { Recipe, Ingredient, UnitPreference, SubscriptionStatus } from '@/types/index';
import { scaleIngredients, shouldShowScalingWarning } from '@/lib/portion';
import { getIngredientEmoji } from '@/lib/emoji';
import Icon, { type IconName } from '@/components/editorial/Icon';
import { spiceLabel, regionLabel, vibeLabel } from '@/lib/labels';
import { displayMinutes } from '@/lib/recipe-time';
import DishImage from '@/components/editorial/DishArt';
import { SectionHead, Divider } from '@/components/editorial/SectionHead';
import PortionSelector from '@/components/PortionSelector/PortionSelector';
import TTSButton from '@/components/TTSButton/TTSButton';
import WhatsAppShare from '@/components/WhatsAppShare/WhatsAppShare';
import FloatingChatButton from '@/components/FloatingChatButton/FloatingChatButton';
import UpgradeModal from '@/components/UpgradeModal/UpgradeModal';
import LoginPromptModal from '@/components/LoginPromptModal/LoginPromptModal';
import NutritionDisplay from '@/components/NutritionDisplay/NutritionDisplay';
import { StarRatingInteractive, StarRatingDisplay } from '@/components/StarRating/StarRating';
import CommunityPhotos from '@/components/CommunityPhotos/CommunityPhotos';
import YouTubeEmbed from '@/components/YouTubeEmbed/YouTubeEmbed';
import PostCookSuggestions from '@/components/PostCookSuggestions/PostCookSuggestions';
import { toast } from '@/lib/toast';
import { haptic } from '@/lib/haptics';
import AddToKirana from '@/components/AddToKirana/AddToKirana';
import CookingMode, {
  useSamagriChecks,
  samagriKey,
  type CookIngredient,
  type CookCloseReason,
  type CookFinishStatus,
} from '@/components/CookingMode';

interface UserProps {
  family_size: number;
  subscription_status: SubscriptionStatus;
  preferred_unit: UnitPreference;
  is_vrat_mode: boolean;
}

interface RecipeDetailClientProps {
  recipe: Recipe;
  user: UserProps | null;
  isAuthenticated: boolean;
  /** True when cooking_history already has this recipe for this user (rating allowed on revisit). */
  hasCookedBefore?: boolean;
}

function ttsText(recipe: Recipe, scaledIngredients: Ingredient[], portionSize: number): string {
  const lines = [
    `${recipe.name_hinglish} — ${portionSize} logo ke liye.`,
    'Samagri:',
    ...scaledIngredients.map((i) => `${i.name}: ${i.qty_desi}`),
    'Banane ka tarika:',
    ...recipe.steps.map((s) => s.instruction),
  ];
  return lines.join('. ');
}

export default function RecipeDetailClient({
  recipe,
  user,
  isAuthenticated,
  hasCookedBefore = false,
}: RecipeDetailClientProps) {
  const router = useRouter();

  // Derive values from user (with sensible defaults for unauthenticated / missing user)
  const familySize = user?.family_size ?? 4;
  const unitPreference: UnitPreference = user?.preferred_unit ?? 'desi';
  const subscriptionStatus: SubscriptionStatus = user?.subscription_status ?? 'free';
  const isPaid = subscriptionStatus === 'paid';

  // Free tier caps portions at 6 — a free user with family_size 8 must not
  // start above the cap (seats 7+ are locked in PortionSelector).
  const [portionSize, setPortionSize] = useState(isPaid ? familySize : Math.min(familySize, 6));
  const [cookedLoading, setCookedLoading] = useState(false);
  const [cooked, setCooked] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [loginPromptOpen, setLoginPromptOpen] = useState(false);
  const [loginPromptFeature, setLoginPromptFeature] = useState('');
  const [userRating, setUserRating] = useState(0);
  const [ratingSubmitted, setRatingSubmitted] = useState(false);
  const [ratingLoading, setRatingLoading] = useState(false);
  const [avgRating, setAvgRating] = useState(recipe.avg_rating ?? 0);
  const [ratingCount, setRatingCount] = useState(recipe.rating_count ?? 0);

  // Heart/save state
  const [isSaved, setIsSaved] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);

  // Collapsible sections
  const [nutritionOpen, setNutritionOpen] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false);

  // Full-screen Cook Mode (one step per screen — see components/CookingMode)
  const [cookOpen, setCookOpen] = useState(false);
  const cookedSectionRef = useRef<HTMLDivElement>(null);
  // Shared in-flight "cooked" POST — the button and Cook Mode never double-post.
  const cookedReqRef = useRef<Promise<boolean> | null>(null);

  // Samagri tick-list — shared with Cook Mode's sheet (localStorage, 12h)
  const { checked: samagriChecked, toggle: toggleSamagri, reset: resetSamagri } = useSamagriChecks(recipe.id);

  // Always open the recipe from the top
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  // Hero entry: scale 1.05 → 1.0 over 400ms
  const [heroIn, setHeroIn] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setHeroIn(true));
    return () => cancelAnimationFrame(t);
  }, []);

  // Fetch user's existing rating on mount
  useEffect(() => {
    if (!isAuthenticated) return;
    fetch(`/api/recipes/${recipe.id}/rating`)
      .then((r) => r.json())
      .then((data) => {
        if (data.user_rating) {
          setUserRating(data.user_rating);
          setRatingSubmitted(true);
        }
      })
      .catch(() => {});
  }, [recipe.id, isAuthenticated]);

  // Fetch save state on mount
  useEffect(() => {
    if (!isAuthenticated) return;
    fetch(`/api/recipes/${recipe.id}/save`)
      .then((r) => r.json())
      .then((data) => {
        if (data.saved) setIsSaved(true);
      })
      .catch(() => {});
  }, [recipe.id, isAuthenticated]);

  // Read-aloud must never outlive the page: stop it when the user navigates
  // away (unmount) or the tab is hidden/closed (pagehide — bfcache, PWA swipe).
  useEffect(() => {
    const stop = () => stopSpeaking();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stopSpeaking();
    };
  }, []);

  async function handleSaveToggle() {
    if (!isAuthenticated) {
      showLoginPrompt('Recipe save karne');
      return;
    }
    if (saveLoading) return;
    setSaveLoading(true);
    // Optimistic update
    const wasSaved = isSaved;
    setIsSaved(!wasSaved);
    haptic('tap');
    if (!wasSaved) toast.success('Recipe save ho gayi ❤️');
    try {
      const res = await fetch(`/api/recipes/${recipe.id}/save`, {
        method: wasSaved ? 'DELETE' : 'POST',
      });
      if (!res.ok) {
        setIsSaved(wasSaved); // Rollback
      }
    } catch {
      setIsSaved(wasSaved); // Rollback
    } finally {
      setSaveLoading(false);
    }
  }

  async function handleRating(rating: number) {
    if (ratingLoading) return;
    setRatingLoading(true);
    try {
      const res = await fetch(`/api/recipes/${recipe.id}/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating }),
      });
      if (res.ok) {
        const data = await res.json();
        setUserRating(rating);
        setRatingSubmitted(true);
        setAvgRating(data.avg_rating);
        setRatingCount(data.rating_count);
      }
    } catch {
      // silent fail
    } finally {
      setRatingLoading(false);
    }
  }

  const scaledIngredients = useMemo(
    () => scaleIngredients(recipe.ingredients, recipe.base_family_size, portionSize),
    [recipe.ingredients, recipe.base_family_size, portionSize],
  );

  // Cook Mode gets the exact quantities this page shows (scaled + unit picked).
  const cookIngredients = useMemo<CookIngredient[]>(
    () =>
      scaledIngredients.map((ing) => ({
        name: ing.name,
        prep: ing.prep,
        qty: unitPreference === 'metric' ? ing.qty_metric : ing.qty_desi,
      })),
    [scaledIngredients, unitPreference],
  );
  const samagriReady = scaledIngredients.reduce(
    (n, ing, i) => n + (samagriChecked.has(samagriKey(i, ing.name)) ? 1 : 0),
    0,
  );

  function showLoginPrompt(feature: string) {
    setLoginPromptFeature(feature);
    setLoginPromptOpen(true);
  }

  /** POST the cook once; resolves true on success. No UI of its own. */
  function postCooked(): Promise<boolean> {
    if (cookedReqRef.current) return cookedReqRef.current;
    setCookedLoading(true);
    const req = (async () => {
      try {
        const res = await fetch(`/api/recipes/${recipe.id}/cooked`, { method: 'POST' });
        if (!res.ok) throw new Error(`cooked ${res.status}`);
        setCooked(true);
        return true;
      } catch {
        return false;
      } finally {
        setCookedLoading(false);
        cookedReqRef.current = null;
      }
    })();
    cookedReqRef.current = req;
    return req;
  }

  // Page "Bana liya!" button — reports its own result via haptic + toast.
  async function handleCooked() {
    if (!isAuthenticated) {
      showLoginPrompt('Bana liya mark karne');
      return;
    }
    if (cooked || cookedLoading) return;
    if (await postCooked()) {
      haptic('success');
    } else {
      haptic('warning');
      toast.error('Abhi save nahi ho paaya — thodi der mein "Bana liya!" dobara dabaiye.', 4500);
    }
  }

  // Cook Mode's "Bana liya!" — its celebration shows the result (retry / login
  // variant), so no toast or login sheet here: nothing stacks over the overlay.
  async function handleCookFinish(): Promise<CookFinishStatus> {
    if (!isAuthenticated) return 'guest';
    if (cooked) return 'saved';
    return (await postCooked()) ? 'saved' : 'failed';
  }

  function openCookMode() {
    haptic('tap');
    setCookOpen(true);
  }

  function handleCookClose(reason: CookCloseReason) {
    setCookOpen(false);
    if (reason === 'login') {
      // Cook Mode is closing first, so the login sheet never sits under/over it.
      showLoginPrompt('Bana liya save karne');
      return;
    }
    if (reason === 'finished') {
      // Land on the rating / post-cook suggestions block
      window.setTimeout(() => {
        cookedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    }
  }

  const totalMinutes = displayMinutes(recipe);

  return (
    <div className="min-h-screen pb-32" style={{ background: 'var(--cream)' }}>
      {/* Hero — full-bleed photo (or DishArt fallback), 290px, tadka sweep */}
      <div className="tadka-host" style={{ position: 'relative', height: 290 }}>
        <div
          className="absolute inset-0"
          style={{ transform: heroIn ? 'scale(1)' : 'scale(1.05)', transition: 'transform 400ms ease-out' }}
        >
          <DishImage recipe={recipe} big priority sizes="100vw" style={{ position: 'absolute', inset: 0 }} />
        </div>

        {/* Gradient overlay */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: 'linear-gradient(180deg, rgba(44,24,16,0.25) 0%, transparent 35%, transparent 55%, rgba(44,24,16,0.65) 100%)' }}
        />

        {/* YouTube-frame placeholder attribution */}
        {recipe.thumbnail_source === 'youtube-temp' && (
          <p className="pointer-events-none absolute bottom-1 right-2 text-white/80" style={{ fontSize: 10, zIndex: 3 }}>
            📺 Source: YouTube
          </p>
        )}

        {/* Overlay back button */}
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Wapas jaayein"
          className="tap-spring absolute left-3 top-3 flex items-center justify-center rounded-full"
          style={{ background: 'rgba(44,24,16,0.45)', backdropFilter: 'blur(6px)', height: 48, width: 48, zIndex: 3 }}
        >
          <Icon name="back" size={20} color="#fff" />
        </button>

        {/* Overlay heart button */}
        <button
          type="button"
          onClick={handleSaveToggle}
          aria-label={isSaved ? 'Save hatayein' : 'Recipe save karein'}
          className="tap-spring absolute right-3 top-3 flex items-center justify-center rounded-full"
          style={{ background: 'rgba(44,24,16,0.45)', backdropFilter: 'blur(6px)', height: 48, width: 48, zIndex: 3 }}
        >
          <span key={isSaved ? 'saved' : 'unsaved'} className={isSaved ? 'heart-pop animate-heart-pop' : ''}>
            <Icon name="heart" size={22} color={isSaved ? '#C0392B' : '#fff'} />
          </span>
        </button>

        {/* Vibes + Playfair title + hindi name */}
        <div style={{ position: 'absolute', left: 18, right: 18, bottom: 14, zIndex: 3 }}>
          {recipe.vibes.length > 0 && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
              {recipe.vibes.slice(0, 3).map((vibe) => (
                <span key={vibe} style={{ background: 'rgba(255,248,240,0.92)', color: 'var(--hero-dk)', fontSize: 11.5, fontWeight: 600, padding: '4px 10px', borderRadius: 99 }}>
                  {vibeLabel(vibe)}
                </span>
              ))}
            </div>
          )}
          <h1 className="t-display" style={{ color: '#fff', fontSize: 30, margin: 0, lineHeight: 1.15, textShadow: '0 2px 12px rgba(44,24,16,0.4)' }}>
            {recipe.name_hinglish}
          </h1>
          {recipe.name_hindi && (
            <div className="t-hindi" style={{ color: 'rgba(255,255,255,0.92)', fontSize: 15, marginTop: 2 }}>{recipe.name_hindi}</div>
          )}
        </div>
      </div>

      {/* Info pills — horizontal scroll */}
      <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '14px 18px 0' }}>
        <RPill icon="clock">{totalMinutes} min</RPill>
        <RPill icon="users">{portionSize} log</RPill>
        <RPill icon="chili">{spiceLabel(recipe.spice_level)}</RPill>
        <RPill icon="wheat">{regionLabel(recipe.region_origin) || 'Ghar ka khana'}</RPill>
        {ratingCount >= 3 && <RPill icon="star">{avgRating.toFixed(1)}</RPill>}
        {recipe.soak_required && <RPill icon="clock">Raat bhar bhigoyein</RPill>}
      </div>

      <div className="flex flex-col gap-4 px-[18px] py-4">
        {/* Description */}
        {recipe.description && (
          <p style={{ fontSize: 14.5, color: 'var(--text)', lineHeight: 1.55 }}>{recipe.description}</p>
        )}

        {/* Rating display */}
        {ratingCount >= 3 && (
          <StarRatingDisplay avg_rating={avgRating} rating_count={ratingCount} size="md" />
        )}

        {/* Cook Mode entry */}
        {recipe.steps.length > 0 && (
          <button type="button" onClick={openCookMode} className="r-cta tap-spring" aria-haspopup="dialog">
            <Icon name="flame" size={20} color="#fff" /> Cooking shuru karein
          </button>
        )}

        {/* Portion selector + actions */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <PortionSelector
              baseSize={recipe.base_family_size}
              currentSize={portionSize}
              onChange={setPortionSize}
              subscriptionStatus={subscriptionStatus}
              onUpgradeClick={() => setUpgradeOpen(true)}
            />
            <div className="flex flex-wrap gap-2">
              <TTSButton text={ttsText(recipe, scaledIngredients, portionSize)} />
              <WhatsAppShare
                recipeName={recipe.name_hinglish}
                recipeId={recipe.id}
                isPaid={isPaid}
                onUpgradeClick={isAuthenticated ? () => setUpgradeOpen(true) : () => showLoginPrompt('WhatsApp share')}
              />
            </div>
          </div>
          {shouldShowScalingWarning(recipe.base_family_size, portionSize) && (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-[#FFF7ED] px-3 py-2" style={{ border: '1px solid #FBC08A' }}>
              <span className="text-[13px] leading-none">⚠️</span>
              <p className="text-[13px] leading-snug" style={{ color: 'var(--muted)' }}>
                Namak thoda-thoda milaiye — ek baar mein mat daaliye.
              </p>
            </div>
          )}
        </div>

        <Divider />

        {/* Ingredients — 2-col emoji cards, tap to tick (shared with Cook Mode) */}
        <section>
          <SectionHead over="Samagri" title="Kya kya chahiye" style={{ marginBottom: 6 }} />
          <div className="mb-3 flex min-h-[48px] items-center justify-between gap-3">
            <p className="text-[13px]" style={{ color: 'var(--muted)' }} aria-live="polite">
              {samagriReady > 0
                ? `${samagriReady} / ${scaledIngredients.length} taiyaar`
                : 'Jo saamaan nikaal liya, us par tap karke tick karein'}
            </p>
            {samagriReady > 0 && (
              <button
                type="button"
                onClick={() => {
                  haptic('tap');
                  resetSamagri();
                }}
                className="tap-spring flex-shrink-0 rounded-full px-3 text-[13px] font-semibold"
                style={{ minHeight: 48, color: 'var(--hero-dk)' }}
              >
                Saaf karein
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {scaledIngredients.map((ing, i) => {
              const key = samagriKey(i, ing.name);
              const ticked = samagriChecked.has(key);
              const qty = unitPreference === 'metric' ? ing.qty_metric : ing.qty_desi;
              return (
                <button
                  key={`${ing.name}-${i}`}
                  type="button"
                  role="checkbox"
                  aria-checked={ticked}
                  aria-label={`${ing.name}${ing.prep ? ` (${ing.prep})` : ''}, ${qty}${ticked ? ', taiyaar' : ''}`}
                  onClick={() => {
                    haptic('tap');
                    toggleSamagri(key);
                  }}
                  className="card-entry r-card relative flex flex-col items-center text-center transition-colors duration-200"
                  style={{
                    padding: 14,
                    minHeight: 48,
                    animationDelay: `${i * 40}ms`,
                    background: ticked ? 'var(--green-lt)' : undefined,
                    borderColor: ticked ? '#9CC2AD' : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="absolute flex items-center justify-center rounded-full transition-colors duration-200"
                    style={{
                      top: 8,
                      right: 8,
                      width: 22,
                      height: 22,
                      border: ticked ? 'none' : '1.5px solid #C9B29A',
                      background: ticked ? 'var(--green)' : 'transparent',
                    }}
                  >
                    {ticked && <Icon name="check" size={14} color="#fff" sw={2.6} />}
                  </span>
                  <span className="leading-none" style={{ fontSize: 28 }} aria-hidden="true">
                    {getIngredientEmoji(ing.name)}
                  </span>
                  <span className="mt-1.5 w-full break-words font-bold leading-tight" style={{ fontSize: 14, color: 'var(--text)' }}>
                    {ing.name}
                    {ing.prep ? ` (${ing.prep})` : ''}
                  </span>
                  <span
                    className="mt-0.5 w-full break-words font-semibold"
                    style={{ fontSize: 14, color: ticked ? 'var(--green)' : 'var(--saffron-dk)' }}
                  >
                    {qty}
                  </span>
                </button>
              );
            })}
          </div>
          <AddToKirana recipeName={recipe.name_hinglish} ingredients={cookIngredients} className="mt-3" />
        </section>

        {/* Steps — Vidhi (static, readable list for browsing; cooking happens in Cook Mode) */}
        <section>
          <SectionHead
            over="Vidhi"
            title="Kaise banayein"
            action={recipe.steps.length > 0 ? 'Ek-ek step dekhein' : undefined}
            onAction={openCookMode}
            style={{ marginBottom: 14 }}
          />

          <div className="flex flex-col" style={{ gap: 10 }}>
            {recipe.steps.map((step, idx) => (
              <div
                key={`${step.step}-${idx}`}
                className="flex gap-3 rounded-xl bg-white p-3"
                style={{ borderLeft: '3px solid var(--border)' }}
              >
                <div
                  className="flex flex-shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
                  style={{ height: 28, width: 28, background: 'var(--saffron-dk)' }}
                >
                  {step.step}
                </div>
                <div className="flex-1 pt-0.5">
                  <p style={{ fontSize: 15, lineHeight: 1.6, color: 'var(--text)' }}>{step.instruction}</p>
                  {step.time_minutes > 0 && (
                    <div className="mt-1 flex items-center gap-2">
                      <span className="r-pill" style={{ height: 26, padding: '0 10px', fontSize: 12 }}>
                        <Icon name="clock" size={12} color="var(--hero-dk)" /> {step.time_minutes} min
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Goes well with */}
        {recipe.goes_well_with.length > 0 && (
          <p className="t-caption" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Icon name="thali" size={15} color="var(--muted)" /> Ke saath: {recipe.goes_well_with.join(', ')}
          </p>
        )}

        {/* YouTube source video — only for YouTube-pipeline recipes */}
        {recipe.youtube_video_id && (
          <YouTubeEmbed
            videoId={recipe.youtube_video_id}
            channelName={recipe.youtube_channel_name ?? null}
            title={recipe.name_hinglish}
          />
        )}

        {/* Collapsible Nutrition */}
        {recipe.nutrition && (
          <div>
            <button
              type="button"
              onClick={() => setNutritionOpen(!nutritionOpen)}
              className="flex w-full items-center justify-between rounded-xl px-4 py-3 text-[13px] font-semibold"
              style={{ background: '#FFF0E6', border: '1px solid var(--border)', minHeight: 48, color: 'var(--text)' }}
            >
              <span>🥗 Nutrition Details</span>
              <span
                className="transition-transform duration-200"
                style={{ color: 'var(--muted)', transform: nutritionOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
              >
                ▾
              </span>
            </button>
            <div
              className="overflow-hidden transition-all duration-300"
              style={{ maxHeight: nutritionOpen ? 300 : 0, opacity: nutritionOpen ? 1 : 0 }}
            >
              <div className="pt-2">
                <NutritionDisplay
                  nutrition={recipe.nutrition}
                  currentServings={portionSize}
                  baseServings={recipe.base_family_size}
                />
              </div>
            </div>
          </div>
        )}

        {/* Collapsible Community Photos */}
        <div>
          <button
            type="button"
            onClick={() => setPhotosOpen(!photosOpen)}
            className="flex w-full items-center justify-between rounded-xl px-4 py-3 text-[13px] font-semibold"
            style={{ background: '#FFF0E6', border: '1px solid var(--border)', minHeight: 48, color: 'var(--text)' }}
          >
            <span className="flex items-center gap-2">
              <Icon name="gallery" size={18} />
              Sabki photos
            </span>
            <span
              className="transition-transform duration-200"
              style={{ color: 'var(--muted)', transform: photosOpen ? 'rotate(-90deg)' : 'rotate(-180deg)' }}
            >
              <Icon name="back" size={16} />
            </span>
          </button>
          <div
            className="overflow-hidden transition-all duration-300"
            style={{ maxHeight: photosOpen ? 500 : 0, opacity: photosOpen ? 1 : 0 }}
          >
            <div className="pt-2">
              <CommunityPhotos recipeId={recipe.id} />
            </div>
          </div>
        </div>

        {/* Bana liya button */}
        <div ref={cookedSectionRef} style={{ scrollMarginTop: 80 }} />
        <button
          type="button"
          onClick={handleCooked}
          disabled={cooked || cookedLoading}
          className="tap-spring flex h-14 w-full items-center justify-center rounded-2xl text-[16px] font-bold text-white transition-opacity disabled:opacity-60"
          style={{ background: cooked ? '#16A34A' : 'linear-gradient(160deg, #E8640C, #BF4E06)' }}
        >
          {cookedLoading ? (
            'Save ho raha hai…'
          ) : (
            <span className="flex items-center gap-2">
              <Icon name="check" size={20} />
              {cooked ? 'Bana liya! Shukriya' : 'Bana liya!'}
            </span>
          )}
        </button>

        {/* Rating section — after cooking now OR on revisit if cooked before */}
        {isAuthenticated && (cooked || hasCookedBefore) && (
          <div className="mt-3 rounded-xl bg-white px-4 py-3" style={{ border: '1px solid var(--border)' }}>
            {!ratingSubmitted ? (
              <>
                <p className="mb-2 text-[13px] font-medium" style={{ color: 'var(--saffron-dk)' }}>
                  Kaisa bana? Rating dein
                </p>
                <StarRatingInteractive
                  value={userRating}
                  onChange={handleRating}
                  size="md"
                  disabled={ratingLoading}
                />
              </>
            ) : (
              <>
                <p className="mb-2 text-[13px]" style={{ color: 'var(--green)' }}>
                  Shukriya! Aapki rating save ho gayi 🙏
                </p>
                <div className="flex items-center gap-3">
                  <StarRatingInteractive
                    value={userRating}
                    onChange={handleRating}
                    size="sm"
                    disabled={ratingLoading}
                  />
                  <span className="text-[12px]" style={{ color: 'var(--muted)' }}>Rating badal sakte hain</span>
                </div>
              </>
            )}
          </div>
        )}

        {/* Similar recipes after cooking */}
        {cooked && (
          <PostCookSuggestions recipeId={recipe.id} recipeName={recipe.name_hinglish} />
        )}
      </div>

      {/* Floating chat button */}
      {isAuthenticated ? (
        <FloatingChatButton recipeId={recipe.id} recipeName={recipe.name_hinglish} subscriptionStatus={subscriptionStatus} />
      ) : (
        <button
          type="button"
          onClick={() => showLoginPrompt('Chat')}
          className="fixed bottom-24 right-4 flex h-14 w-14 items-center justify-center rounded-full shadow-lg"
          style={{ background: 'var(--saffron)', color: '#fff' }}
          aria-label="Arti se baat karein"
        >
          <Icon name="chat" size={26} />
        </button>
      )}

      {/* Full-screen Cook Mode (portals to <body>) */}
      <CookingMode
        open={cookOpen}
        recipeId={recipe.id}
        recipeName={recipe.name_hinglish}
        steps={recipe.steps}
        ingredients={cookIngredients}
        servingsLabel={`${portionSize} logo ke liye`}
        onFinish={handleCookFinish}
        onClose={handleCookClose}
        celebrateCta={isAuthenticated ? 'Rating dein' : 'Theek hai'}
      />

      {/* Upgrade modal */}
      <UpgradeModal isOpen={upgradeOpen} onClose={() => setUpgradeOpen(false)} />

      {/* Login prompt modal */}
      <LoginPromptModal
        isOpen={loginPromptOpen}
        onClose={() => setLoginPromptOpen(false)}
        feature={loginPromptFeature}
      />
    </div>
  );
}

function RPill({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <span className="r-pill" style={{ flexShrink: 0 }}>
      <Icon name={icon} size={15} color="var(--hero-dk)" /> {children}
    </span>
  );
}
