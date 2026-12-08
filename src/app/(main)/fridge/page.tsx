import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import { createServerClient } from '@/lib/supabase';
import { getRateLimitRemaining } from '@/lib/redis';
import { tierOf } from '@/lib/subscription';
import FridgeClient from './FridgeClient';

export const metadata: Metadata = {
  title: 'Fridge Scan',
};

// Today's scans left, read without spending one — the same peek the
// /api/fridge/validate route does. null when it can't be read (no session,
// Redis or Supabase down); the client then shows no count instead of a
// made-up one.
async function scansRemaining(): Promise<number | null> {
  try {
    const { userId } = await auth();
    if (!userId) return null;
    const supabase = createServerClient();
    const { data: user } = await supabase
      .from('users')
      .select('subscription_status, subscription_ends_at')
      .eq('clerk_user_id', userId)
      .single();
    return await getRateLimitRemaining(userId, 'scan', tierOf(user));
  } catch {
    return null;
  }
}

export default async function FridgePage() {
  const remaining = await scansRemaining();
  return <FridgeClient initialRemaining={remaining} />;
}
