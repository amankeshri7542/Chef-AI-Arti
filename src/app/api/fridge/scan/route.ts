import { auth } from '@clerk/nextjs/server';
import * as Sentry from '@sentry/nextjs';
import { NextRequest, NextResponse } from 'next/server';
import { extractIngredients } from '@/lib/openai';
import { checkRateLimit, getRateLimitRemaining, refundRateLimit, RATE_LIMITS } from '@/lib/redis';
import { tierOf } from '@/lib/subscription';
import { createServerClient } from '@/lib/supabase';
import type { IngredientChip } from '@/types/index';

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

  // Whole-route guard: Supabase/Redis client failures before the scan call
  // must also return a Hinglish 500, not crash unhandled.
  try {
    const supabase = createServerClient();
    const { data: user } = await supabase
      .from('users')
      .select('subscription_status, subscription_ends_at')
      .eq('clerk_user_id', userId)
      .single();
    const subStatus = tierOf(user);

    // Parse the body BEFORE spending a scan token, so a bad request is free.
    const { imageBase64 }: { imageBase64: string } = await req.json();
    if (typeof imageBase64 !== 'string' || imageBase64.length === 0) {
      return NextResponse.json({ error: 'Photo nahi mili. Dobara bhejiye 📸' }, { status: 400 });
    }

    // checkRateLimit increments the counter — this is the one call that consumes a scan token
    const allowed = await checkRateLimit(userId, 'scan', subStatus);
    if (!allowed) {
      const limit = RATE_LIMITS[subStatus].scan;
      return NextResponse.json(
        { error: `Aaj ${limit} scans ho gaye! Kal phir aana 📸`, hinglish: true },
        { status: 429 },
      );
    }

    let raw: Array<{ name: string; confidence: number }>;
    try {
      raw = await extractIngredients(imageBase64, { throwOnError: true });
    } catch (err) {
      // The vision call itself failed — give the scan back.
      Sentry.captureException(err);
      await refundRateLimit(userId, 'scan');
      return NextResponse.json(
        { error: 'Photo abhi padh nahi paaye. Thodi der mein dobara try karein 📸', hinglish: true },
        { status: 502 },
      );
    }
    console.log('[fridge/scan] extracted:', raw.length, 'ingredients');

    const chips: IngredientChip[] = raw.map((item) => ({
      name: item.name,
      confidence: item.confidence,
      user_added: false,
      removed: false,
    }));

    const remaining = await getRateLimitRemaining(userId, 'scan', subStatus);

    return NextResponse.json({ chips, remaining, total: chips.length });
  } catch (error) {
    Sentry.captureException(error);
    console.error('[fridge/scan]', error);
    return NextResponse.json({ error: 'Kuch gadbad ho gayi 😅' }, { status: 500 });
  }
}
