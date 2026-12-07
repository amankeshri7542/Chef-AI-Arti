import { auth } from '@clerk/nextjs/server';
import * as Sentry from '@sentry/nextjs';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { claimDailyCook, releaseDailyCook } from '@/lib/redis';
import { getCookingStreak, type CookingStreak } from '@/lib/streak';
import type { User } from '@/types/index';

/**
 * POST /api/recipes/[id]/cooked — "Bana liya!"
 * Logs at most once per user + recipe per IST day (repeat taps return
 * { ok: true, alreadyLogged: true } without touching counts), and returns
 * the user's cooking streak so the UI can celebrate gently.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: recipeId } = await params;
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

  const supabase = createServerClient();

  const { data: user } = await supabase
    .from('users')
    .select('id, family_size')
    .eq('clerk_user_id', userId)
    .single<Pick<User, 'id' | 'family_size'>>();

  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const streakOrNull = async (): Promise<CookingStreak | null> => {
    try {
      return await getCookingStreak(supabase, user.id);
    } catch (err) {
      console.error('[cooked] streak failed:', err);
      return null;
    }
  };

  // Once per user/recipe/IST day. If Redis is down, fail open (log anyway) —
  // a rare double count is better than losing a real cook.
  let firstToday = true;
  try {
    firstToday = await claimDailyCook(user.id, recipeId);
  } catch (err) {
    console.error('[cooked] daily guard unavailable:', err);
  }
  if (!firstToday) {
    return NextResponse.json({ ok: true, alreadyLogged: true, streak: await streakOrNull() });
  }

  const { error: insertErr } = await supabase.from('cooking_history').insert({
    user_id: user.id,
    recipe_id: recipeId,
    family_size: user.family_size,
    cooked_at: new Date().toISOString(),
  });

  if (insertErr) {
    // e.g. FK violation for an unknown recipe id. Free the claim so a retry works.
    await releaseDailyCook(user.id, recipeId);
    Sentry.captureException(insertErr);
    console.error('[cooked] insert failed:', insertErr.message);
    return NextResponse.json(
      { error: 'Abhi save nahi ho paaya. Thodi der mein dobara try karein.' },
      { status: 500 },
    );
  }

  const { error: incErr } = await supabase
    .rpc('increment_cooked_count', { recipe_id: recipeId })
    .maybeSingle();
  if (incErr) {
    // History row is already saved — the cook is logged; only the popularity
    // counter lagged. Don't fail the request for it.
    console.error('[cooked] increment_cooked_count failed:', incErr.message);
  }

  return NextResponse.json({ ok: true, alreadyLogged: false, streak: await streakOrNull() });
}
