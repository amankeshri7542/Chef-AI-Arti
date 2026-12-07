// Cook Mode text parsing — pure, client-safe, zero API calls.
//
// Recipe steps are free Hinglish text ("10-15 minute dhak kar pakayein",
// "cooker mein 3 seeti lagayein"). These helpers pull out the things a cook
// needs a hand with: how long to wait, how many whistles to count, and which
// ingredients the step is talking about.
//
// NOTE: no regex lookbehind / named groups / `s` flag — tsconfig targets ES2017.

import type { RecipeStep } from '@/types/index';

// ─────────────────────────────────────
// Numbers ("10", "2.5", "½", "do", "paanch")
// ─────────────────────────────────────

const NUM_WORDS: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  chheh: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
  barah: 12,
  baarah: 12,
  pandrah: 15,
  bees: 20,
  pachees: 25,
  pachchees: 25,
  tees: 30,
  chalees: 40,
  chaalees: 40,
};

// One capture group. Longer words first so "chaar" wins over "char".
const NUM =
  '(\\d+\\/\\d+|\\d+(?:\\.\\d+)?|½|chaalees|chalees|pachchees|pachees|pandrah|baarah|barah|paanch|panch|chheh|chhe|chaar|char|teen|saat|aath|bees|tees|nau|das|ek|do)';

// Range separator: "10-15", "10 – 15", "10 se 15", "10 to 15", "2 ya 3".
// Deliberately NOT "/" — "1/2 ghanta" is a fraction, not a range.
const SEP = '\\s*(?:-|–|—|to|se|ya|or)\\s*';

// Start-of-token guard (instead of lookbehind): start of text or a char that
// cannot be part of a number/word, so "dekh" never yields "ek".
const LEAD = '(?:^|[^a-z0-9./])';

function toNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  if (raw === '½') return 0.5;
  const frac = /^(\d+)\/(\d+)$/.exec(raw);
  if (frac) {
    const d = parseInt(frac[2], 10);
    return d > 0 ? parseInt(frac[1], 10) / d : null;
  }
  if (/^\d/.test(raw)) {
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : null;
  }
  return NUM_WORDS[raw] ?? null;
}

function unitRegex(units: string): RegExp {
  return new RegExp(`${LEAD}${NUM}(?:${SEP}${NUM})?\\s*(?:${units})(?![a-z])`, 'g');
}

const MIN_UNITS = 'minutes|minute|minuton|minut|minat|mins|min|मिनट';
const HOUR_UNITS = 'ghanton|ghante|ghanta|hours|hour|hrs|hr|घंटे|घंटा';
const SEC_UNITS = 'seconds|second|secs|sec|सेकंड';

const UNIT_RULES: { re: RegExp; mult: number }[] = [
  { re: unitRegex(HOUR_UNITS), mult: 3600 },
  { re: unitRegex(MIN_UNITS), mult: 60 },
  { re: unitRegex(SEC_UNITS), mult: 1 },
];

// Word phrases with no digit at all.
const PHRASE_RULES: { re: RegExp; seconds: number }[] = [
  { re: /(?:^|[^a-z])(?:aadha|aadhe|adha|adhe)\s+(?:ghanta|ghante)(?![a-z])/g, seconds: 1800 },
  { re: /(?:^|[^a-z])half\s+(?:an\s+)?hour(?![a-z])/g, seconds: 1800 },
  { re: /(?:^|[^a-z])(?:dedh|derh)\s+(?:ghanta|ghante)(?![a-z])/g, seconds: 5400 },
  { re: /(?:^|[^a-z])(?:dhai|dhaai)\s+(?:ghanta|ghante)(?![a-z])/g, seconds: 9000 },
];

const MAX_TIMER_SECONDS = 24 * 3600;

export interface TimerSuggestion {
  /** Countdown length in whole seconds. */
  seconds: number;
  /** Where it came from — "step" = recipe's own time_minutes. */
  source: 'step' | 'text';
}

/**
 * Every duration mentioned in a step's text, in reading order, deduped.
 * Ranges take the UPPER bound ("10-15 minute" → 15 min) — better to check a
 * minute late than to pull the dal off early.
 */
export function parseDurations(text: string): number[] {
  const lower = text.toLowerCase();
  const found: { at: number; seconds: number }[] = [];

  for (const rule of UNIT_RULES) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(lower)) !== null) {
      const a = toNumber(m[1]);
      const b = toNumber(m[2]);
      const value = Math.max(a ?? 0, b ?? 0);
      const seconds = Math.round(value * rule.mult);
      if (seconds > 0 && seconds <= MAX_TIMER_SECONDS) found.push({ at: m.index, seconds });
      if (m[0].length === 0) rule.re.lastIndex++;
    }
  }

  for (const rule of PHRASE_RULES) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(lower)) !== null) {
      found.push({ at: m.index, seconds: rule.seconds });
      if (m[0].length === 0) rule.re.lastIndex++;
    }
  }

  found.sort((x, y) => x.at - y.at);
  const out: number[] = [];
  for (const f of found) if (!out.includes(f.seconds)) out.push(f.seconds);
  return out;
}

/**
 * Timer buttons to offer for a step. The recipe's own `time_minutes` wins;
 * otherwise whatever durations the text mentions (max 3).
 */
export function timerSuggestionsForStep(step: RecipeStep): TimerSuggestion[] {
  if (step.time_minutes > 0) {
    return [{ seconds: Math.round(step.time_minutes * 60), source: 'step' }];
  }
  return parseDurations(step.instruction)
    .slice(0, 3)
    .map((seconds) => ({ seconds, source: 'text' as const }));
}

// ─────────────────────────────────────
// Pressure-cooker whistles (seeti)
// ─────────────────────────────────────

const SEETI_WORDS =
  'seetiyaan|seetiyan|seetiyon|seetiya|seeti|sitiyaan|sitiyan|sitiyon|siti|whistles|whistle|सीटियां|सीटियाँ|सीटी';

const SEETI_COUNT_RE = new RegExp(`${LEAD}${NUM}(?:${SEP}${NUM})?\\s*(?:${SEETI_WORDS})(?![a-z])`);
const SEETI_MENTION_RE = new RegExp(`(?:^|[^a-z])(?:${SEETI_WORDS}|cooker)(?![a-z])|सीटी`);

export interface SeetiInfo {
  /** Lower bound of whistles mentioned ("2-3 seeti" → 2). Null if no number. */
  min: number | null;
  /** Upper bound ("2-3 seeti" → 3). Null if no number. */
  max: number | null;
}

/** Returns whistle info when a step talks about a pressure cooker / seeti. */
export function parseSeeti(text: string): SeetiInfo | null {
  const lower = text.toLowerCase();
  if (!SEETI_MENTION_RE.test(lower)) return null;
  const m = SEETI_COUNT_RE.exec(lower);
  if (!m) return { min: null, max: null };
  const a = toNumber(m[1]);
  const b = toNumber(m[2]);
  if (a == null || a <= 0) return { min: null, max: null };
  const lo = Math.round(Math.min(a, b ?? a));
  const hi = Math.round(Math.max(a, b ?? a));
  if (hi > 15) return { min: null, max: null }; // nonsense — let the cook set it
  return { min: Math.max(1, lo), max: Math.max(1, hi) };
}

/** Rough time on a medium flame: ~3 minutes per whistle. Always an estimate. */
export const MINUTES_PER_SEETI = 3;

export function seetiEstimateMinutes(min: number, max: number): { from: number; to: number } {
  return {
    from: Math.max(1, min * MINUTES_PER_SEETI - 1),
    to: max * MINUTES_PER_SEETI + 1,
  };
}

// ─────────────────────────────────────
// Ingredient mentions inside a step
// ─────────────────────────────────────

// Words that describe the FORM of an ingredient, not the ingredient — dropped
// so "Lal Mirch Powder" also matches a step that just says "lal mirch".
const GENERIC_WORDS = new Set([
  'powder', 'paste', 'chopped', 'kata', 'kati', 'kate', 'katta', 'hua', 'hui', 'hue',
  'fresh', 'taaza', 'taza', 'sabut', 'whole', 'pisa', 'pisi', 'barik', 'bareek', 'dhula',
  'dhuli', 'bhuna', 'bhuni', 'optional', 'swad', 'anusar', 'taste', 'to', 'as', 'needed',
  'ke', 'ka', 'ki', 'aur', 'and', 'sliced', 'grated', 'kaddukas', 'boiled', 'ubla', 'ubli',
]);

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nameVariants(name: string): string[] {
  const lower = name.toLowerCase();
  const pieces: string[] = [];
  const parens = lower.match(/\(([^)]*)\)/g) ?? [];
  for (const p of parens) pieces.push(p.slice(1, -1));
  pieces.push(lower.replace(/\([^)]*\)/g, ' '));

  const out = new Set<string>();
  for (const piece of pieces) {
    for (const part of piece.split(/\/|,|\bor\b|\bya\b/)) {
      const clean = part.replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const stripped = clean
        .split(' ')
        .filter((w) => w && !GENERIC_WORDS.has(w))
        .join(' ');
      // A piece made only of form-words ("swad anusar") is not an ingredient.
      if (stripped.length < 3) continue;
      out.add(clean);
      out.add(stripped);
    }
  }
  return [...out];
}

export interface IngredientMatcher {
  index: number;
  test: (lowerText: string) => boolean;
}

/** Pre-compile one matcher per ingredient (do this once per recipe). */
export function buildIngredientMatchers(names: string[]): IngredientMatcher[] {
  return names.map((name, index) => {
    const res = nameVariants(name).map(
      // allow light Hinglish inflection: pyaaz/pyaazon, tamatar/tamatron is too far — keep it modest
      (v) => new RegExp(`(?:^|[^a-z])${escapeRe(v).replace(/ /g, '[\\s-]+')}(?:s|e|on|en)?(?![a-z])`),
    );
    return { index, test: (lowerText: string) => res.some((re) => re.test(lowerText)) };
  });
}

/** Indices of ingredients the step text mentions, in ingredient-list order. */
export function ingredientsInStep(text: string, matchers: IngredientMatcher[]): number[] {
  const lower = text.toLowerCase();
  return matchers.filter((m) => m.test(lower)).map((m) => m.index);
}

// ─────────────────────────────────────
// Display helpers (Hinglish)
// ─────────────────────────────────────

/** "10 minute", "45 second", "1 ghanta 30 minute", "2 ghante". */
export function formatDurationLabel(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s} second`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${h === 1 ? 'ghanta' : 'ghante'}`);
  if (m > 0) parts.push(`${m} minute`);
  if (sec > 0 && h === 0) parts.push(`${sec} second`);
  return parts.join(' ');
}

/** Clock face for a countdown: "4:05", "12:00", "1:02:09". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

/** First few words of a step, for a short timer label when no ingredient fits. */
export function shortLabel(text: string, words = 3): string {
  const clean = text.replace(/[.,;:!?()"'“”‘’\-–—|]/g, ' ').replace(/\s+/g, ' ').trim();
  const out = clean.split(' ').slice(0, words).join(' ');
  return out.length > 22 ? `${out.slice(0, 21)}…` : out;
}
