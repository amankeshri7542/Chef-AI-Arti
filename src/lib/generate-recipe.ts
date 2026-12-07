import OpenAI from 'openai';
import { CHAT_MODEL } from '@/lib/openai';
import {
  searchYouTubeRecipeCandidates,
  extractTranscript,
  type YouTubeVideo,
} from '@/lib/youtube';
import type { Ingredient, RecipeStep, VibeBadgeKey } from '@/types/index';
import { isRecipeDiet, type RecipeDietValue } from '@/lib/personalization';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Shape of a CASE 2 GPT-generated recipe. A loose subset of Recipe —
 * stored as-is in recipes_pending.generated_recipe (JSONB), and used to
 * build a full Recipe object at promotion time.
 */
export interface GeneratedRecipe {
  name_hinglish: string;
  description: string;
  ingredients: Ingredient[];
  steps: RecipeStep[];
  cook_time_minutes: number;
  vibes: VibeBadgeKey[];
  tags: string[];
  /** What the dish actually contains — model-labelled. Absent on older rows. */
  diet_type?: RecipeDietValue;
  /** Fit for vrat/upvas (no grains/onion/garlic, sendha namak). Absent on older rows. */
  is_vrat_friendly?: boolean;
}

const DIET_FIELD_RULES = `diet_type labels what the FINAL recipe contains: "non-veg" if any meat, poultry,
fish or seafood; else "eggetarian" if any egg; else "veg". is_vrat_friendly is true
only if it fits Navratri-style vrat (no grains/dal, no onion/garlic, sendha namak).`;

const SYSTEM_PROMPT = `You are Chef Arti, a North Indian home cooking expert.
Reply ONLY with valid JSON in this exact shape — no markdown, no prose:
{
  "name_hinglish": string,
  "description": string,
  "ingredients": [{"name": string, "qty_desi": string, "scale_type": "linear"|"salt"|"spice"|"oil"|"water"|"fixed"}],
  "steps": [{"step": number, "instruction": string, "time_minutes": number}],
  "cook_time_minutes": number,
  "vibes": string[],
  "tags": string[],
  "diet_type": "veg"|"eggetarian"|"non-veg",
  "is_vrat_friendly": boolean
}
Rules: realistic ghar ka khana, no fancy/restaurant ingredients, no restaurant-style dishes.
Warm, respectful "aap" tone in Hinglish. description is one warm Hinglish sentence.
${DIET_FIELD_RULES}`;

/**
 * Calls GPT to generate ONE homemade North-Indian recipe from the given
 * ingredients/query. Throws if the model output can't be parsed into the
 * required shape — callers should translate that into a retry message.
 */
export async function generateRecipe(
  ingredients: string[],
  query?: string,
  segmentContext?: string,
): Promise<GeneratedRecipe> {
  const ingredientList = ingredients.join(', ');
  const userContent = query
    ? `Leftover/available ingredients: ${ingredientList}\nUser also asked: ${query}\nSuggest ONE realistic ghar ka khana dish.`
    : `User has these leftover ingredients: ${ingredientList}\nSuggest ONE realistic ghar ka khana dish.`;

  const systemContent = segmentContext
    ? `${SYSTEM_PROMPT}\n\n${segmentContext}`
    : SYSTEM_PROMPT;

  const res = await openai.chat.completions.create({
    model: CHAT_MODEL,
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userContent },
    ],
    response_format: { type: 'json_object' },
  });

  const raw = res.choices[0].message.content ?? '';
  const recipe = parseAndValidateRecipe(raw);
  if (!recipe) throw new Error('generateRecipe: invalid model output');
  return recipe;
}

/**
 * Shared parse + validation for model recipe output. Returns null instead of
 * throwing so transcript-based extraction can fall back gracefully.
 * Strictly validates the three load-bearing fields (name/ingredients/steps).
 */
function parseAndValidateRecipe(raw: string): GeneratedRecipe | null {
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;

  let parsed: Partial<GeneratedRecipe>;
  try {
    parsed = JSON.parse(jsonMatch[0]) as Partial<GeneratedRecipe>;
  } catch {
    return null;
  }

  if (
    !parsed.name_hinglish ||
    !Array.isArray(parsed.ingredients) ||
    parsed.ingredients.length === 0 ||
    !Array.isArray(parsed.steps) ||
    parsed.steps.length === 0
  ) {
    return null;
  }

  return {
    name_hinglish: parsed.name_hinglish,
    description: parsed.description ?? '',
    ingredients: parsed.ingredients as Ingredient[],
    steps: parsed.steps as RecipeStep[],
    cook_time_minutes: parsed.cook_time_minutes ?? 0,
    vibes: (parsed.vibes ?? []) as VibeBadgeKey[],
    tags: parsed.tags ?? [],
    ...(isRecipeDiet(parsed.diet_type) ? { diet_type: parsed.diet_type } : {}),
    ...(typeof parsed.is_vrat_friendly === 'boolean'
      ? { is_vrat_friendly: parsed.is_vrat_friendly }
      : {}),
  };
}

/** Transcript extraction model — gpt-5-mini (allowed in the OpenAI project since session-33). */
const TRANSCRIPT_MODEL = process.env.OPENAI_TRANSCRIPT_MODEL || 'gpt-5-mini';

const TRANSCRIPT_SYSTEM_PROMPT = `You are Chef Arti, a North Indian home cooking expert.
You will be given a (possibly noisy, auto-generated) YouTube recipe video transcript.
Extract ONE complete homemade recipe from it. If the transcript is unclear or
incomplete, fill the gaps with your own knowledge of the dish — the final recipe
must always be complete and cookable.
Reply ONLY with valid JSON in this exact shape — no markdown, no prose:
{
  "name_hinglish": string,
  "description": string,
  "ingredients": [{"name": string, "qty_desi": string, "qty_metric": string, "scale_type": "linear"|"salt"|"spice"|"oil"|"water"|"fixed"}],
  "steps": [{"step": number, "instruction": string, "time_minutes": number}],
  "cook_time_minutes": number,
  "vibes": string[],
  "tags": string[],
  "diet_type": "veg"|"eggetarian"|"non-veg",
  "is_vrat_friendly": boolean
}
Rules: realistic ghar ka khana, no fancy/restaurant ingredients, no restaurant-style
dishes. 3 to 10 steps. Quantities use desi measures (katori, chammach) in qty_desi
and grams/ml in qty_metric. All text in Hinglish with a warm, respectful "aap" tone.
description is one warm Hinglish sentence.
${DIET_FIELD_RULES}`;

/**
 * Extracts a structured GeneratedRecipe from a YouTube transcript using
 * gpt-4o-mini (~8x cheaper than full generation). Returns null on any
 * parse/validation failure so the caller can fall back to generateRecipe.
 */
export async function extractRecipeFromTranscript(
  transcript: string,
  dishName: string,
  ctx: { familySize: number; dietType: string; segmentContext?: string },
): Promise<GeneratedRecipe | null> {
  try {
    // Prepend segment context to system prompt when provided.
    // This keeps segment guidance separate from the base transcript rules.
    const systemContent = ctx.segmentContext
      ? `${TRANSCRIPT_SYSTEM_PROMPT}\n\n${ctx.segmentContext}`
      : TRANSCRIPT_SYSTEM_PROMPT;

    const res = await openai.chat.completions.create({
      model: TRANSCRIPT_MODEL,
      messages: [
        { role: 'system', content: systemContent },
        {
          role: 'user',
          content: `Dish: ${dishName}
Family size: ${ctx.familySize} log (quantities should be realistic for this many people)
Diet: ${ctx.dietType}

Video transcript:
${transcript}`,
        },
      ],
      response_format: { type: 'json_object' },
    });

    const raw = res.choices[0].message.content ?? '';
    return parseAndValidateRecipe(raw);
  } catch (err) {
    console.error(
      '[yt-pipeline] extractRecipeFromTranscript error:',
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}

/**
 * Full CASE 2 pipeline: YouTube search (free) → transcript (free) →
 * gpt-4o-mini extraction (~₹0.5). Any failure along the way falls back to
 * the original direct generateRecipe (CHAT_MODEL, ~₹4) with video: null.
 *
 * Session-37: fetches transcripts for top 5 candidates in PARALLEL
 * (Promise.allSettled) instead of trying one at a time. Uses the first
 * fulfilled result with a non-null transcript.
 */
export async function generateRecipeViaYouTube(
  ingredients: string[],
  query: string | undefined,
  ctx: { familySize: number; dietType: string; segmentContext?: string },
): Promise<{ recipe: GeneratedRecipe; video: YouTubeVideo | null }> {
  const dishName = query ?? ingredients.join(' ');

  const candidates = await searchYouTubeRecipeCandidates(dishName);

  if (candidates.length > 0) {
    const top = candidates.slice(0, 5);
    const t0 = Date.now();

    // Fetch transcripts in parallel
    const results = await Promise.allSettled(
      top.map((v) => extractTranscript(v.videoId)),
    );

    const elapsed = Date.now() - t0;
    const succeeded = results.filter(
      (r) => r.status === 'fulfilled' && r.value !== null,
    ).length;
    console.log(
      `[yt-pipeline] parallel transcript fetch: ${elapsed}ms, ${succeeded}/${top.length} succeeded`,
    );

    // Use the first candidate that has a usable transcript
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.status === 'fulfilled' && result.value) {
        const video = top[i];
        const transcript = result.value;
        // Pass segmentContext into extraction so the prompt is segment-aware
        const recipe = await extractRecipeFromTranscript(transcript, dishName, ctx);
        if (recipe) {
          console.log(
            `[yt-pipeline] used YouTube transcript: ${video.videoId} (${video.channelName})`,
          );
          return { recipe, video };
        }
        console.log(`[yt-pipeline] transcript extraction failed for ${video.videoId}, trying next`);
      }
    }

    console.log('[yt-pipeline] all transcripts failed/unusable, falling back to GPT');
  } else {
    console.log('[yt-pipeline] no YouTube video found, falling back to GPT');
  }

  // GPT fallback also receives segment context so the non-YouTube path is
  // equally segment-aware (spice, diet restrictions, regional style).
  const recipe = await generateRecipe(ingredients, query, ctx.segmentContext);
  return { recipe, video: null };
}
