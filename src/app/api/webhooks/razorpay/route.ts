import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { claimWebhookEvent, markWebhookEventDone, releaseWebhookEvent } from '@/lib/redis';

// This route is intentionally public — no Clerk auth.
// It's in the public routes list in proxy.ts.
//
// Contract with Razorpay: any non-2xx makes Razorpay retry the event. So we
// return 200 only when the event was fully processed (or is deliberately
// ignored), and 500 — after releasing the idempotency claim — when any DB
// write failed, so the retry actually gets processed. A retry that arrives
// while an earlier attempt is still mid-flight gets 409 (not a 200
// "duplicate"), so the event isn't lost if that earlier attempt then fails.

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

type RazorpayEvent = {
  event: string;
  payload?: {
    subscription?: {
      entity?: {
        id?: string;
        /** Unix seconds — end of the current billing cycle. */
        current_end?: number | null;
        current_start?: number | null;
        notes?: { user_id?: string; clerk_user_id?: string };
      };
    };
    payment?: {
      entity?: {
        amount?: number;
      };
    };
  };
};

type DbResult = { error: { message: string; code?: string } | null };
type DbRowsResult = DbResult & { data: { id: string }[] | null };

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/** ISO string from Razorpay unix-seconds, or null if absent/invalid. */
function fromUnix(sec: number | null | undefined): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString();
}

/** Throw on a Supabase error so the whole event is retried. */
function check(label: string, res: DbResult): void {
  if (res.error) throw new Error(`${label}: ${res.error.message}`);
}

export async function POST(req: NextRequest) {
  // 1. Signature verification — must do this first
  const signature = req.headers.get('x-razorpay-signature') ?? '';
  const body = await req.text();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('[razorpay-webhook] RAZORPAY_WEBHOOK_SECRET not set');
    return NextResponse.json({ error: 'Not configured' }, { status: 500 });
  }
  const expectedSig = crypto.createHmac('sha256', secret).update(body).digest('hex');

  // Constant-time compare (length-checked first — timingSafeEqual throws on
  // unequal lengths).
  if (!signature || !safeEqualHex(signature, expectedSig)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // 2. Idempotency — a captured-and-replayed valid payload (or a legitimate
  // Razorpay retry) must not re-extend subscription_ends_at or re-run inserts.
  // Dedup on the event id; fall back to the signature when the header is absent.
  const eventId = req.headers.get('x-razorpay-event-id') ?? expectedSig;
  // Two-state claim: 'processing' (short TTL) while we work, 'done' (7 days)
  // only after success.
  const claim = await claimWebhookEvent(eventId);
  if (claim === 'done') {
    return NextResponse.json({ received: true, duplicate: true });
  }
  if (claim === 'processing') {
    // Another attempt is still working on it — ask Razorpay to retry later.
    return NextResponse.json({ error: 'Event in progress' }, { status: 409 });
  }

  let eventName = 'unknown';
  try {
    const event = JSON.parse(body) as RazorpayEvent;
    eventName = event.event;

    const sub = event.payload?.subscription?.entity;
    if (!sub?.id) {
      // Not a subscription event — nothing to do. Acknowledge so Razorpay
      // stops resending it.
      console.warn('[razorpay-webhook] event without subscription entity:', eventName);
      await markWebhookEventDone(eventId);
      return NextResponse.json({ received: true, ignored: true });
    }

    const subId = sub.id;
    const userId = sub.notes?.user_id;
    // Prefer Razorpay's own billing-cycle end; fall back to +30 days.
    const cycleEnd =
      fromUnix(sub.current_end) ?? new Date(Date.now() + THIRTY_DAYS_MS).toISOString();

    const supabase = createServerClient();

    /**
     * Set subscriptions.status. 'completed'/'halted' are new values — if the
     * live table turns out to have a CHECK constraint limited to
     * active/cancelled/expired (23514), store the closest legacy value rather
     * than failing the event forever.
     */
    const setSubStatus = async (status: string, legacy: string): Promise<void> => {
      let res: DbRowsResult = await supabase
        .from('subscriptions')
        .update({ status })
        .eq('razorpay_sub_id', subId)
        .select('id');
      if (res.error?.code === '23514' && status !== legacy) {
        res = await supabase
          .from('subscriptions')
          .update({ status: legacy })
          .eq('razorpay_sub_id', subId)
          .select('id');
        check(`subscription status ${legacy}`, res);
      } else {
        check(`subscription status ${status}`, res);
      }
      if (!res.data || res.data.length === 0) {
        console.warn(
          `[razorpay-webhook] ${eventName}: no subscriptions row matched razorpay_sub_id`,
          subId,
        );
      }
    };

    /**
     * Update the user who owns this subscription. Matches on
     * users.razorpay_sub_id first; if no row matched (e.g. the activation
     * webhook never linked it) and the payload's notes carry our users.id —
     * the same field subscription.activated uses — fall back to that user,
     * but only when they have no sub linked yet (so an old subscription's
     * event can't clobber a user who has since moved to a new sub). The
     * fallback also links razorpay_sub_id so later events match directly.
     */
    const updateUserForSub = async (
      label: string,
      values: Record<string, string | null>,
    ): Promise<void> => {
      const bySub: DbRowsResult = await supabase
        .from('users')
        .update(values)
        .eq('razorpay_sub_id', subId)
        .select('id');
      check(label, bySub);
      if (bySub.data && bySub.data.length > 0) return;

      if (userId) {
        const byNotes: DbRowsResult = await supabase
          .from('users')
          .update({ ...values, razorpay_sub_id: subId })
          .eq('id', userId)
          .is('razorpay_sub_id', null)
          .select('id');
        check(`${label} (notes.user_id fallback)`, byNotes);
        if (byNotes.data && byNotes.data.length > 0) {
          console.warn(
            `[razorpay-webhook] ${eventName}: matched user via notes.user_id, linked sub`,
            subId,
          );
          return;
        }
      }

      console.error(
        `[razorpay-webhook] ${eventName}: no user matched razorpay_sub_id`,
        subId,
        userId ? `(notes.user_id ${userId} also did not match)` : '(no notes.user_id in payload)',
      );
    };

    switch (eventName) {
      case 'subscription.activated': {
        const updateQuery = supabase.from('users').update({
          subscription_status: 'paid',
          subscription_ends_at: cycleEnd,
          razorpay_sub_id: subId,
        });

        check(
          'activate user',
          userId
            ? await updateQuery.eq('id', userId)
            : await updateQuery.eq('razorpay_sub_id', subId),
        );

        // Subscription record — upsert on the unique razorpay_sub_id so a
        // retried activation doesn't trip the unique constraint.
        if (userId) {
          check(
            'upsert subscription',
            await supabase.from('subscriptions').upsert(
              {
                user_id: userId,
                razorpay_sub_id: subId,
                plan: 'monthly',
                amount_paise: 15000,
                status: 'active',
                starts_at: fromUnix(sub.current_start) ?? new Date().toISOString(),
                ends_at: cycleEnd,
              },
              { onConflict: 'razorpay_sub_id' },
            ),
          );
        }
        break;
      }

      case 'subscription.charged': {
        // Renewal — extend to the new cycle end and make sure the user is
        // paid (a successful charge after 'halted' recovers the subscription).
        await updateUserForSub('extend user', {
          subscription_status: 'paid',
          subscription_ends_at: cycleEnd,
        });
        check(
          'extend subscription',
          await supabase
            .from('subscriptions')
            .update({ status: 'active', ends_at: cycleEnd })
            .eq('razorpay_sub_id', subId),
        );
        break;
      }

      case 'subscription.cancelled': {
        // Keep the user paid until ends_at — isPaid() flips them to free
        // once that date passes.
        await setSubStatus('cancelled', 'cancelled');
        break;
      }

      case 'subscription.completed': {
        // All billing cycles done. User stays paid until the period they paid
        // for ends (isPaid() handles the cutover via subscription_ends_at).
        await setSubStatus('completed', 'cancelled');
        if (fromUnix(sub.current_end)) {
          await updateUserForSub('complete user ends_at', { subscription_ends_at: cycleEnd });
        }
        break;
      }

      case 'subscription.halted': {
        // Renewal payments failed repeatedly and Razorpay stopped retrying.
        // Drop to free now; a later subscription.charged restores paid.
        await updateUserForSub('halt user', { subscription_status: 'free' });
        await setSubStatus('halted', 'expired');
        break;
      }

      case 'subscription.expired': {
        await updateUserForSub('expire user', {
          subscription_status: 'free',
          subscription_ends_at: null,
        });
        await setSubStatus('expired', 'expired');
        break;
      }

      default:
        // Unknown event — acknowledge so Razorpay doesn't retry
        break;
    }
  } catch (err) {
    console.error('[razorpay-webhook] Error processing event:', eventName, err);
    // Let Razorpay's retry through the idempotency gate, and ask for one.
    await releaseWebhookEvent(eventId);
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
  }

  // Only now is the event truly handled — keep it as 'done' for 7 days.
  await markWebhookEventDone(eventId);
  return NextResponse.json({ received: true });
}
