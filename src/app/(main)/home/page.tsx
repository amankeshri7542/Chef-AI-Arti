import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { createServerClient } from '@/lib/supabase';
import HomeClient from './HomeClient';
import { User, Recipe } from '@/types/index';
import { dietAllowList, regionOriginsFor } from '@/lib/personalization';
import { tierOf } from '@/lib/subscription';

// North-Indian region_origin values (the bulk of the library). A preference
// that maps only onto these gets "her region + pan" in the main pool; any
// other region (south-indian, bengali, …) gets a separate guaranteed fetch.
const NORTH_ORIGINS = new Set(['pan-north-indian', 'UP', 'Bihar', 'Punjab', 'Haryana', 'Rajasthan', 'MP', 'Delhi-NCR', 'Jharkhand', 'Uttarakhand']);

export default async function HomePage() {
  const { userId } = await auth();

  const supabase = createServerClient();

  // Fetch user first (needed to filter global pool by diet).
  let user: User | null = null;
  let cookedCount = 0;
  let regionalRecipes: Recipe[] = [];

  if (userId) {
    const { data } = await supabase
      .from('users')
      .select('*')
      .eq('clerk_user_id', userId)
      .single<User>();
    user = data;

    // Clerk session exists but no Supabase row — sync-redirect was missed
    // (e.g. middleware returned 401 before the route ran). Re-run it now.
    if (!user) {
      console.log('[home] clerk user has no DB row, re-running sync:', userId);
      redirect('/api/users/sync-redirect');
    }
  }

  // Build diet allow-list so the global pool is already diet-correct.
  // (Guests and veg/vegan/jain → veg only.)
  const allowed = dietAllowList(user?.diet_type);

  // Fetch top 30 diet-filtered curated recipes.
  // Over-fetch (30 not 20) so spice-sort in HomeClient still leaves 20 options
  // after any vrat filter is applied client-side.
  // For pan sub-region users (UP, Punjab, etc.) also pull their region first so
  // sub-regional dishes surface even if they haven't been saved/cooked yet.
  // Onboarding stores buckets ('UP-Bihar', 'Punjab-Haryana', 'any', …); map
  // them onto recipe region_origin values. 'any'/null → no preference.
  const region = user?.preferred_region ?? null;
  const regionOrigins = regionOriginsFor(region);
  const isPanSubRegion =
    regionOrigins.length > 0 && regionOrigins.every((o) => NORTH_ORIGINS.has(o));
  const needsRegionalGuarantee = regionOrigins.some((o) => !NORTH_ORIGINS.has(o));

  let globalQuery = supabase
    .from('recipes')
    .select('*')
    .eq('source', 'curated')
    .eq('reported_count', 0)
    .in('diet_type', allowed);

  // For pan sub-regions (UP, Punjab, Bihar…), prioritise their region + pan.
  // For south-indian/bengali/etc., the separate regionalRecipes fetch below handles it.
  if (isPanSubRegion) {
    globalQuery = globalQuery.in('region_origin', [...regionOrigins, 'pan-north-indian']);
  }

  const { data: recipesRaw } = await globalQuery
    .order('saved_count', { ascending: false })
    .order('cooked_count', { ascending: false })
    .limit(30)
    .returns<Recipe[]>();

  const recipes: Recipe[] = recipesRaw ?? [];

  // If we got < 10 results (e.g. very specific region with few recipes), fill
  // from pan-north-indian so the carousel never looks empty.
  let recipesOut = recipes;
  if (isPanSubRegion && recipes.length < 10) {
    let fillQuery = supabase
      .from('recipes')
      .select('*')
      .eq('source', 'curated')
      .eq('reported_count', 0)
      .in('diet_type', allowed)
      .eq('region_origin', 'pan-north-indian');
    if (recipes.length > 0) {
      fillQuery = fillQuery.not('id', 'in', `(${recipes.map((r) => r.id).join(',')})`);
    }
    const { data: fill } = await fillQuery
      .order('saved_count', { ascending: false })
      .limit(30 - recipes.length)
      .returns<Recipe[]>();
    recipesOut = [...recipes, ...(fill ?? [])];
  }

  if (userId && user) {
    const { count } = await supabase
      .from('cooking_history')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id);
    cookedCount = count ?? 0;

    // For non-pan specific cuisines (south-indian, bengali, gujarati, maharashtrian),
    // guarantee up to 4 regional recipes so they always lead "Aaj ke liye".
    if (needsRegionalGuarantee) {
      let q = supabase
        .from('recipes')
        .select('*')
        .eq('source', 'curated')
        .eq('reported_count', 0)
        .in('region_origin', regionOrigins)
        .in('diet_type', allowed);
      if (user.is_vrat_mode) q = q.eq('is_vrat_friendly', true);

      const { data: rr } = await q
        .order('cooked_count', { ascending: false })
        .limit(4)
        .returns<Recipe[]>();
      regionalRecipes = rr ?? [];
      if (regionalRecipes.length === 0) {
        console.log(`[home] no ${region} recipes for diet=${user.diet_type}`);
      }
    }
  }

  return (
    <main>
      <HomeClient
        initialRecipes={recipesOut}
        regionalRecipes={regionalRecipes}
        userName={user?.name ?? null}
        subscriptionStatus={tierOf(user)}
        initialIsVrat={user?.is_vrat_mode ?? false}
        isAuthenticated={!!userId}
        dietType={user?.diet_type ?? null}
        spicePreference={user?.spice_preference ?? null}
        cookedCount={cookedCount}
      />
    </main>
  );
}
