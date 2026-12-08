import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { createServerClient } from '@/lib/supabase';
import { isPaid as isPaidUser } from '@/lib/subscription';
import BachaHuaClient from './BachaHuaClient';

export default async function BachaHuaPage() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  const supabase = createServerClient();
  const { data: user } = await supabase
    .from('users')
    .select('subscription_status, subscription_ends_at, name')
    .eq('clerk_user_id', userId)
    .single();

  const isPaid = isPaidUser(
    user as { subscription_status?: string; subscription_ends_at?: string | null } | null,
  );

  return (
    <main>
      <BachaHuaClient isPaid={isPaid} />
    </main>
  );
}
