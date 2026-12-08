// labels.ts — Hinglish display labels for raw DB values.
// Never show a slug ('pan-north-indian', 'medium', 'non-veg') to a user; pass it
// through one of these. Unknown values fall back to the raw value rather than
// crashing, so a new DB value shows up as-is until it gets a label here.

import { regionLabel as preferenceRegionLabel } from '@/lib/personalization';

const SPICE_LABELS: Record<string, string> = {
  mild: 'Halka teekha',
  medium: 'Thoda teekha',
  hot: 'Achha teekha',
  'very-hot': 'Bahut teekha',
};

/** 'medium' → 'Thoda teekha'. */
export function spiceLabel(level: string | null | undefined): string {
  if (!level) return '';
  return SPICE_LABELS[level] ?? level;
}

const DIET_LABELS: Record<string, string> = {
  veg: 'Pure veg',
  eggetarian: 'Egg wala',
  'non-veg': 'Non-veg',
  vegan: 'Vegan',
  jain: 'Jain',
};

/** 'eggetarian' → 'Egg wala'. */
export function dietLabel(diet: string | null | undefined): string {
  if (!diet) return '';
  return DIET_LABELS[diet] ?? diet;
}

// Recipe region_origin values that read badly as-is. Onboarding/profile bucket
// slugs ('UP-Bihar', 'south-indian', …) are labelled by personalization.ts —
// reused below, not duplicated.
const ORIGIN_LABELS: Record<string, string> = {
  'pan-north-indian': 'Uttar Bharat',
  UP: 'Uttar Pradesh',
  MP: 'Madhya Pradesh',
  Bengal: 'Bengali',
};

/**
 * Display label for a recipe region_origin or a preferred_region bucket.
 * 'pan-north-indian' → 'Uttar Bharat', 'UP-Bihar' → 'UP / Bihar'.
 * Returns '' for "no preference" ('any', null).
 */
export function regionLabel(region: string | null | undefined): string {
  if (!region) return '';
  return ORIGIN_LABELS[region] ?? preferenceRegionLabel(region) ?? '';
}

const VIBE_LABELS: Record<string, string> = {
  'halki-dish': 'Halki dish',
  'taakat-wali': 'Taakat wali',
  'jaldi-bane': 'Jaldi bane',
  'bacchon-ki-fav': 'Bacchon ki fav',
  'tyohar-special': 'Tyohar special',
  'teekha-alert': 'Teekha alert',
  'vrat-wali': 'Vrat wali',
  'comfort-food': 'Comfort food',
  'tiffin-ready': 'Tiffin ready',
  'monsoon-special': 'Baarish special',
  'sardi-warmth': 'Sardi special',
  'garmi-cool': 'Garmi mein thandak',
  'protein-rich': 'Protein bharpoor',
  'one-pot': 'Ek bartan',
  'leftover-friendly': 'Bache khaane se',
  'guest-special': 'Mehmaan special',
  'bujurg-friendly': 'Bujurgon ke liye',
  'low-oil': 'Kam tel',
  'bina-pyaz-lehsun': 'Bina pyaaz-lehsun',
};

/** 'bacchon-ki-fav' → 'Bacchon ki fav'. Unknown slugs: dashes become spaces. */
export function vibeLabel(vibe: string | null | undefined): string {
  if (!vibe) return '';
  if (VIBE_LABELS[vibe]) return VIBE_LABELS[vibe];
  const s = vibe.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
