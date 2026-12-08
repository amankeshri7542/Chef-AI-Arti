// Kirana (grocery) list — client-only, persisted in localStorage.
//
// Items are merged by a normalised ingredient name ("Pyaz" / "pyaaz" /
// "Onion" → one row). Each row keeps one quantity per source recipe, so
// adding the same recipe twice replaces its quantity instead of doubling it.
// Quantities with the same unit are summed ("2 tamatar" + "1 tamatar" →
// "3 tamatar"); different units are joined ("1 katori + 200 g").

import { useSyncExternalStore } from 'react';

export type KiranaGroup = 'sabzi' | 'kirana' | 'doodh' | 'masale' | 'baaki';

export interface KiranaPart {
  /** Recipe name the quantity came from. */
  source: string;
  qty: string;
}

export interface KiranaItem {
  /** Normalised merge key. */
  id: string;
  /** Display name (first one added wins). */
  name: string;
  parts: KiranaPart[];
  checked: boolean;
  group: KiranaGroup;
  addedAt: number;
}

export interface KiranaInput {
  name: string;
  qty: string;
}

export const KIRANA_GROUPS: Array<{ key: KiranaGroup; label: string; emoji: string }> = [
  { key: 'sabzi', label: 'Sabzi-phal', emoji: '🥬' },
  { key: 'kirana', label: 'Kirana', emoji: '🛒' },
  { key: 'doodh', label: 'Doodh-dahi', emoji: '🥛' },
  { key: 'masale', label: 'Masale', emoji: '🌶️' },
  { key: 'baaki', label: 'Baaki', emoji: '📦' },
];

const STORAGE_KEY = 'arti-kirana-v1';

// ─────────────────────────────────────
// Normalisation + grouping
// ─────────────────────────────────────

/** Word-level synonyms → one canonical Hinglish spelling. */
const SYNONYMS: Record<string, string> = {
  pyaz: 'pyaaz', pyaj: 'pyaaz', onion: 'pyaaz', onions: 'pyaaz',
  tomato: 'tamatar', tomatoes: 'tamatar', tamaatar: 'tamatar',
  potato: 'aloo', potatoes: 'aloo', alu: 'aloo',
  lahsun: 'lehsun', lasun: 'lehsun', garlic: 'lehsun',
  ginger: 'adrak',
  makkhan: 'makhan', butter: 'makhan',
  curd: 'dahi', yogurt: 'dahi', yoghurt: 'dahi',
  milk: 'doodh', dudh: 'doodh',
  oil: 'tel',
  salt: 'namak',
  sugar: 'chini', cheeni: 'chini',
  coriander: 'dhaniya', dhania: 'dhaniya',
  turmeric: 'haldi',
  cumin: 'jeera', zeera: 'jeera',
  hingu: 'hing', heeng: 'hing', asafoetida: 'hing',
  sooji: 'suji', rava: 'suji', semolina: 'suji',
  rice: 'chawal',
  lemon: 'nimbu', lime: 'nimbu',
  peas: 'matar',
  spinach: 'palak',
  carrot: 'gajar', carrots: 'gajar',
  chilli: 'mirch', chili: 'mirch',
  jaggery: 'gud', gur: 'gud',
  peanut: 'moongphali', peanuts: 'moongphali', mungfali: 'moongphali', moongfali: 'moongphali',
};

/** Lower-case, drop "(…)" prep notes and punctuation, map synonyms. */
export function normalizeIngredientName(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9ऀ-ॿ\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => SYNONYMS[w] ?? w);
  return words.join(' ');
}

/** First matching rule wins — order matters (fresh mirch before masale mirch). */
const GROUP_RULES: Array<[KiranaGroup, string[]]> = [
  ['sabzi', ['hari mirch', 'hara dhaniya', 'dhaniya patti', 'kadi patta', 'kadhi patta', 'curry patta', 'pudina', 'hara pyaaz', 'methi patti']],
  ['masale', [
    'powder', 'masala', 'haldi', 'jeera', 'hing', 'ajwain', 'rai', 'elaichi', 'laung', 'dalchini',
    'tej patta', 'kali mirch', 'lal mirch', 'saunf', 'kasuri methi', 'methi dana', 'amchur',
    'kalonji', 'javitri', 'jaiphal', 'kesar', 'star anise', 'chakri phool', 'sarson dana',
  ]],
  ['doodh', ['doodh', 'dahi', 'paneer', 'makhan', 'ghee', 'cream', 'malai', 'khoya', 'mawa', 'chaas', 'cheese']],
  ['kirana', [
    'atta', 'chawal', 'dal', 'besan', 'tel', 'chini', 'namak', 'maida', 'suji', 'sabudana', 'poha',
    'gud', 'bread', 'moongphali', 'kaju', 'badam', 'kishmish', 'pista', 'akhrot', 'soya', 'rajma',
    'chana', 'chole', 'urad', 'moong', 'masoor', 'arhar', 'toor', 'daliya', 'seviyan', 'murmura',
    'makhana', 'imli', 'sirka', 'vinegar', 'sauce', 'ketchup', 'papad', 'achaar', 'cornflour',
    'baking', 'eno', 'khajur', 'noodles', 'pasta', 'flour',
  ]],
  ['sabzi', [
    'tamatar', 'pyaaz', 'aloo', 'dhaniya', 'adrak', 'lehsun', 'nimbu', 'palak', 'methi', 'gajar',
    'matar', 'lauki', 'ghiya', 'gobhi', 'bhindi', 'baingan', 'shimla', 'kheera', 'mooli', 'kaddu',
    'arbi', 'tori', 'turai', 'karela', 'sarson', 'bathua', 'saag', 'mushroom', 'khumb', 'bhutta',
    'makka', 'shakarkand', 'kela', 'seb', 'aam', 'anar', 'beans', 'kathal', 'parwal', 'tinda',
    'chukandar', 'nariyal', 'mirch', 'sabzi', 'phal', 'patta',
  ]],
];

const GROUP_REGEX: Array<[KiranaGroup, RegExp]> = GROUP_RULES.map(([group, words]) => [
  group,
  new RegExp(`(^|\\s)(${words.map((w) => w.replace(/\s+/g, '\\s+')).join('|')})(\\s|$)`),
]);

export function groupFor(normalizedName: string): KiranaGroup {
  for (const [group, re] of GROUP_REGEX) if (re.test(normalizedName)) return group;
  return 'baaki';
}

/** Water is never on a shopping list. */
function isSkippable(normalizedName: string): boolean {
  return /(^|\s)(paani|pani|water)(\s|$)/.test(normalizedName) && normalizedName.split(' ').length <= 3;
}

// ─────────────────────────────────────
// Quantity merging
// ─────────────────────────────────────

const FRACTIONS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

function parseQty(qty: string): { value: number; unit: string } | null {
  const m = qty.trim().match(/^(\d+(?:\.\d+)?)?\s*([½¼¾⅓⅔⅛])?\s*(.*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  const value = (m[1] ? parseFloat(m[1]) : 0) + (m[2] ? FRACTIONS[m[2]] : 0);
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, unit: m[3].trim().toLowerCase() };
}

function formatValue(value: number): string {
  const rounded = Math.round(value * 4) / 4;
  const whole = Math.floor(rounded);
  const frac = rounded - whole;
  const fracStr = frac === 0.25 ? '¼' : frac === 0.5 ? '½' : frac === 0.75 ? '¾' : '';
  if (whole === 0) return fracStr || String(Math.round(value * 100) / 100);
  return `${whole}${fracStr}`;
}

/** Human quantity for a merged row. */
export function combinedQty(parts: KiranaPart[]): string {
  const qtys = parts.map((p) => p.qty.trim()).filter(Boolean);
  if (qtys.length === 0) return '';
  if (qtys.length === 1) return qtys[0];
  const parsed = qtys.map(parseQty);
  if (parsed.every((p) => p !== null)) {
    const unit = parsed[0]!.unit;
    if (parsed.every((p) => p!.unit === unit)) {
      const sum = parsed.reduce((n, p) => n + p!.value, 0);
      return `${formatValue(sum)}${unit ? ` ${unit}` : ''}`;
    }
  }
  return Array.from(new Set(qtys)).join(' + ');
}

// ─────────────────────────────────────
// Store (useSyncExternalStore over localStorage)
// ─────────────────────────────────────

const EMPTY: KiranaItem[] = [];
let cache: KiranaItem[] | null = null;
const listeners = new Set<() => void>();

function isItem(v: unknown): v is KiranaItem {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.name === 'string' && Array.isArray(o.parts);
}

function read(): KiranaItem[] {
  if (cache) return cache;
  if (typeof window === 'undefined') return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed)
      ? parsed.filter(isItem).map((i) => ({
          ...i,
          checked: Boolean(i.checked),
          group: KIRANA_GROUPS.some((g) => g.key === i.group) ? i.group : groupFor(i.id),
        }))
      : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(items: KiranaItem[]): void {
  cache = items;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // storage full / private mode — keep the in-memory copy
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      cache = null;
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

const serverSnapshot = () => EMPTY;

/** All kirana items (empty on the server / first hydration render). */
export function useKiranaItems(): KiranaItem[] {
  return useSyncExternalStore(subscribe, read, serverSnapshot);
}

/** Count of items still to buy. */
export function useKiranaPendingCount(): number {
  return useKiranaItems().filter((i) => !i.checked).length;
}

/**
 * Add a recipe's samagri. Returns how many rows were added or updated.
 * Re-adding the same recipe replaces its quantities (no doubling).
 */
export function addToKirana(source: string, ingredients: KiranaInput[]): number {
  const items = read().map((i) => ({ ...i, parts: [...i.parts] }));
  const byId = new Map(items.map((i) => [i.id, i]));
  let touched = 0;
  const now = Date.now();

  for (const ing of ingredients) {
    const id = normalizeIngredientName(ing.name);
    if (!id || isSkippable(id)) continue;
    const qty = (ing.qty ?? '').trim();
    const existing = byId.get(id);
    if (existing) {
      const idx = existing.parts.findIndex((p) => p.source === source);
      if (idx >= 0) existing.parts[idx] = { source, qty };
      else existing.parts.push({ source, qty });
      existing.checked = false;
    } else {
      const item: KiranaItem = {
        id,
        name: ing.name.replace(/\s+/g, ' ').trim(),
        parts: [{ source, qty }],
        checked: false,
        group: groupFor(id),
        addedAt: now,
      };
      items.push(item);
      byId.set(id, item);
    }
    touched++;
  }

  if (touched > 0) write(items);
  return touched;
}

export function toggleKiranaItem(id: string): void {
  write(read().map((i) => (i.id === id ? { ...i, checked: !i.checked } : i)));
}

export function removeKiranaItem(id: string): void {
  write(read().filter((i) => i.id !== id));
}

export function clearCheckedKirana(): void {
  write(read().filter((i) => !i.checked));
}

export function clearAllKirana(): void {
  write([]);
}

/** True when this recipe's samagri is already on the list. */
export function hasKiranaSource(items: KiranaItem[], source: string): boolean {
  return items.some((i) => i.parts.some((p) => p.source === source));
}

/** Items bucketed by group, in display order, empty groups dropped. */
export function groupKirana(items: KiranaItem[]): Array<{ key: KiranaGroup; label: string; emoji: string; items: KiranaItem[] }> {
  return KIRANA_GROUPS.map((g) => ({
    ...g,
    items: items
      .filter((i) => i.group === g.key)
      .sort((a, b) => Number(a.checked) - Number(b.checked) || a.addedAt - b.addedAt),
  })).filter((g) => g.items.length > 0);
}

/** Plain Hinglish text for WhatsApp — only what is still to buy. */
export function kiranaShareText(items: KiranaItem[]): string {
  const pending = items.filter((i) => !i.checked);
  const lines: string[] = ['🛒 *Kirana list*', ''];
  for (const g of groupKirana(pending)) {
    lines.push(`${g.emoji} *${g.label}*`);
    for (const item of g.items) {
      const qty = combinedQty(item.parts);
      lines.push(`• ${item.name}${qty ? ` — ${qty}` : ''}`);
    }
    lines.push('');
  }
  lines.push('_Chef Arti se bani list_');
  return lines.join('\n');
}

/** wa.me share link (no app URL, no tracking params). */
export function kiranaWhatsAppUrl(items: KiranaItem[]): string {
  return `https://wa.me/?text=${encodeURIComponent(kiranaShareText(items))}`;
}
