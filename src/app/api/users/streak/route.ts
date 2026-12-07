import { auth } from '@clerk/nextjs/server';
import * as Sentry from '@sentry/nextjs';
import { NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { computeStreak, getCookingStreak } from '@/lib/streak';

/**
 * GET /api/users/streak — gentle weekly cooking streak for the signed-in user.
 * → { thisWeekDays, currentStreakDays, totalCooks, lastCookedAt,
 *     weekCookedDays (0=Mon…6=Sun), todayIndex (0=Mon…6=Sun) }
 * Days are Asia/Kolkata calendar days; the week starts on Monday.
 */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Login karein pehle' }, { status: 401 });

  try {
    const supabase = createServerClient();
    const { data: user } = await supabase
      .from('users')
      .select('id')
      .eq('clerk_user_id', userId)
      .maybeSingle<{ id: string }>();

    if (!user) {
      return NextResponse.json({
        thisWeekDays: 0,
        currentStreakDays: 0,
        totalCooks: 0,
        lastCookedAt: null,
        weekCookedDays: [],
        todayIndex: computeStreak([]).todayIndex,
      });
    }

    const streak = await getCookingStreak(supabase, user.id);
    return NextResponse.json(streak);
  } catch (err) {
    Sentry.captureException(err);
    console.error('[users/streak]', err);
    return NextResponse.json({ error: 'Kuch gadbad ho gayi 😅' }, { status: 500 });
  }
}
