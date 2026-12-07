import type { Recipe } from '@/types/index';

/**
 * Minutes to show on a recipe. Overnight soaking (rajma, chole) is shown as its
 * own "Raat bhar bhigao" note, so it isn't folded into the total ("535 min").
 */
export function displayMinutes(
  r: Pick<Recipe, 'cook_time_minutes' | 'prep_time_minutes' | 'soak_required'>,
): number {
  const cook = r.cook_time_minutes ?? 0;
  return r.soak_required ? cook : cook + (r.prep_time_minutes ?? 0);
}
