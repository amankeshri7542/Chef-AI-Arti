import type { RecipeStep } from '@/types/index';

/** Display-ready ingredient: quantity already scaled + unit-picked by the page. */
export interface CookIngredient {
  name: string;
  prep?: string;
  qty: string;
}

/** `login`: a guest tapped "Login karke save karein" on the celebration. */
export type CookCloseReason = 'finished' | 'dismissed' | 'login';

/**
 * What the page's "Bana liya!" save did. `saved` → confetti; `failed` → retry
 * state; `guest` → "login karke save karein" variant. Returning nothing counts
 * as `saved`.
 */
export type CookFinishStatus = 'saved' | 'failed' | 'guest';

export interface CookingModeProps {
  open: boolean;
  /** Storage namespace — recipe id (or `pending-<id>` for AI recipes). */
  recipeId: string;
  recipeName: string;
  steps: RecipeStep[];
  /** Same scaled quantities the page shows. */
  ingredients: CookIngredient[];
  /** e.g. "4 log ke liye" — shown in the Samagri sheet. */
  servingsLabel?: string;
  /**
   * Fired on "Bana liya!" (and on "Dobara koshish karein"). Awaited — the
   * celebration reflects the result. Should not show its own error UI/toast.
   */
  onFinish?: () => CookFinishStatus | void | Promise<CookFinishStatus | void>;
  onClose: (reason: CookCloseReason) => void;
  /** Button on the celebration screen, e.g. "Rating dein". */
  celebrateCta?: string;
}
