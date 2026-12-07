import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { claimWebhookEvent, releaseWebhookEvent } from '@/lib/redis';

// This route is intentionally public — no Clerk auth.
// It's in the public routes list in proxy.ts.
//
// Contract with Razorpay: any non-2xx makes Razorpay retry the event. So we
// return 200 only when the event was fully processed (or is deliberately
// ignored), and 500 — after releasing the idempotency claim — when any DB
// write failed, so the retry actually gets processed.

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
  const isNew = await claimWebhookEvent(eventId);
  if (!isNew) {
    return NextResponse.json({ received: true, duplicate: true });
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
      const res: DbResult = await supabase
        .from('subscriptions')
        .update({ status })
        .eq('razorpay_sub_id', subId);
      if (res.error?.code === '23514' && status !== legacy) {
        check(
          `subscription status ${legacy}`,
          await supabase.from('subscriptions').update({ status: legacy }).eq('razorpay_sub_id', subId),
        );
        return;
      }
      check(`subscription status ${status}`, res);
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
        check(
          'extend user',
          await supabase
            .from('users')
            .update({ subscription_status: 'paid', subscription_ends_at: cycleEnd })
            .eq('razorpay_sub_id', subId),
        );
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
          check(
            'complete user ends_at',
            await supabase
              .from('users')
              .update({ subscription_ends_at: cycleEnd })
              .eq('razorpay_sub_id', subId),
          );
        }
        break;
      }

      case 'subscription.halted': {
        // Renewal payments failed repeatedly and Razorpay stopped retrying.
        // Drop to free now; a later subscription.charged restores paid.
        check(
          'halt user',
          await supabase
            .from('users')
            .update({ subscription_status: 'free' })
            .eq('razorpay_sub_id', subId),
        );
        await setSubStatus('halted', 'expired');
        break;
      }

      case 'subscription.expired': {
        check(
          'expire user',
          await supabase
            .from('users')
            .update({ subscription_status: 'free', subscription_ends_at: null })
            .eq('razorpay_sub_id', subId),
        );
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

  return NextResponse.json({ received: true });
}
