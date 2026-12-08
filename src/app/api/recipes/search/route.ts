import { auth } from '@clerk/nextjs/server';
import * as Sentry from '@sentry/nextjs';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { searchRecipes } from '@/lib/rag';
import { buildHinglishQuery, INGREDIENT_EN_TO_HI } from '@/lib/ingredient-map';
import { checkRateLimit, getRateLimitRemaining, refundRateLimit, RATE_LIMITS } from '@/lib/redis';
import { tierOf } from '@/lib/subscription';
import { dietAllowList } from '@/lib/personalization';
import type { Recipe, User } from '@/types/index';

/** Character-trigram similarity (0–1) — same idea as pg_trgm similarity(). */
function trigramSim(a: string, b: string): number {
  const trigrams = (s: string): Set<string> => {
    const p = `  ${s.toLowerCase()}  `;
    const set = new Set<string>();
    for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
    return set;
  };
  const ta = trigrams(a);
  const tb = trigrams(b);
  let intersection = 0;
  for (const t of ta) if (tb.has(t)) intersection++;
  return ta.size + tb.size === 0 ? 0 : (2 * intersection) / (ta.size + tb.size);
}

/**
 * Filler words that would otherwise ILIKE-match half the library
 * ("aloo ki sabzi" → "ki" matches every "…ki…" name). Hinglish + English.
 */
const STOPWORDS = new Set([
  'ki', 'ka', 'ke', 'ko', 'se', 'me', 'mein', 'aur', 'ya', 'hai', 'hain',
  'wala', 'wali', 'wale', 'vala', 'vali', 'vale',
  'with', 'and', 'the', 'for', 'how', 'make', 'recipe', 'recipes',
  'banane', 'banana', 'banaye', 'banayein', 'banaen', 'banaiye', 'banate',
  'kaise', 'kaisa', 'kaisi', 'tarika', 'vidhi', 'easy', 'simple', 'tasty',
]);

/** Meaningful search tokens: lower-case, no stopwords, at least 3 chars. */
function meaningfulTokens(words: string[]): string[] {
  return words.filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

function clampLimit(raw: unknown, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(50, Math.max(1, Math.floor(n)));
}

/** Direct-match candidates fetched before the JS trigram re-rank. */
const DIRECT_CANDIDATES = 40;
/** Default results for a text query. */
const DEFAULT_QUERY_LIMIT = 10;
/** Default results for filter-only browse. */
const DEFAULT_BROWSE_LIMIT = 20;

type SearchUserContext = Pick<
  User,
  | 'diet_type'
  | 'is_vrat_mode'
  | 'restrictions'
  | 'family_size'
  | 'spice_preference'
  | 'preferred_region'
  | 'disliked_ingredients'
> &
  Partial<Pick<User, 'time_preference' | 'cooking_skill' | 'kitchen_setup'>>;

const GUEST_USER_CONTEXT: SearchUserContext = {
  diet_type: 'veg',
  is_vrat_mode: false,
  restrictions: [],
  family_size: 4,
  spice_preference: 'medium',
  preferred_region: null,
  disliked_ingredients: [],
};

// ─── Shared handler logic ─────────────────────────────────────────────────────

interface SearchParams {
  query?: string;
  orderBy?: 'cooked_count' | 'like_count';
  category?: string;
  tag?: string;
  is_vrat_friendly?: boolean;
  vibe?: string;
  limit?: number;
}

async function handleSearch(params: SearchParams, userId: string | null, ip: string) {
  const { query, orderBy, category, tag, is_vrat_friendly, vibe } = params;

  const hasQuery = !!query?.trim();
  const hasFilters = !!(orderBy || category || tag || is_vrat_friendly || vibe);

  if (!hasQuery && !hasFilters) {
    return NextResponse.json({ error: 'Query ya filter chahiye' }, { status: 400 });
  }

  let userContext: SearchUserContext = GUEST_USER_CONTEXT;
  let userUuid: string | null = null;
  let subStatus: 'free' | 'paid' = 'free';
  const isGuest = !userId;

  if (userId) {
    const supabase = createServerClient();
    const { data: user } = await supabase
      .from('users')
      .select(
        'id, diet_type, is_vrat_mode, restrictions, family_size, spice_preference, preferred_region, disliked_ingredients, time_preference, cooking_skill, kitchen_setup, subscription_status, subscription_ends_at',
      )
      .eq('clerk_user_id', userId)
      .maybeSingle();

    if (user) {
      userContext = user as SearchUserContext;
      userUuid = (user as { id: string }).id;
      subStatus = tierOf(user as { subscription_status?: string; subscription_ends_at?: string | null });
    }
  }

  // Signed-in users are ALWAYS diet-filtered (allow-list: a non-veg user also
  // sees veg). Guests have no known diet and are left unfiltered.
  const allowedDiets = isGuest ? null : dietAllowList(userContext.diet_type);

  // ── Quota: charged ONLY when the paid embedding/vector path actually runs.
  // Direct SQL name/tag hits and filter-only browse are free. Guests are
  // capped per IP on the same (embedding) path.
  let quotaResult: 'ok' | 'limit' | null = null;
  const chargeVectorQuota = async (): Promise<'ok' | 'limit'> => {
    if (quotaResult) return quotaResult; // charge at most once per request
    const allowed = userId
      ? await checkRateLimit(userId, 'recipes', subStatus)
      : await checkRateLimit(`ip:${ip}`, 'guest-search', 'free');
    quotaResult = allowed ? 'ok' : 'limit';
    return quotaResult;
  };
  const limitResponse = () =>
    userId
      ? NextResponse.json(
          { error: `Aaj ke ${RATE_LIMITS[subStatus].recipes} recipes ho gaye! Kal aur dekhna 😊` },
          { status: 429 },
        )
      : NextResponse.json(
          { error: 'Aaj ke liye search ho gayi! Login karke aur dhundein 😊' },
          { status: 429 },
        );
  // Give the use back if the paid path itself failed after charging.
  const refundVectorQuota = async () => {
    if (quotaResult !== 'ok') return;
    if (userId) await refundRateLimit(userId, 'recipes');
    else await refundRateLimit(`ip:${ip}`, 'guest-search');
  };
  const remainingField = async (): Promise<{ remaining?: number }> =>
    userId ? { remaining: await getRateLimitRemaining(userId, 'recipes', subStatus) } : {};

  // Filter-only path — SQL, no embedding, no quota
  if (!hasQuery && hasFilters) {
    try {
      const supabase = createServerClient();
      let q = supabase
        .from('recipes')
        .select('*')
        .eq('source', 'curated')
        .eq('reported_count', 0);

      if (allowedDiets) q = q.in('diet_type', allowedDiets);
      if (category) q = q.eq('category', category);
      if (is_vrat_friendly) q = q.eq('is_vrat_friendly', true);
      if (tag) q = q.contains('tags', [tag]);
      if (vibe) q = q.contains('vibes', [vibe]);

      const orderCol = orderBy === 'like_count' ? 'like_count' : 'cooked_count';
      q = q.order(orderCol, { ascending: false });
      q = q.limit(clampLimit(params.limit, DEFAULT_BROWSE_LIMIT));

      const { data, error } = await q;
      if (error) throw error;

      return NextResponse.json({
        recipes: data ?? [],
        isEmptyStateFallback: false,
        triggerCase2: false,
        ...(await remainingField()),
      });
    } catch (err) {
      Sentry.captureException(err);
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[search] filter error:', msg);
      return NextResponse.json({ error: 'Kuch gadbad ho gayi 😅' }, { status: 500 });
    }
  }

  const resultLimit = clampLimit(params.limit, DEFAULT_QUERY_LIMIT);

  // Text query path — direct name/tag match FIRST, vector search after.
  // Recipe embeddings don't strongly match bare dish names ("paratha"),
  // so a plain SQL ilike on name_hinglish must win over vector similarity.
  try {
    const supabase = createServerClient();
    const raw = query!.trim();
    // Sanitize for PostgREST filter syntax: commas/parens separate .or() terms,
    // `{ } \ "` break the ov.{...} array literal used by .overlaps(), and
    // `% _ *` are ILIKE wildcards.
    const rawClean = raw.replace(/[%_*,()."':{}\\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    const allWords = rawClean.toLowerCase().split(/\s+/).filter(Boolean);
    const words = meaningfulTokens(allWords);
    // English→Hinglish so "rice" also direct-matches "Chawal" names/tags
    const hinglishWords = meaningfulTokens(
      allWords.map((w) => INGREDIENT_EN_TO_HI[w]).filter((w): w is string => !!w),
    );
    // The meaningful phrase ("aloo ki sabzi kaise banaye" → "aloo sabzi") —
    // used for the full-phrase ILIKE and for re-ranking.
    const phrase = words.join(' ');
    // Include individual words so typo queries ("Malasa Dosa") still ILIKE-match
    // on the correctly-spelled word tokens ("dosa" → hits Dosa recipes).
    const fullPhrase = rawClean.length >= 3 ? [rawClean] : [];
    const nameTerms = [...new Set([...fullPhrase, ...words, ...hinglishWords])].filter(Boolean);
    const tagTerms = [
      ...new Set([...fullPhrase.map((t) => t.toLowerCase()), ...words, ...hinglishWords]),
    ];

    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- Supabase builder generics are impractical to spell out here
    const applyUserFilters = <T extends { eq: Function; in: Function }>(q: T): T => {
      let out = q;
      if (allowedDiets) out = out.in('diet_type', allowedDiets);
      if (userContext.is_vrat_mode) out = out.eq('is_vrat_friendly', true);
      return out;
    };

    let nameMatches: Recipe[] = [];
    let tagMatches: Recipe[] = [];
    if (nameTerms.length > 0) {
      const nameOrExpr = nameTerms.map((t) => `name_hinglish.ilike.%${t}%`).join(',');
      const [
        { data: nameRows, error: nameError },
        { data: tagRows, error: tagError },
      ] = await Promise.all([
        applyUserFilters(
          supabase
            .from('recipes')
            .select('*')
            .or(nameOrExpr)
            .eq('source', 'curated')
            .eq('reported_count', 0),
        )
          .order('cooked_count', { ascending: false })
          .limit(DIRECT_CANDIDATES),
        applyUserFilters(
          supabase
            .from('recipes')
            .select('*')
            .overlaps('tags', tagTerms)
            .eq('source', 'curated')
            .eq('reported_count', 0),
        )
          .order('cooked_count', { ascending: false })
          .limit(DIRECT_CANDIDATES),
      ]);
      if (nameError) {
        Sentry.captureException(nameError);
        console.error('[search] direct name lookup failed:', nameError.message);
      }
      if (tagError) {
        Sentry.captureException(tagError);
        console.error('[search] direct tag lookup failed:', tagError.message);
      }
      // Both free lookups failed — don't silently fall through to the paid
      // vector path (it would charge quota). The outer catch returns a 500;
      // no quota has been charged yet, so its refund is a no-op.
      if (nameError && tagError) {
        throw new Error(`direct lookup failed: ${nameError.message} | ${tagError.message}`);
      }
      nameMatches = (nameRows ?? []) as Recipe[];
      tagMatches = (tagRows ?? []) as Recipe[];
    }

    if (nameMatches.length > 0 || tagMatches.length > 0) {
      // Priority: exact name > trigram similarity (shorter/closer names rank above
      // recipes that merely share one word like "masala") > cooked_count tiebreak.
      const lower = raw.toLowerCase();
      const target = phrase || lower;
      const simOf = (r: Recipe) =>
        Math.max(trigramSim(r.name_hinglish, raw), trigramSim(r.name_hinglish, target));
      const byCloseness = (a: Recipe, b: Recipe) => {
        const aName = a.name_hinglish.toLowerCase();
        const bName = b.name_hinglish.toLowerCase();
        const aExact = aName === lower || aName === target ? 1 : 0;
        const bExact = bName === lower || bName === target ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        const aSim = simOf(a);
        const bSim = simOf(b);
        if (Math.abs(bSim - aSim) > 0.05) return bSim - aSim;
        return (b.cooked_count ?? 0) - (a.cooked_count ?? 0);
      };
      nameMatches.sort(byCloseness);
      tagMatches.sort(byCloseness);

      const seen = new Set<string>();
      const combined: Recipe[] = [];
      for (const r of [...nameMatches, ...tagMatches]) {
        if (!seen.has(r.id)) {
          seen.add(r.id);
          combined.push(r);
        }
      }

      // Fill with vector results only when direct matches are sparse — and
      // only if there's quota left (the direct hits are returned regardless).
      if (combined.length < 6 && (await chargeVectorQuota()) === 'ok') {
        try {
          const vectorResult = await runVectorSearch(raw, userContext, userUuid, isGuest);
          if (!vectorResult.isEmptyStateFallback) {
            for (const r of vectorResult.recipes) {
              if (!seen.has(r.id)) {
                seen.add(r.id);
                combined.push(r);
              }
            }
          }
        } catch (err) {
          await refundVectorQuota();
          console.error('[search] vector fill failed (direct matches still returned):', err);
        }
      }

      return NextResponse.json({
        recipes: combined.slice(0, resultLimit),
        isEmptyStateFallback: false,
        triggerCase2: false,
        ...(await remainingField()),
      });
    }

    // No direct match — full RAG vector search (this is the paid path)
    if ((await chargeVectorQuota()) === 'limit') return limitResponse();
    const result = await runVectorSearch(raw, userContext, userUuid, isGuest);
    return NextResponse.json({ ...result, ...(await remainingField()) });
  } catch (err) {
    Sentry.captureException(err);
    await refundVectorQuota();
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[search] RAG error:', msg);
    return NextResponse.json({ error: 'Kuch gadbad ho gayi 😅' }, { status: 500 });
  }
}

// Embedding-based search. Translates English ingredient words to bilingual
// Hinglish terms ("potato aloo") before embedding — dish names pass through
// buildHinglishQuery unchanged, so this is safe for both query styles.
async function runVectorSearch(
  rawQuery: string,
  userContext: SearchUserContext,
  userUuid: string | null,
  guest: boolean,
) {
  const words = rawQuery.split(/[,\s]+/).filter(Boolean);
  const translated = buildHinglishQuery(words);
  return searchRecipes(translated, userContext, { userUuid, guest });
}

// ─── GET — primary handler ───────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { userId } = await auth();
  const sp = request.nextUrl.searchParams;

  const params: SearchParams = {
    query: sp.get('q') ?? undefined,
    orderBy: (sp.get('orderBy') as SearchParams['orderBy']) ?? undefined,
    category: sp.get('category') ?? undefined,
    tag: sp.get('tag') ?? undefined,
    is_vrat_friendly: sp.get('vrat') === 'true' ? true : undefined,
    vibe: sp.get('vibe') ?? undefined,
    limit: sp.get('limit') ? parseInt(sp.get('limit')!, 10) : undefined,
  };

  return handleSearch(params, userId, clientIp(request.headers));
}

// ─── POST — kept for backward compat (fridge scan, collection browse) ────────

type SearchBody = SearchParams;

export async function POST(request: Request) {
  const { userId } = await auth();
  let body: SearchBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Query ya filter chahiye' }, { status: 400 });
  }
  return handleSearch(body, userId, clientIp(request.headers));
}

function clientIp(headers: Headers): string {
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}
