import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { getChatSession, deleteChatSession, getRateLimitRemaining } from '@/lib/redis';
import { createServerClient } from '@/lib/supabase';
import { tierOf } from '@/lib/subscription';

/** Today's real remaining chat count (null if it can't be read right now). */
async function remainingFor(userId: string): Promise<number | null> {
  try {
    const supabase = createServerClient();
    const { data } = await supabase
      .from('users')
      .select('subscription_status, subscription_ends_at')
      .eq('clerk_user_id', userId)
      .maybeSingle<{ subscription_status: string; subscription_ends_at: string | null }>();
    return await getRateLimitRemaining(userId, 'chat', tierOf(data));
  } catch {
    return null;
  }
}

/**
 * GET /api/chat/session → { session, exists, remaining }
 * `remaining` = chat messages left today (from the Redis rate-limit counter).
 */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

  const [session, remaining] = await Promise.all([getChatSession(userId), remainingFor(userId)]);
  if (!session) return NextResponse.json({ session: null, exists: false, remaining });
  return NextResponse.json({ session, exists: true, remaining });
}

export async function DELETE() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

  await deleteChatSession(userId);
  return NextResponse.json({ cleared: true });
}
