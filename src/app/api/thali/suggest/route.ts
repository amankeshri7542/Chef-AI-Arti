import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { dietAllowList } from '@/lib/personalization';

const MEAL_SLOTS = [
  { key: 'nashta', mealType: 'breakfast' },
  { key: 'dopahar', mealType: 'lunch' },
  { key: 'raat', mealType: 'dinner' },
] as const;

type SlotKey = (typeof MEAL_SLOTS)[number]['key'];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/thali/suggest — suggest 3 recipes for a full day (nashta/dopahar/raat).
 *
 * Query params (both optional):
 *   slot=nashta|dopahar|raat — suggest only that meal ("Badlo" swap).
 *   exclude=id1,id2,…        — recipe ids never to return (today's other dishes
 *                              + the one being swapped). Max 20 UUIDs.
 *
 * → { nashta?, dopahar?, raat?: Recipe | null, familySize: number }
 * Recipes are full rows (ingredients included). The same dish is never picked
 * twice in one response.
 */
export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Login karein pehle' }, { status: 401 });

  const params = req.nextUrl.searchParams;
  const slotParam = params.get('slot');
  if (slotParam && !MEAL_SLOTS.some((s) => s.key === slotParam)) {
    return NextResponse.json({ error: 'Galat meal slot' }, { status: 400 });
  }
  const excludeIds = (params.get('exclude') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => UUID_RE.test(s))
    .slice(0, 20);

  const supabase = createServerClient();

  // Fetch user preferences
  const { data: user } = await supabase
    .from('users')
    .select('id, diet_type, family_size, is_vrat_mode')
    .eq('clerk_user_id', userId)
    .single<{ id: string; diet_type: string; family_size: number; is_vrat_mode: boolean }>();

  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  // Fetch recently cooked (last 7 days)
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: recent } = await supabase
    .from('cooking_history')
    .select('recipe_id')
    .eq('user_id', user.id)
    .gte('cooked_at', sevenDaysAgo);
  const recentIds: string[] = (recent ?? [])
    .map((r: { recipe_id: string | null }) => r.recipe_id ?? '')
    .filter((id) => UUID_RE.test(id));
  const allowedDiets = dietAllowList(user.diet_type);
  const isVrat = user.is_vrat_mode;

  // Ids already on today's plate — grows as we pick, so no dish repeats.
  const taken = new Set<string>(excludeIds);

  async function candidatesFor(mealType: string, avoid: string[], limit: number) {
    let query = supabase
      .from('recipes')
      .select('*')
      .eq('source', 'curated')
      .eq('reported_count', 0)
      .contains('meal_type', [mealType])
      // Diet allow-list (vegan/jain → veg; eggetarian → veg+egg)
      .in('diet_type', allowedDiets);

    if (isVrat) query = query.eq('is_vrat_friendly', true);
    if (avoid.length > 0) query = query.not('id', 'in', `(${avoid.join(',')})`);

    const { data } = await query.order('cooked_count', { ascending: false }).limit(limit);
    return (data ?? []) as Array<{ id: string }>;
  }

  const slots = slotParam ? MEAL_SLOTS.filter((s) => s.key === slotParam) : MEAL_SLOTS;
  // A swap looks a little wider so "Badlo" keeps finding something new.
  const limit = slotParam ? 10 : 5;

  const result: Partial<Record<SlotKey, unknown>> & { familySize: number } = {
    familySize: user.family_size || 4,
  };

  for (const slot of slots) {
    // Prefer dishes not cooked this week; if that empties the pool, allow them back.
    let candidates = await candidatesFor(slot.mealType, [...taken, ...recentIds], limit);
    if (candidates.length === 0 && recentIds.length > 0) {
      candidates = await candidatesFor(slot.mealType, [...taken], limit);
    }

    if (candidates.length > 0) {
      // Pick a random one from the top few for variety
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      taken.add(pick.id);
      // Drop the heavy vector columns — the client stores these in localStorage.
      const slim: Record<string, unknown> = { ...pick };
      delete slim.embedding;
      delete slim.embedding_text;
      result[slot.key] = slim;
    } else {
      result[slot.key] = null;
    }
  }

  return NextResponse.json(result);
}
