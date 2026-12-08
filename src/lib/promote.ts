// Shared helpers for promoting an AI-generated recipes_pending row into the
// canonical recipes table (used by the cook auto-promotion and admin approve).
// Server-only (takes a service-role Supabase client).

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  dietFromSegmentKey,
  isRecipeDiet,
  recipeDietFor,
  type RecipeDietValue,
} from '@/lib/personalization';

/**
 * The diet_type a promoted recipe should carry. Never blindly 'veg':
 *   1. what the generator labelled the dish (diet_type in generated_recipe)
 *   2. the requester's segment diet (segment_key "diet|region"; vegan/jain → veg)
 *   3. the requester's current users.diet_type (legacy rows without segment_key)
 *   4. 'veg' only when none of the above is known
 * Fallbacks 2-3 err towards the requester's broader diet, which hides a
 * possibly-non-veg dish from veg users rather than the other way round.
 */
export async function resolvePromotedDiet(
  supabase: SupabaseClient,
  row: { generated_recipe: unknown; segment_key?: string | null; requested_by?: string | null },
): Promise<RecipeDietValue> {
  const gen = (row.generated_recipe ?? {}) as { diet_type?: unknown };
  if (isRecipeDiet(gen.diet_type)) return gen.diet_type;

  const fromSegment = dietFromSegmentKey(row.segment_key);
  if (fromSegment) return fromSegment;

  if (row.requested_by) {
    const { data } = await supabase
      .from('users')
      .select('diet_type')
      .eq('id', row.requested_by)
      .maybeSingle<{ diet_type: string | null }>();
    if (data?.diet_type) return recipeDietFor(data.diet_type);
  }
  return 'veg';
}
