import type { RecipeStep } from '@/types/index';

/** Display-ready ingredient: quantity already scaled + unit-picked by the page. */
export interface CookIngredient {
  name: string;
  prep?: string;
  qty: string;
}

export type CookCloseReason = 'finished' | 'dismissed';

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
  /** Fired on "Bana liya!" — the page's existing mark-as-cooked handler. */
  onFinish?: () => void | Promise<void>;
  onClose: (reason: CookCloseReason) => void;
  /** Button on the celebration screen, e.g. "Rating dein". */
  celebrateCta?: string;
}
