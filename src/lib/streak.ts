// Gentle weekly cooking streak, computed from cooking_history (server-only:
// takes a service-role Supabase client). No migration needed.
//
// All "days" are Asia/Kolkata calendar days. A week starts on Monday.
// currentStreakDays counts consecutive cooking days ending today — or ending
// yesterday if she hasn't cooked yet today (the streak isn't "broken" until a
// full day is missed).

import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, istDateString, mondayOf } from '@/lib/ist-date';

export interface CookingStreak {
  /** Distinct days cooked this IST week (Monday → today). */
  thisWeekDays: number;
  /** Consecutive cooking days ending today or yesterday. */
  currentStreakDays: number;
  /** All-time number of cooks logged. */
  totalCooks: number;
  /** ISO timestamp of the most recent cook, or null. */
  lastCookedAt: string | null;
  /** Weekday indices cooked this IST week, 0 = Monday … 6 = Sunday (sorted). */
  weekCookedDays: number[];
  /** Today's weekday index in IST, 0 = Monday … 6 = Sunday. */
  todayIndex: number;
}

const LOOKBACK_DAYS = 60;

/** Pure computation — exported for reuse/testing. */
export function computeStreak(
  cookedAts: string[],
  now: Date = new Date(),
): Pick<CookingStreak, 'thisWeekDays' | 'currentStreakDays' | 'weekCookedDays' | 'todayIndex'> {
  const days = new Set<string>();
  for (const ts of cookedAts) {
    const t = new Date(ts);
    if (!Number.isNaN(t.getTime())) days.add(istDateString(t));
  }

  const today = istDateString(now);
  const monday = mondayOf(today);
  const weekCookedDays: number[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    if (d > today) break;
    if (days.has(d)) weekCookedDays.push(i);
  }
  const thisWeekDays = weekCookedDays.length;
  const todayIndex = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000,
  );

  let cursor = days.has(today) ? today : addDays(today, -1);
  let currentStreakDays = 0;
  while (days.has(cursor)) {
    currentStreakDays++;
    cursor = addDays(cursor, -1);
  }

  return { thisWeekDays, currentStreakDays, weekCookedDays, todayIndex };
}

/** Load + compute the streak for one user (users.id UUID). Throws on DB error. */
export async function getCookingStreak(
  supabase: SupabaseClient,
  userUuid: string,
): Promise<CookingStreak> {
  const since = new Date(Date.now() - (LOOKBACK_DAYS + 1) * 86_400_000).toISOString();

  const [recent, total] = await Promise.all([
    supabase
      .from('cooking_history')
      .select('cooked_at')
      .eq('user_id', userUuid)
      .gte('cooked_at', since)
      .order('cooked_at', { ascending: false })
      .limit(500),
    supabase
      .from('cooking_history')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userUuid),
  ]);

  if (recent.error) throw new Error(`streak history: ${recent.error.message}`);
  if (total.error) throw new Error(`streak count: ${total.error.message}`);

  const cookedAts = ((recent.data ?? []) as { cooked_at: string | null }[])
    .map((r) => r.cooked_at)
    .filter((v): v is string => !!v);

  return {
    ...computeStreak(cookedAts),
    totalCooks: total.count ?? cookedAts.length,
    lastCookedAt: cookedAts[0] ?? null,
  };
}
