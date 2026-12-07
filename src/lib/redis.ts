import { Redis } from '@upstash/redis';
import type { ChatSession, RateLimitAction } from '@/types/index';
import { chatCompletion, SUMMARY_MODEL } from '@/lib/openai';
import type OpenAI from 'openai';
import { RATE_LIMITS } from '@/lib/rate-limits';
import { istDateString, addDays } from '@/lib/ist-date';

export { RATE_LIMITS };

const redis = Redis.fromEnv();

/** Unix seconds of the next midnight in IST (Asia/Kolkata) — 18:30 UTC. */
function midnightUnixSeconds(): number {
  const tomorrowIst = addDays(istDateString(), 1);
  return Math.floor(Date.parse(`${tomorrowIst}T00:00:00+05:30`) / 1000);
}

/** Daily counter key, bucketed by the IST calendar date the user sees. */
function rateLimitKey(userId: string, action: RateLimitAction): string {
  return `rate:${userId}:${action}:${istDateString()}`; // YYYY-MM-DD (IST)
}

/**
 * Increment usage counter and return whether the action is allowed.
 * true = allowed (under limit), false = blocked (limit reached).
 * Key expires at the next IST midnight — resets cleanly each Indian day.
 */
export async function checkRateLimit(
  userId: string,
  action: RateLimitAction,
  subscriptionStatus: 'free' | 'paid' = 'free',
): Promise<boolean> {
  const key = rateLimitKey(userId, action);
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expireat(key, midnightUnixSeconds());
  }
  return count <= RATE_LIMITS[subscriptionStatus][action];
}

/**
 * Give one use back — call when the paid AI call itself failed after
 * checkRateLimit() already counted it, so the user isn't charged quota for
 * our error. DECR, floored at 0. Never throws (a refund failing must not mask
 * the original error).
 */
export async function refundRateLimit(userId: string, action: RateLimitAction): Promise<void> {
  try {
    const key = rateLimitKey(userId, action);
    const count = await redis.decr(key);
    if (count < 0) {
      // Key had expired/never existed — put it back to 0 and give it the
      // normal end-of-day expiry so it doesn't linger.
      await redis.incrby(key, -count);
      await redis.expireat(key, midnightUnixSeconds());
    }
  } catch (err) {
    console.error('[redis] refundRateLimit failed:', err);
  }
}

/**
 * Returns how many uses remain today for UI display.
 * Returns the full limit if the key doesn't exist yet (no uses today).
 */
export async function getRateLimitRemaining(
  userId: string,
  action: RateLimitAction,
  subscriptionStatus: 'free' | 'paid' = 'free',
): Promise<number> {
  const key = rateLimitKey(userId, action);
  const count = await redis.get<number>(key);
  if (count === null) return RATE_LIMITS[subscriptionStatus][action];
  return Math.max(0, RATE_LIMITS[subscriptionStatus][action] - count);
}

// ─────────────────────────────────────
// Webhook idempotency (two-state key)
//   'processing' — claimed by an in-flight attempt, short TTL so a crashed
//                  attempt can't block the event for long.
//   'done'       — fully processed; kept 7 days (longer than any Razorpay
//                  retry window).
// ─────────────────────────────────────

const WEBHOOK_PROCESSING_TTL = 60; // seconds
const WEBHOOK_DONE_TTL = 7 * 24 * 60 * 60;

function webhookKey(eventId: string): string {
  return `webhook:razorpay:${eventId}`;
}

export type WebhookClaim = 'new' | 'processing' | 'done';

/**
 * Try to claim an event for processing. SET NX makes the claim atomic across
 * concurrent retries.
 *   'new'        → caller owns it: process, then markWebhookEventDone() on
 *                  success or releaseWebhookEvent() on failure.
 *   'processing' → another attempt is mid-flight: answer 5xx so Razorpay
 *                  retries later (do NOT ack — that attempt may still fail).
 *   'done'       → already processed: ack as a duplicate.
 */
export async function claimWebhookEvent(eventId: string): Promise<WebhookClaim> {
  const key = webhookKey(eventId);
  const res = await redis.set(key, 'processing', { nx: true, ex: WEBHOOK_PROCESSING_TTL });
  if (res === 'OK') return 'new';
  const state = await redis.get<string | number>(key);
  if (state === 'processing') return 'processing';
  if (state === null) {
    // The processing claim expired between SET and GET — try once more.
    const retry = await redis.set(key, 'processing', { nx: true, ex: WEBHOOK_PROCESSING_TTL });
    return retry === 'OK' ? 'new' : 'processing';
  }
  // 'done', or a legacy '1' written by the old single-state helper.
  return 'done';
}

/** Mark an event fully processed (call only after every write succeeded). */
export async function markWebhookEventDone(eventId: string): Promise<void> {
  try {
    await redis.set(webhookKey(eventId), 'done', { ex: WEBHOOK_DONE_TTL });
  } catch (err) {
    // Processing already succeeded; worst case the short 'processing' TTL
    // lapses and a retry re-applies the same (idempotent) writes.
    console.error('[redis] markWebhookEventDone failed:', err);
  }
}

/**
 * Undo claimWebhookEvent — call when processing failed so that Razorpay's
 * retry of the same event is processed instead of skipped. Only deletes a
 * 'processing' claim, never a 'done' marker.
 */
export async function releaseWebhookEvent(eventId: string): Promise<void> {
  try {
    await redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
      [webhookKey(eventId)],
      ['processing'],
    );
  } catch (err) {
    console.error('[redis] releaseWebhookEvent failed:', err);
  }
}

/**
 * Once-per-day guard for "Bana liya" logging. Returns true the FIRST time a
 * given user logs a given recipe on an IST calendar day, false on repeats.
 * SET NX + 36h TTL (covers the whole IST day whatever time it was set).
 */
export async function claimDailyCook(userUuid: string, recipeId: string): Promise<boolean> {
  const res = await redis.set(`cooked:${userUuid}:${recipeId}:${istDateString()}`, '1', {
    nx: true,
    ex: 36 * 60 * 60,
  });
  return res === 'OK';
}

/** Release the daily cook claim (when the DB insert failed, so a retry works). */
export async function releaseDailyCook(userUuid: string, recipeId: string): Promise<void> {
  try {
    await redis.del(`cooked:${userUuid}:${recipeId}:${istDateString()}`);
  } catch {
    // best effort
  }
}

/**
 * Brute-force lockout for the admin login. Increments a per-IP counter with a
 * rolling 15-minute window. Returns true when the IP is still allowed (under
 * the cap), false when it should be locked out. Call BEFORE checking the
 * password so wrong guesses are what accrue.
 */
export async function checkAdminLoginAllowed(ip: string): Promise<boolean> {
  const key = `adminlogin:${ip}`;
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, 15 * 60);
  }
  return count <= 5;
}

/** Clear the admin-login attempt counter for an IP (call on success). */
export async function resetAdminLoginAttempts(ip: string): Promise<void> {
  await redis.del(`adminlogin:${ip}`);
}

// ─────────────────────────────────────
// Chat session memory (ephemeral — Redis only, no Supabase)
// ─────────────────────────────────────

const CHAT_TTL = 10800; // 3 hours in seconds — refreshed on every message

function chatSessionKey(userId: string): string {
  return `chat:${userId}`;
}

/**
 * Load the current chat session from Redis.
 * Returns null if the session has expired or never existed.
 */
export async function getChatSession(userId: string): Promise<ChatSession | null> {
  try {
    // Upstash auto-deserialises JSON values on read, so `raw` is usually
    // already an object. JSON.parse on an object threw → caught → null, which
    // silently reset the chat memory on every message. Handle both shapes.
    const raw = await redis.get<ChatSession | string>(chatSessionKey(userId));
    if (!raw) return null;
    const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ChatSession;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.recent_messages)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Persist chat session to Redis with a 3-hour TTL (refreshed on every call).
 * Keeps the session alive while the user is actively cooking.
 */
export async function setChatSession(userId: string, session: ChatSession): Promise<void> {
  await redis.set(chatSessionKey(userId), JSON.stringify(session), { ex: CHAT_TTL });
}

/**
 * Delete the chat session (e.g. when user explicitly ends the conversation).
 */
export async function deleteChatSession(userId: string): Promise<void> {
  await redis.del(chatSessionKey(userId));
}

/**
 * Compress the conversation into a structured memory object and persist.
 * Called once recent_messages reaches COMPRESS_AT (see chat/message route) to
 * keep token count flat regardless of conversation length.
 * Stores compressed_memory + the last 5 messages (sliding window context).
 *
 * The previous compressed_memory is fed to the summariser and merged field by
 * field: anything the model returns as null/undefined/invalid keeps its old
 * value, so notes / oil_preference / family_size survive repeated compressions.
 * Throws only if the Redis write fails — the caller decides how to handle that.
 */
export async function compressAndUpdateSession(
  userId: string,
  fullMessages: OpenAI.Chat.ChatCompletionMessageParam[],
  previousMemory: ChatSession['compressed_memory'],
  userFamilySize?: number | null,
): Promise<void> {
  const validFamilySize = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 50;
  const nonEmptyString = (s: unknown): s is string =>
    typeof s === 'string' && s.trim().length > 0;

  // Seed from the previous memory; fall back to the user's real profile value.
  const baseMemory: ChatSession['compressed_memory'] = {
    ...previousMemory,
    family_size: validFamilySize(previousMemory?.family_size)
      ? previousMemory.family_size
      : validFamilySize(userFamilySize)
        ? userFamilySize
        : 4,
    current_recipe: previousMemory?.current_recipe ?? null,
    cooking_progress: previousMemory?.cooking_progress ?? '',
    notes: previousMemory?.notes ?? '',
  };

  const compressionPrompt: OpenAI.Chat.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content:
        'You are a cooking session summariser. Compress the conversation into a JSON object.',
    },
    {
      role: 'system',
      content: `Previous session memory (carry forward every fact that is still true; update only what the conversation below changes): ${JSON.stringify(baseMemory)}`,
    },
    ...fullMessages,
    {
      role: 'user',
      content: `Summarize this cooking conversation into a JSON object with these exact fields:
{
  "current_recipe": string (recipe name being cooked, or null),
  "family_size": number or null,
  "cooking_progress": string (where they are in the recipe steps),
  "oil_preference": string or null,
  "notes": string (key facts to remember from the previous memory AND this conversation, max 2 sentences)
}
Reply ONLY with valid JSON. Be concise — max 100 tokens total.`,
    },
  ];

  let compressedMemory: ChatSession['compressed_memory'] = baseMemory;

  try {
    const raw = await chatCompletion(compressionPrompt, SUMMARY_MODEL);
    // Tolerate a ```json fenced reply.
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      compressedMemory = {
        ...baseMemory,
        current_recipe: nonEmptyString(parsed.current_recipe)
          ? parsed.current_recipe
          : baseMemory.current_recipe,
        family_size: validFamilySize(parsed.family_size)
          ? parsed.family_size
          : baseMemory.family_size,
        cooking_progress: nonEmptyString(parsed.cooking_progress)
          ? parsed.cooking_progress
          : baseMemory.cooking_progress,
        notes: nonEmptyString(parsed.notes) ? parsed.notes : baseMemory.notes,
        ...(nonEmptyString(parsed.oil_preference)
          ? { oil_preference: parsed.oil_preference }
          : {}),
      };
    }
  } catch (err) {
    // Summary failed/unparseable — keep the previous memory unchanged.
    console.error('[compressAndUpdateSession] summary failed:', err instanceof Error ? err.message : err);
  }

  const recentMessages = fullMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-5)
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: typeof m.content === 'string' ? m.content : '',
    }));

  const session: ChatSession = {
    compressed_memory: compressedMemory,
    recent_messages: recentMessages,
  };

  await setChatSession(userId, session);
}
