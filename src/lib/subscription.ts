// Single source of truth for "is this user on the paid tier right now?".
//
// `subscription_status = 'paid'` alone is not enough: a halted/expired
// Razorpay subscription whose webhook was missed would keep the user paid
// forever. So we also honour `subscription_ends_at`:
//   - null  → stays paid (admin-granted users have no end date)
//   - future → paid
//   - past   → treated as free
//
// Server-only in practice (callers read the users row with createServerClient),
// but this file itself has no server imports so it is safe anywhere.

import type { SubscriptionStatus } from '@/types/index';

export interface SubscriptionFields {
  subscription_status?: string | null;
  subscription_ends_at?: string | null;
}

export function isPaid(u: SubscriptionFields | null | undefined): boolean {
  if (!u || u.subscription_status !== 'paid') return false;
  if (!u.subscription_ends_at) return true;
  const ends = new Date(u.subscription_ends_at).getTime();
  // Unparseable date → don't lock a paying user out on bad data.
  if (Number.isNaN(ends)) return true;
  return ends > Date.now();
}

/** Tier string for rate limits / UI props. */
export function tierOf(u: SubscriptionFields | null | undefined): SubscriptionStatus {
  return isPaid(u) ? 'paid' : 'free';
}
