-- ─────────────────────────────────────────────────────────────────────────────
-- match_recipes_v2 — vector recipe search over a LIST of allowed diets
--
-- STATUS: NOT APPLIED. Written 2026-12-07 (premium-upgrade Phase 1).
-- Safe to run repeatedly (CREATE OR REPLACE). Does not touch match_recipes.
--
-- Why: the diet rule now lives in ONE place in code (lib/personalization.ts
-- dietAllowList): veg/vegan/jain → {veg}; eggetarian → {veg, eggetarian};
-- non-veg → {veg, eggetarian, non-veg}. The original match_recipes(diet text)
-- filtered `diet_type = diet` exactly; CLAUDE.md (session-30) records that the
-- live function was later patched to a hierarchical rule inside SQL. v2 takes
-- the allow-list explicitly so SQL and app can never drift, and also returns
-- avg_rating / rating_count (v1 does not, so vector hits show 0 ratings).
--
-- Code that depends on it: src/lib/rag.ts matchRecipesForDiets() tries
-- match_recipes_v2 first. Until this is applied that RPC is "not found"
-- (PGRST202) and the code falls back to the live match_recipes with the
-- widest allowed diet, post-filtered to the allow-list — so the app works
-- correctly without this migration.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.match_recipes_v2(
  query_embedding vector(1536),
  diets           text[],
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
  avg_rating         float8,
  rating_count       int,
  embedding_text     text,
  source             text,
  created_at         timestamptz,
  updated_at         timestamptz,
  similarity         float8
)
LANGUAGE plpgsql
VOLATILE
AS $$
BEGIN
  -- ivfflat default probes=1 scans ~1/lists of the table; at this corpus size
  -- an exact-ish scan is cheap and needed for recall (same as live v1).
  PERFORM set_config('ivfflat.probes', '10', true);
  RETURN QUERY
  SELECT
    r.id,
    r.name_hinglish::text,
    r.name_hindi::text,
    r.description::text,
    r.category::text,
    r.meal_type::text[],
    r.diet_type::text,
    r.is_vrat_friendly,
    r.excluded_items::text[],
    r.ingredients,
    r.steps,
    r.cook_time_minutes::int,
    r.prep_time_minutes::int,
    r.soak_required,
    r.base_family_size::int,
    r.spice_level::text,
    r.cooking_style::text,
    r.region_origin::text,
    r.heaviness::text,
    r.goes_well_with::text[],
    r.vibes::text[],
    r.tags::text[],
    r.thumbnail_url::text,
    r.thumbnail_source::text,
    r.cooked_count::int,
    r.like_count::int,
    r.saved_count::int,
    r.reported_count::int,
    r.reuse_count::int,
    COALESCE(r.avg_rating, 0)::float8,
    COALESCE(r.rating_count, 0)::int,
    r.embedding_text::text,
    r.source::text,
    r.created_at,
    r.updated_at,
    (1 - (r.embedding <=> query_embedding))::float8 AS similarity
  FROM recipes r
  WHERE
    r.embedding IS NOT NULL
    AND r.diet_type = ANY(diets)
    AND (vrat_mode = false OR r.is_vrat_friendly = true)
    AND (
      array_length(restrictions, 1) IS NULL
      OR NOT r.excluded_items && restrictions
    )
    AND (
      array_length(disliked, 1) IS NULL
      OR NOT COALESCE((
        SELECT bool_or(ing->>'name' ILIKE ANY(disliked))
        FROM jsonb_array_elements(r.ingredients) AS ing
      ), false)
    )
    AND r.reported_count = 0
  ORDER BY r.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- Same privileges as the app uses today: service role only (the app never
-- calls RPCs with the anon key).
REVOKE ALL ON FUNCTION public.match_recipes_v2(vector, text[], boolean, text[], text[], int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.match_recipes_v2(vector, text[], boolean, text[], text[], int) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_recipes_v2(vector, text[], boolean, text[], text[], int) TO service_role;
