'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useIsSignedIn } from '@/lib/use-signed-in';
import { toast } from '@/lib/toast';
import CollectionCard from '@/components/CollectionCard/CollectionCard';
import BackButton from '@/components/BackButton/BackButton';
import RecipeGridSkeleton from '@/components/Skeletons/RecipeGridSkeleton';
import PullToRefresh from '@/components/PullToRefresh/PullToRefresh';
import { RECIPE_COLLECTIONS } from '@/lib/collections';
import { SEARCH_RECENTS_KEY, SEARCH_RESULTS_CACHE_KEY } from '@/lib/search-cache-keys';
import { Recipe } from '@/types/index';
import Icon from '@/components/editorial/Icon';
import { SectionHead } from '@/components/editorial/SectionHead';
import { GridCard } from '@/components/editorial/RecipeCards';

/** Lightweight Dice/bigram similarity for YouTube query normalization. */
function bigramSim(a: string, b: string): number {
  const bigrams = (s: string) => {
    const lc = s.toLowerCase().replace(/[^a-z0-9ऀ-ॿ ]/g, '');
    const set = new Set<string>();
    for (let i = 0; i < lc.length - 1; i++) set.add(lc.slice(i, i + 2));
    return set;
  };
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (ba.size + bb.size === 0) return 0;
  let n = 0;
  for (const g of ba) if (bb.has(g)) n++;
  return (2 * n) / (ba.size + bb.size);
}

/**
 * Given a raw (possibly typo'd) query and a list of recipe names, return the
 * canonical name if similarity exceeds threshold, else the raw query.
 */
function normalizeYouTubeQuery(raw: string, recipeNames: string[]): string {
  if (!raw.trim() || recipeNames.length === 0) return raw;
  let best = raw;
  let bestSim = 0.45;
  for (const name of recipeNames) {
    const s = bigramSim(raw, name);
    if (s > bestSim) {
      bestSim = s;
      best = name;
    }
  }
  return best;
}

const CATEGORY_CHIPS = [
  { label: 'Sabzi', query: 'sabzi' },
  { label: 'Dal', query: 'dal' },
  { label: 'Chawal', query: 'chawal' },
  { label: 'Nashta', query: 'nashta' },
  { label: 'Roti', query: 'roti' },
  { label: 'Meetha', query: 'meetha' },
  { label: 'Vrat', query: 'vrat' },
];

type Collection = (typeof RECIPE_COLLECTIONS)[number];

type ActiveSource =
  | { type: 'none' }
  | { type: 'search'; term: string }
  | { type: 'chip'; label: string; query: string }
  | { type: 'collection'; id: string; label: string; emoji: string };

const RECENTS_KEY = SEARCH_RECENTS_KEY;
const RECENTS_MAX = 6;
const CACHE_KEY = SEARCH_RESULTS_CACHE_KEY;

class FetchError extends Error {
  constructor(public status: number) {
    super(`fetch failed: ${status}`);
  }
}

/** Fast SQL-only browse — no embedding / vector search. */
async function fetchBrowse(filter: Record<string, unknown>, signal: AbortSignal): Promise<Recipe[]> {
  const params = new URLSearchParams();
  if (filter.category) params.set('category', String(filter.category));
  if (filter.tag) params.set('tag', String(filter.tag));
  if (filter.is_vrat_friendly) params.set('vrat', 'true');
  if (filter.vibe) params.set('vibe', String(filter.vibe));
  if (filter.limit) params.set('limit', String(filter.limit));

  const res = await fetch(`/api/recipes/browse?${params.toString()}`, { signal });
  if (!res.ok) throw new FetchError(res.status);
  const data = await res.json();
  return data.recipes ?? [];
}

/** RAG search — uses embedding + vector similarity. Only for text queries. */
async function fetchSearch(query: string, signal: AbortSignal): Promise<Recipe[]> {
  const params = new URLSearchParams();
  params.set('q', query);
  const res = await fetch(`/api/recipes/search?${params.toString()}`, { signal });
  if (!res.ok) throw new FetchError(res.status);
  const data = await res.json();
  const miss = !!(data.isEmptyStateFallback || data.triggerCase2);
  return miss ? [] : data.recipes ?? [];
}

function filterFor(source: ActiveSource): Record<string, unknown> {
  if (source.type === 'chip') {
    return source.query === 'vrat' ? { limit: 24, is_vrat_friendly: true } : { limit: 24, category: source.query };
  }
  if (source.type === 'collection') {
    const col = RECIPE_COLLECTIONS.find((c) => c.id === source.id);
    return col ? { ...col.filter } : { limit: 24 };
  }
  return { limit: 24 };
}

function collectionSource(col: Collection): ActiveSource {
  return { type: 'collection', id: col.id, label: col.label, emoji: col.emoji };
}

/** ?q= text search · ?c= category chip · ?col= collection. */
function sourceToQueryString(source: ActiveSource): string {
  const params = new URLSearchParams();
  if (source.type === 'search') params.set('q', source.term);
  else if (source.type === 'chip') params.set('c', source.query);
  else if (source.type === 'collection') params.set('col', source.id);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function sourceFromLocation(): ActiveSource {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('q')?.trim();
  if (q) return { type: 'search', term: q.slice(0, 120) };
  const c = params.get('c');
  const chip = CATEGORY_CHIPS.find((ch) => ch.query === c);
  if (chip) return { type: 'chip', label: chip.label, query: chip.query };
  const col = RECIPE_COLLECTIONS.find((co) => co.id === params.get('col'));
  if (col) return collectionSource(col);
  return { type: 'none' };
}

function readRecents(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string').slice(0, RECENTS_MAX) : [];
  } catch {
    return [];
  }
}

function writeRecents(list: string[]): void {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    // ignore — recents are a nicety
  }
}

interface SearchCache {
  url: string;
  source: ActiveSource;
  results: Recipe[];
}

function readCache(): SearchCache | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as SearchCache) : null;
  } catch {
    return null;
  }
}

function writeCache(value: SearchCache): void {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(value));
  } catch {
    // quota — skip caching
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof FetchError && err.status === 429) {
    return 'Aaj ki khoj ki limit poori ho gayi. Thodi der baad dobara try karein 🙏';
  }
  return 'Recipes abhi load nahi ho payi. Internet check karke dobara try karein.';
}

/** Editorial generate CTA — "Arti se banwao" (signed-in) or login nudge. */
function GenerateButton({
  isSignedIn,
  generating,
  onGenerate,
  onLogin,
}: {
  isSignedIn: boolean;
  generating: boolean;
  onGenerate: () => void;
  onLogin: () => void;
}) {
  if (!isSignedIn) {
    return (
      <button type="button" onClick={onLogin} className="r-cta ghost tap-spring">
        Login karke try karein <Icon name="chevR" size={18} color="var(--hero-dk)" />
      </button>
    );
  }
  if (generating) {
    return (
      <div className="r-card" style={{ width: '100%', padding: '22px', textAlign: 'center' }}>
        <span className="pot-stir" style={{ display: 'inline-flex' }}>
          <Icon name="pot" size={40} color="var(--hero)" sw={1.5} />
        </span>
        <p className="t-display" style={{ fontSize: 18, margin: '10px 0 4px', color: 'var(--text)' }}>Arti soch rahi hai…</p>
        <p className="t-caption" style={{ margin: '0 0 12px' }}>Samagri aur vidhi likhi ja rahi hai</p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 6 }}>
          {[0, 1, 2].map((i) => (
            <span key={i} className="dot-b" style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--hero)', animationDelay: `${i * 0.18}s` }} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <button type="button" onClick={onGenerate} className="r-cta tap-spring">
      <Icon name="sparkle" size={20} color="#fff" /> Haan Arti, bana dijiye!
    </button>
  );
}


export default function SearchPage() {
  const router = useRouter();
  const isSignedIn = useIsSignedIn();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [activeSource, setActiveSource] = useState<ActiveSource>({ type: 'none' });
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [focused, setFocused] = useState(false);
  const [recents, setRecents] = useState<string[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);
  /** Term of the last text search we ran — stops the debounce re-running it. */
  const lastSearchedRef = useRef('');
  const inputRef = useRef<HTMLInputElement>(null);

  // Saved recipes — so cards can show a ❤️ for ones the user has saved.
  useEffect(() => {
    if (!isSignedIn) return;
    let cancelled = false;
    fetch('/api/recipes/saved')
      .then((r) => (r.ok ? r.json() : { recipes: [] }))
      .then((d: { recipes?: Recipe[] }) => {
        if (!cancelled) setSavedIds(new Set((d.recipes ?? []).map((r) => r.id)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  /**
   * Load results for a source. Every call aborts the previous request and
   * only the newest response is allowed to land (no out-of-order flashes).
   */
  const load = useCallback(async (source: ActiveSource) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;

    setActiveSource(source);
    setLoading(true);
    setError(null);

    const qs = sourceToQueryString(source);
    if (window.location.search !== qs) {
      window.history.replaceState(null, '', `${window.location.pathname}${qs}`);
    }

    try {
      const recipes =
        source.type === 'search'
          ? await fetchSearch(source.term, controller.signal)
          : await fetchBrowse(filterFor(source), controller.signal);
      if (reqId !== reqIdRef.current) return;
      setResults(recipes);
      writeCache({ url: qs, source, results: recipes });
    } catch (err) {
      if (controller.signal.aborted || reqId !== reqIdRef.current) return;
      setResults([]);
      setError(errorMessage(err));
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, []);

  const runSearch = useCallback(
    (term: string) => {
      const t = term.trim();
      if (!t) return;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      lastSearchedRef.current = t;
      void load({ type: 'search', term: t });
    },
    [load],
  );

  // Mount: restore ?q / ?c / ?col (and the cached results when coming back).
  useEffect(() => {
    setRecents(readRecents());
    const source = sourceFromLocation();
    if (source.type === 'search') {
      lastSearchedRef.current = source.term;
      setQuery(source.term);
    }
    const cache = readCache();
    if (cache && cache.url === sourceToQueryString(source) && Array.isArray(cache.results)) {
      setActiveSource(source);
      setResults(cache.results);
      setLoading(false);
      return;
    }
    void load(source);
  }, [load]);

  // Abort anything in flight when leaving the page.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Debounced typing search.
  useEffect(() => {
    const term = query.trim();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!term) {
      if (activeSource.type === 'search') {
        lastSearchedRef.current = '';
        void load({ type: 'none' });
      }
      return;
    }
    if (term === lastSearchedRef.current) return;
    debounceRef.current = setTimeout(() => runSearch(term), 600);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, activeSource.type, load, runSearch]);

  function rememberSearch(term: string) {
    const t = term.trim();
    if (!t) return;
    const next = [t, ...readRecents().filter((r) => r.toLowerCase() !== t.toLowerCase())].slice(0, RECENTS_MAX);
    writeRecents(next);
    setRecents(next);
  }

  function clearRecents() {
    writeRecents([]);
    setRecents([]);
  }

  function pickRecent(term: string) {
    setQuery(term);
    runSearch(term);
    rememberSearch(term);
    inputRef.current?.blur();
  }

  const handleChipClick = (chip: { label: string; query: string }) => {
    setQuery('');
    lastSearchedRef.current = '';
    const alreadyOn = activeSource.type === 'chip' && activeSource.query === chip.query;
    void load(alreadyOn ? { type: 'none' } : { type: 'chip', label: chip.label, query: chip.query });
  };

  const handleCollectionClick = (collection: Collection) => {
    setQuery('');
    lastSearchedRef.current = '';
    const alreadyOn = activeSource.type === 'collection' && activeSource.id === collection.id;
    void load(alreadyOn ? { type: 'none' } : collectionSource(collection));
  };

  const handleGenerateRecipe = async (searchQuery: string) => {
    if (generating) return;
    setGenerating(true);
    rememberSearch(searchQuery);
    const knownNames = results.map((r) => r.name_hinglish);
    const normalizedQuery = normalizeYouTubeQuery(searchQuery, knownNames);
    try {
      const res = await fetch('/api/recipes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: normalizedQuery, ingredients: [normalizedQuery] }),
      });
      if (!res.ok) throw new Error(`generate failed: ${res.status}`);
      const data = await res.json();
      if (!data.pendingId) throw new Error('no pendingId');
      router.push(`/recipe/pending/${data.pendingId}`);
    } catch {
      toast.error('Abhi nahi bana saki, baad mein try karein');
      setGenerating(false);
    }
  };

  const handleRefresh = useCallback(async () => {
    setQuery('');
    lastSearchedRef.current = '';
    await load({ type: 'none' });
  }, [load]);

  function openRecipe(id: string) {
    if (activeSource.type === 'search') rememberSearch(activeSource.term);
    router.push(`/recipe/${id}`);
  }

  const activeCollectionId = activeSource.type === 'collection' ? activeSource.id : null;
  const showRecents = focused && !query.trim() && recents.length > 0;

  const gridKey: string = (() => {
    if (activeSource.type === 'search') return `search:${activeSource.term}`;
    if (activeSource.type === 'chip') return `chip:${activeSource.query}`;
    if (activeSource.type === 'collection') return `col:${activeSource.id}`;
    return 'browse';
  })();

  // Editorial heading: overline + Playfair title.
  const heading: { over: string; title: string } = (() => {
    if (activeSource.type === 'search') {
      return { over: `"${activeSource.term}" ke liye`, title: `${results.length} recipe mili` };
    }
    if (activeSource.type === 'chip') return { over: 'Aapne chuna', title: `${activeSource.label} recipes` };
    if (activeSource.type === 'collection') return { over: 'Khaas sangrah', title: activeSource.label };
    return { over: 'Sab pasand karte hain', title: 'Sabse pasandeeda recipes' };
  })();

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div style={{ background: 'var(--cream)', minHeight: '100%' }}>
        {/* Sticky editorial header */}
        <header className="sticky top-0 z-10" style={{ background: 'var(--cream)', padding: '12px 18px 12px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <BackButton fallback="/home" className="bg-[var(--hero-lt)] text-[var(--hero-dk)]" />
            <div>
              <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Recipe Dhoondhiye</div>
              <div className="t-ital" style={{ fontSize: 16, color: 'var(--text)' }}>Kuch bhi likhiye — aloo, dal, biryani…</div>
            </div>
          </div>

          {/* Search input */}
          <div role="search" style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 50, padding: '0 0 0 16px', borderRadius: 16, background: 'var(--hero-lt)', border: '1px solid var(--border)' }}>
            <Icon name="search" size={19} color="var(--hero-dk)" />
            <input
              ref={inputRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              aria-label="Recipe dhundhein"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  runSearch(query);
                  rememberSearch(query);
                  inputRef.current?.blur();
                }
              }}
              placeholder="Aloo gobhi, moong dal…"
              style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: 14.5, color: 'var(--text)', minHeight: 48 }}
            />
            {query.length > 0 && (
              <button
                type="button"
                aria-label="Likha hua saaf karein"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                style={{ display: 'flex', width: 48, height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="close" size={16} color="var(--muted)" />
              </button>
            )}
          </div>

          {/* Recent searches — when the box is focused and empty */}
          {showRecents && (
            <div onMouseDown={(e) => e.preventDefault()} style={{ paddingTop: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="t-overline" style={{ color: 'var(--muted)' }}>Haal hi mein dhundha</span>
                <button type="button" onClick={clearRecents} className="text-[13px] font-semibold" style={{ minHeight: 48, padding: '0 4px', color: 'var(--hero-dk)' }}>
                  Saaf karein
                </button>
              </div>
              <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>
                {recents.map((term) => (
                  <button key={term} type="button" onClick={() => pickRecent(term)} className="r-chip tap-spring">
                    <Icon name="clock" size={14} color="var(--muted)" />
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Category chips */}
          {!showRecents && (
            <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingTop: 10 }}>
              {CATEGORY_CHIPS.map((chip) => {
                const isActive = activeSource.type === 'chip' && activeSource.query === chip.query;
                return (
                  <button key={chip.query} type="button" aria-pressed={isActive} onClick={() => handleChipClick(chip)} className={`r-chip tap-spring ${isActive ? 'on' : ''}`}>
                    {chip.query === 'vrat' && <Icon name="om" size={15} />}
                    {chip.label}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {/* Body */}
        <div style={{ padding: '14px 18px 0' }}>
          {/* Collections — only when not searching */}
          {activeSource.type !== 'search' && (
            <section style={{ marginBottom: 18 }}>
              <SectionHead over="Khaane ki library" title="Khaas sangrah" />
              <div className="no-scrollbar" style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '14px 0 4px' }}>
                {RECIPE_COLLECTIONS.map((col) => (
                  <CollectionCard key={col.id} collection={col} active={activeCollectionId === col.id} onClick={() => handleCollectionClick(col)} />
                ))}
              </div>
            </section>
          )}

          {/* Results heading */}
          {!loading && !error && (results.length > 0 || activeSource.type === 'search') && (
            <SectionHead over={heading.over} title={heading.title} />
          )}

          {/* Loading skeleton */}
          {loading && <div style={{ paddingTop: 14 }} aria-busy="true"><RecipeGridSkeleton className="pb-24" /></div>}

          {/* Error state */}
          {!loading && error && (
            <div role="alert" className="r-card card-entry" style={{ marginTop: 14, marginBottom: 96, padding: '26px 22px', textAlign: 'center' }}>
              <span style={{ fontSize: 34 }} aria-hidden>😕</span>
              <p className="t-display" style={{ fontSize: 18, margin: '8px 0 6px', color: 'var(--text)' }}>Kuch gadbad ho gayi</p>
              <p style={{ margin: '0 0 16px', color: 'var(--muted)', fontSize: 14 }}>{error}</p>
              <button type="button" onClick={() => void load(activeSource)} className="r-cta tap-spring">
                <Icon name="refresh" size={19} color="#fff" /> Dobara try karein
              </button>
            </div>
          )}

          {/* Recipe grid */}
          {!loading && !error && results.length > 0 && (
            <div key={gridKey} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 14, paddingBottom: 24 }}>
              {results.map((recipe, i) => (
                <GridCard key={recipe.id} recipe={recipe} idx={i % 6} saved={savedIds.has(recipe.id)} onOpen={openRecipe} />
              ))}
            </div>
          )}

          {/* Empty state — search miss offers AI generation */}
          {!loading && !error && results.length === 0 && activeSource.type === 'search' && (
            <div className="r-card card-entry" style={{ marginTop: 14, padding: '26px 22px', textAlign: 'center', marginBottom: 96 }}>
              {!generating && (
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}>
                  <span style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--hero-lt)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="pot" size={30} color="var(--hero-dk)" sw={1.6} />
                  </span>
                </div>
              )}
              {!generating && (
                <>
                  <h3 className="t-display" style={{ fontSize: 21, margin: '0 0 6px', color: 'var(--text)' }}>
                    &quot;{activeSource.term}&quot; abhi library mein nahi hai
                  </h3>
                  <p style={{ margin: '0 0 16px', color: 'var(--muted)', fontSize: 14 }}>
                    Koi baat nahi! Arti aapke liye yeh recipe abhi bana degi — bilkul aapke swaad ke hisaab se. 🎬
                  </p>
                </>
              )}
              <GenerateButton isSignedIn={!!isSignedIn} generating={generating} onGenerate={() => handleGenerateRecipe(activeSource.term)} onLogin={() => router.push('/sign-in')} />
            </div>
          )}

          {/* Below weak search results — also offer generate */}
          {!loading && !error && results.length > 0 && activeSource.type === 'search' && (
            <div className="r-card" style={{ marginBottom: 96, marginTop: 4, padding: '20px 22px', textAlign: 'center' }}>
              <p style={{ margin: '0 0 4px', fontWeight: 600, fontSize: 14, color: 'var(--text)' }}>Jo dhundh rahe the woh nahi mila? 🤔</p>
              <p style={{ margin: '0 0 14px', color: 'var(--muted)', fontSize: 13.5 }}>
                Arti &quot;{activeSource.term}&quot; ki recipe YouTube se dhundh ke bana sakti hai
              </p>
              <GenerateButton isSignedIn={!!isSignedIn} generating={generating} onGenerate={() => handleGenerateRecipe(activeSource.term)} onLogin={() => router.push('/sign-in')} />
            </div>
          )}

          {/* Empty state — chip/collection with no recipes */}
          {!loading && !error && results.length === 0 && (activeSource.type === 'chip' || activeSource.type === 'collection') && (
            <div className="card-entry" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 12, padding: '48px 16px' }}>
              <span style={{ fontSize: 38 }}>🍲</span>
              <p className="t-display" style={{ fontSize: 18, margin: 0, color: 'var(--text)' }}>Arre, yeh recipe abhi nahi mili!</p>
              <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13.5 }}>Kuch aur likh ke dekhiye, ya fridge ki photo se recipe banwaiye 🥕</p>
              <button type="button" onClick={() => router.push('/fridge')} className="r-cta tap-spring" style={{ marginTop: 6, maxWidth: 280 }}>
                <Icon name="camera" size={20} color="#fff" /> Fridge ki photo lein
              </button>
            </div>
          )}
        </div>
      </div>
    </PullToRefresh>
  );
}
