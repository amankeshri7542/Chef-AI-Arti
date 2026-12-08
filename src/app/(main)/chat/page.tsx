import { auth } from '@clerk/nextjs/server';
import { createServerClient } from '@/lib/supabase';
import { tierOf } from '@/lib/subscription';
import ChatWindow from '@/components/ChatWindow/ChatWindow';

export default async function ChatPage() {
  const { userId } = await auth();

  let subscriptionStatus: 'free' | 'paid' = 'free';
  if (userId) {
    const supabase = createServerClient();
    const { data } = await supabase
      .from('users')
      .select('subscription_status, subscription_ends_at')
      .eq('clerk_user_id', userId)
      .single<{ subscription_status: string; subscription_ends_at: string | null }>();
    subscriptionStatus = tierOf(data);
  }

  // Full-height inline chat; the floating popup stays on every other page.
  return <ChatWindow variant="inline" subscriptionStatus={subscriptionStatus} />;
}
