import { NextRequest, NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { createServerClient } from '@/lib/supabase';
import { sendPushToUser } from '@/lib/push';

// POST — bulk push to All / Free / Paid users who have push subscriptions.
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { title, body, target } = (await req.json().catch(() => ({}))) as {
    title?: string;
    body?: string;
    target?: 'all' | 'free' | 'paid';
  };

  if (!title?.trim() || !body?.trim()) {
    return NextResponse.json({ error: 'title and body required' }, { status: 400 });
  }
  if (title.length > 50 || body.length > 200) {
    return NextResponse.json({ error: 'title max 50, body max 200 chars' }, { status: 400 });
  }
  const tgt = target === 'free' || target === 'paid' ? target : 'all';

  const supabase = createServerClient();

  // Users who actually have a push subscription
  const { data: subs } = await supabase
    .from('push_subscriptions')
    .select('user_id');
  const subscribedIds = [...new Set((subs ?? []).map((s) => s.user_id as string))];

  if (subscribedIds.length === 0) {
    return NextResponse.json({ sent: 0, note: 'No push subscriptions' });
  }

  let query = supabase.from('users').select('id').in('id', subscribedIds);
  // Mirror isPaid() in lib/subscription.ts: paid = status 'paid' AND
  // subscription_ends_at not yet passed (NULL = no end date). Free is the
  // exact complement, so a lapsed 'paid' user lands in Free, not nowhere.
  const nowIso = new Date().toISOString();
  if (tgt === 'paid') {
    query = query
      .eq('subscription_status', 'paid')
      .or(`subscription_ends_at.is.null,subscription_ends_at.gt.${nowIso}`);
  } else if (tgt === 'free') {
    query = query.or(
      `subscription_status.is.null,subscription_status.neq.paid,subscription_ends_at.lte.${nowIso}`,
    );
  }
  const { data: users } = await query;

  let sent = 0;
  for (const u of users ?? []) {
    try {
      const delivered = await sendPushToUser(u.id as string, {
        title: title.trim(),
        body: body.trim(),
        url: '/home',
      });
      if (delivered > 0) sent += 1;
    } catch (err) {
      console.error('[admin-push] send failed for user', u.id, (err as Error).message);
    }
  }

  await supabase.from('push_logs').insert({
    title: title.trim(),
    body: body.trim(),
    target: tgt,
    sent_count: sent,
    sent_at: new Date().toISOString(),
  });

  return NextResponse.json({ sent });
}
