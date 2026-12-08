/*
=== HISTORICAL — original match_recipes (session ≤29). STALE: per CLAUDE.md
session-30 the LIVE function was since changed to a hierarchical diet filter
(veg→veg, eggetarian→veg+egg, non-veg→all, vegan/jain→veg) and sets
ivfflat.probes=10. Do NOT re-run this. The list-based successor is
scripts/migrations/20261207_match_recipes_diet_list.sql (match_recipes_v2). ===

CREATE OR REPLACE FUNCTION match_recipes(
  query_embedding vector(1536),
  diet            text,
  vrat_mode       boolean,
  restrictions    text[],
  disliked        text[],
  match_count     int DEFAULT 10
)
RETURNS TABLE (
  id                 uuid,
  name_hinglish      text,
  name_hindi         text,
  description        text,
  category           text,
  meal_type          text[],
  diet_type          text,
  is_vrat_friendly   boolean,
  excluded_items     text[],
  ingredients        jsonb,
  steps              jsonb,
  cook_time_minutes  int,
  prep_time_minutes  int,
  soak_required      boolean,
  base_family_size   int,
  spice_level        text,
  cooking_style      text,
  region_origin      text,
  heaviness          text,
  goes_well_with     text[],
  vibes              text[],
  tags               text[],
  thumbnail_url      text,
  thumbnail_source   text,
  cooked_count       int,
  like_count         int,
  saved_count        int,
  reported_count     int,
  reuse_count        int,
  embedding_text     text,
  source             text,
  created_at         timestamptz,
  updated_at         timestamptz,
  similarity         float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    r.id,
    r.name_hinglish,
    r.name_hindi,
    r.description,
    r.category,
    r.meal_type,
    r.diet_type,
    r.is_vrat_friendly,
    r.excluded_items,
    r.ingredients,
    r.steps,
    r.cook_time_minutes,
    r.prep_time_minutes,
    r.soak_required,
    r.base_family_size,
    r.spice_level,
    r.cooking_style,
    r.region_origin,
    r.heaviness,
    r.goes_well_with,
    r.vibes,
    r.tags,
    r.thumbnail_url,
    r.thumbnail_source,
    r.cooked_count,
    r.like_count,
    r.saved_count,
    r.reported_count,
    r.reuse_count,
    r.embedding_text,
    r.source,
    r.created_at,
    r.updated_at,
    1 - (r.embedding <=> query_embedding) AS similarity
  FROM recipes r
  WHERE
    r.diet_type = diet
    AND (vrat_mode = false OR r.is_vrat_friendly = true)
    AND (
      array_length(restrictions, 1) IS NULL
      OR NOT r.excluded_items && restrictions
    )
    AND (
      array_length(disliked, 1) IS NULL
      OR NOT (
        SELECT bool_or(ing->>'name' ILIKE ANY(disliked))
        FROM jsonb_array_elements(r.ingredients) AS ing
      )
    )
    AND r.reported_count = 0
  ORDER BY r.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;
*/

import { createServerClient } from '@/lib/supabase';
import { getEmbedding } from '@/lib/openai';
import { dietAllowList, regionOriginsFor, type RecipeDietValue } from '@/lib/personalization';
import type { Recipe, User, Ingredient, RecipeStep, VibeBadgeKey,
              DietType, RecipeCategory, MealType, ThumbnailSource,
              SpiceLevel, CookingStyle, RegionOrigin, Heaviness, RecipeSource } from '@/types/index';

export interface RecipeSearchResult {
  recipes: Recipe[];
  isEmptyStateFallback: boolean;
  triggerCase2: boolean;
}

// Local type for RPC row — includes similarity, excludes the vector blob
type RpcRecipeRow = {
  id: string;
  name_hinglish: string;
  name_hindi: string | null;
  description: string | null;
  category: RecipeCategory;
  meal_type: MealType[];
  diet_type: DietType;
  is_vrat_friendly: boolean;
  excluded_items: string[];
  ingredients: Ingredient[];
  steps: RecipeStep[];
  cook_time_minutes: number;
  prep_time_minutes: number;
  soak_required: boolean;
  base_family_size: number;
  spice_level: SpiceLevel;
  cooking_style: CookingStyle;
  region_origin: RegionOrigin;
  heaviness: Heaviness;
  goes_well_with: string[];
  vibes: VibeBadgeKey[];
  tags: string[];
  thumbnail_url: string | null;
  thumbnail_source: ThumbnailSource;
  cooked_count: number;
  like_count: number;
  saved_count: number;
  reported_count: number;
  reuse_count: number;
  avg_rating: number;
  rating_count: number;
  embedding_text: string | null;
  source: RecipeSource;
  created_at: string;
  updated_at: string;
  similarity: number;
};

function rowToRecipe(row: RpcRecipeRow): Recipe {
  return {
    ...row,
    avg_rating: row.avg_rating ?? 0,
    rating_count: row.rating_count ?? 0,
    embedding: null, // vector not fetched from RPC — not needed on client
  };
}

type UserContext = Pick<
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

const ALL_DIETS: RecipeDietValue[] = ['veg', 'eggetarian', 'non-veg'];

type SupabaseServer = ReturnType<typeof createServerClient>;

interface MatchArgs {
  vector: number[];
  diets: RecipeDietValue[];
  vratMode: boolean;
  restrictions: string[];
  disliked: string[];
  matchCount: number;
}

/** Most permissive diet inside an allow-list ('non-veg' > 'eggetarian' > 'veg'). */
function widestDiet(diets: RecipeDietValue[]): RecipeDietValue {
  if (diets.includes('non-veg')) return 'non-veg';
  if (diets.includes('eggetarian')) return 'eggetarian';
  return 'veg';
}

// Set once match_recipes_v2 is found to be missing in this server instance,
// so we don't pay a failed round-trip on every search until it's migrated.
let v2Unavailable = false;

/**
 * Vector match over a LIST of allowed diets.
 * Prefers `match_recipes_v2(diets text[])` (scripts/migrations/
 * 20261207_match_recipes_diet_list.sql — NOT applied yet). Until then it
 * falls back to the live single-diet `match_recipes`, called with the widest
 * diet in the allow-list. Per CLAUDE.md session-30 the live function is
 * already hierarchical (veg→veg, eggetarian→veg+egg, non-veg→all); the
 * result is post-filtered to the allow-list either way, so it stays correct
 * even if the live function were strict equality (just narrower).
 */
async function matchRecipesForDiets(
  supabase: SupabaseServer,
  a: MatchArgs,
): Promise<RpcRecipeRow[]> {
  const allowed = new Set<string>(a.diets);

  if (!v2Unavailable) {
    const v2 = await supabase.rpc('match_recipes_v2', {
      query_embedding: a.vector,
      diets: a.diets,
      vrat_mode: a.vratMode,
      restrictions: a.restrictions,
      disliked: a.disliked,
      match_count: a.matchCount,
    });
    if (!v2.error) {
      return ((v2.data ?? []) as RpcRecipeRow[]).filter((r) => allowed.has(r.diet_type));
    }
    // PGRST202 = function not found in PostgREST's schema cache; 42883 = undefined function.
    if (v2.error.code === 'PGRST202' || v2.error.code === '42883') v2Unavailable = true;
    else console.error('[rag] match_recipes_v2 failed, falling back:', v2.error.message);
  }

  const { data, error } = await supabase.rpc('match_recipes', {
    query_embedding: a.vector,
    diet: widestDiet(a.diets),
    vrat_mode: a.vratMode,
    restrictions: a.restrictions,
    disliked: a.disliked,
    match_count: a.matchCount,
  });
  if (error) throw new Error(`match_recipes RPC failed: ${error.message}`);
  return ((data ?? []) as RpcRecipeRow[]).filter((r) => allowed.has(r.diet_type));
}

export interface SearchRecipesOptions {
  /** users.id UUID — used for the 7-day repeat penalty. null for guests. */
  userUuid: string | null;
  /** Guests are not diet-filtered (no known diet); signed-in users always are. */
  guest?: boolean;
}

/**
 * Full RAG pipeline for recipe search.
 * STEP 1 — guard   STEP 2 — embed   STEP 3 — RPC (SQL pre-filter + vector)
 * STEP 4 — re-rank  STEP 5 — empty state fallback
 */
export async function searchRecipes(
  query: string,
  user: UserContext,
  opts: SearchRecipesOptions,
): Promise<RecipeSearchResult> {
  // STEP 1 — guard
  if (query.trim().length === 0) {
    return { recipes: [], isEmptyStateFallback: false, triggerCase2: false };
  }

  const supabase = createServerClient();

  // STEP 2 — embed
  const vector = await getEmbedding(query);

  // STEP 3 — SQL pre-filter + vector search via RPC (diet allow-list, not
  // exact equality: a non-veg user eats veg dishes too).
  const rpcRows = await matchRecipesForDiets(supabase, {
    vector,
    diets: opts.guest ? ALL_DIETS : dietAllowList(user.diet_type),
    vratMode: !!user.is_vrat_mode,
    restrictions: user.restrictions ?? [],
    disliked: user.disliked_ingredients ?? [],
    matchCount: 10,
  });

  // Relevance floor — nearest-neighbour search always returns *something*,
  // even for nonsense queries (noise ≈0.13). Raised 0.25→0.30: cross-cuisine
  // accidents (e.g. "Manchurian" matching Bengali Khichuri ≈0.26) were slipping
  // through and shown as confident hits. Real dish/ingredient queries get a
  // direct name/tag match in the search route and never reach this floor, so
  // bumping it mainly pushes truly-absent dishes to the CASE-2 generate CTA.
  const SIMILARITY_FLOOR = 0.30;
  const rows = rpcRows.filter(
    (r) => r.similarity >= SIMILARITY_FLOOR,
  );

  if (rows.length === 0) {
    return await emptyStateFallback(supabase, opts.guest ? ALL_DIETS : dietAllowList(user.diet_type));
  }

  // STEP 4 — re-rank: similarity + personalization boosts + recency penalty
  // cooking_history.user_id is the users.id UUID (it used to be queried with
  // the Clerk id / 'guest', so the repeat penalty never fired). Guests skip it.
  let recentIds = new Set<string>();
  if (opts.userUuid) {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: historyRows } = await supabase
      .from('cooking_history')
      .select('recipe_id')
      .eq('user_id', opts.userUuid)
      .gte('cooked_at', sevenDaysAgo);
    recentIds = new Set((historyRows ?? []).map((h: { recipe_id: string }) => h.recipe_id));
  }

  // Onboarding stores buckets ('UP-Bihar'); recipes store states ('UP').
  const regionOrigins = new Set<string>(regionOriginsFor(user.preferred_region));

  const scored = rows.map((row) => {
    let score = row.similarity;

    // Region boost — bucket → region_origin list; 'any'/null = no boost.
    if (regionOrigins.has(row.region_origin)) score += 0.1;
    if (row.spice_level === user.spice_preference) score += 0.05;
    if (recentIds.has(row.id)) score -= 0.2;

    // Time preference — soft boost/penalty only; never excludes
    const totalTime = row.cook_time_minutes + row.prep_time_minutes;
    if (user.time_preference === '15min') {
      if (totalTime <= 15) score += 0.08;
      else if (totalTime > 30) score -= 0.05;
    } else if (user.time_preference === '30min') {
      if (totalTime <= 30) score += 0.05;
      else if (totalTime > 60) score -= 0.05;
    }

    // Skill — beginners get simpler dishes nudged up, technique-heavy down
    if (user.cooking_skill === 'beginner') {
      if (row.vibes.includes('jaldi-bane') || row.vibes.includes('one-pot')) score += 0.05;
      if (row.cooking_style === 'dum') score -= 0.08;
    }

    // Kitchen setup — penalize (not exclude) only when we KNOW the setup
    // lacks a pressure cooker AND the dish clearly needs one
    const setup = user.kitchen_setup ?? [];
    if (setup.length > 0 && !setup.includes('pressure-cooker')) {
      const needsPressure =
        row.cooking_style === 'dum' || row.tags.includes('pressure-cooker');
      if (needsPressure) score -= 0.1;
    }

    const qualityBonus =
      (row.cooked_count * 3 + row.like_count * 2 + row.saved_count) / 100;
    score += qualityBonus;

    return { row, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top3 = scored.slice(0, 3).map((s) => rowToRecipe(s.row));

  if (top3.length === 0) {
    return await emptyStateFallback(supabase, opts.guest ? ALL_DIETS : dietAllowList(user.diet_type));
  }

  return { recipes: top3, isEmptyStateFallback: false, triggerCase2: false };
}

async function emptyStateFallback(
  supabase: SupabaseServer,
  diets: RecipeDietValue[],
): Promise<RecipeSearchResult> {
  const { data } = await supabase
    .from('recipes')
    .select('*')
    .eq('source', 'curated')
    .eq('reported_count', 0)
    .in('diet_type', diets)
    .order('cooked_count', { ascending: false })
    .limit(5);

  return {
    recipes: (data ?? []) as Recipe[],
    isEmptyStateFallback: true,
    triggerCase2: true,
  };
}
