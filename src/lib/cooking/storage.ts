// Cook Mode persistence — tiny, defensive wrappers around Web Storage.
// Private mode / quota errors / SSR all degrade to "nothing saved".

export const COOK_STATE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

type Area = 'local' | 'session';

function store(area: Area): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readJSON<T>(area: Area, key: string): T | null {
  const s = store(area);
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJSON(area: Area, key: string, value: unknown): void {
  const s = store(area);
  if (!s) return;
  try {
    s.setItem(key, JSON.stringify(value));
  } catch {
    // quota / private mode — ignore
  }
}

export function removeKey(area: Area, key: string): void {
  const s = store(area);
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
    // ignore
  }
}

export const cookKeys = {
  step: (id: string) => `arti:cook:step:${id}`,
  samagri: (id: string) => `arti:cook:samagri:${id}`,
  timers: (id: string) => `arti:cook:timers:${id}`,
  seeti: (id: string) => `arti:cook:seeti:${id}`,
  readAloud: 'arti:cook:read-aloud',
};

// ── Resume ("Step N se jaari rakhein?") ──

interface SavedStep {
  step: number;
  ts: number;
}

/** Saved step index (0-based) if it is recent and still valid, else null. */
export function loadResumeStep(recipeId: string, totalSteps: number): number | null {
  const saved = readJSON<SavedStep>('local', cookKeys.step(recipeId));
  if (!saved || typeof saved.step !== 'number' || typeof saved.ts !== 'number') return null;
  if (Date.now() - saved.ts > COOK_STATE_TTL_MS) {
    removeKey('local', cookKeys.step(recipeId));
    return null;
  }
  if (saved.step < 0 || saved.step >= totalSteps) return null;
  return saved.step;
}

export function saveResumeStep(recipeId: string, step: number): void {
  writeJSON('local', cookKeys.step(recipeId), { step, ts: Date.now() } satisfies SavedStep);
}

export function clearResumeStep(recipeId: string): void {
  removeKey('local', cookKeys.step(recipeId));
}
