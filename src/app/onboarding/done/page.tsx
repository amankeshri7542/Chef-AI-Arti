import { auth } from '@clerk/nextjs/server';
import { createServerClient } from '@/lib/supabase';
import DoneClient from './DoneClient';
import type { Recipe, User } from '@/types/index';
import { dietAllowList, regionOriginsFor } from '@/lib/personalization';

export default async function OnboardingDonePage() {
  const { userId } = await auth();
  const supabase = createServerClient();

  // Fetch the user's preferences (best-effort)
  let diet: string | null = null;
  let region: string | null = null;
  if (userId) {
    const { data } = await supabase
      .from('users')
      .select('diet_type, preferred_region')
      .eq('clerk_user_id', userId)
      .single<Pick<User, 'diet_type' | 'preferred_region'>>();
    diet = data?.diet_type ?? null;
    region = data?.preferred_region ?? null;
  }

  // Onboarding bucket → recipe region_origin values ('any'/null → none).
  const regionOrigins = regionOriginsFor(region);

  // Shared diet allow-list: veg/vegan/jain → veg only (jain/vegan used to get
  // non-veg here); eggetarian → veg+egg; non-veg → all. A signed-in user with
  // no diet yet is treated as veg; only a missing session goes unfiltered.
  const dietMatch: string[] | null = userId ? dietAllowList(diet) : null;

  let recipes: Recipe[] = [];

  // Step 1 — GUARANTEED regional slot: up to 2 recipes from the user's region.
  // Separate query so region isn't drowned out by higher-cooked pan-north-indian rows.
  if (dietMatch && regionOrigins.length > 0) {
    const { data } = await supabase
      .from('recipes')
      .select('*')
      .eq('source', 'curated')
      .eq('reported_count', 0)
      .in('diet_type', dietMatch)
      .in('region_origin', regionOrigins)
      .order('cooked_count', { ascending: false })
      .limit(2)
      .returns<Recipe[]>();
    recipes = data ?? [];
    if (recipes.length === 0) {
      console.log(`[onboarding/done] no ${region} recipes for diet=${diet} — using pan fallback`);
    }
  }

  // Step 2 — Fill remaining slots from pan-north-indian (diet filtered, dedup).
  const seenIds = new Set(recipes.map((r) => r.id));
  if (recipes.length < 3) {
    let fb = supabase
      .from('recipes')
      .select('*')
      .eq('source', 'curated')
      .eq('reported_count', 0)
      .eq('region_origin', 'pan-north-indian');
    if (dietMatch) fb = fb.in('diet_type', dietMatch);
    const { data } = await fb
      .order('cooked_count', { ascending: false })
      .limit(3)
      .returns<Recipe[]>();
    for (const r of data ?? []) {
      if (!seenIds.has(r.id) && recipes.length < 3) {
        recipes.push(r);
        seenIds.add(r.id);
      }
    }
  }

  // Step 3 — Fallback: any curated top 3 if still short (still diet-safe).
  if (recipes.length === 0) {
    let anyQ = supabase
      .from('recipes')
      .select('*')
      .eq('source', 'curated')
      .eq('reported_count', 0);
    if (dietMatch) anyQ = anyQ.in('diet_type', dietMatch);
    const { data } = await anyQ
      .order('cooked_count', { ascending: false })
      .limit(3)
      .returns<Recipe[]>();
    recipes = data ?? [];
  }

  return <DoneClient recipes={recipes} />;
}
