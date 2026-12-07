import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { generateThumbnail, youtubeThumbnailUrl } from '@/lib/thumbnail';
import { getEmbedding } from '@/lib/openai';
import { resolvePromotedDiet } from '@/lib/promote';
import { buildRecipeEmbeddingText } from '@/app/api/admin/_lib/embedding';
import type { RecipePending } from '@/types/index';
import type { GeneratedRecipe } from '@/lib/generate-recipe';

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // 1. Auth
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Login karein pehle' }, { status: 401 });
  }

  const supabase = createServerClient();

  // 2. Resolve internal user UUID
  const { data: user } = await supabase
    .from('users')
    .select('id')
    .eq('clerk_user_id', userId)
    .single<{ id: string }>();

  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  // 3. Fetch pending row
  const { data: row } = await supabase
    .from('recipes_pending')
    .select(
      'id, requested_by, segment_key, generated_recipe, status, cooked_count, reported_count, shown_to_user_ids, youtube_video_id, youtube_video_url, youtube_channel_name',
    )
    .eq('id', id)
    .single<
      Pick<
        RecipePending,
        | 'id'
        | 'requested_by'
        | 'generated_recipe'
        | 'status'
        | 'cooked_count'
        | 'reported_count'
        | 'shown_to_user_ids'
        | 'youtube_video_id'
        | 'youtube_video_url'
        | 'youtube_channel_name'
      > & { segment_key: string | null }
    >();

  if (!row) {
    return NextResponse.json({ error: 'Recipe nahi mili' }, { status: 404 });
  }

  // Already promoted/rejected — nothing more to count.
  if (row.status !== 'pending') {
    return NextResponse.json({ alreadyCooked: true, promoted: false, cooksNeeded: 0 });
  }

  // ── COOK GUARD ───────────────────────────────────────────────
  // Preferred: recipes_pending_cooks (scripts/migrations/20261207_pending_cooks.sql)
  // — its (pending_id, user_id) primary key makes "one cook per user" atomic
  // and is independent of shown_to_user_ids (which generate's dedup also
  // fills with users who were merely SHOWN the recipe, which blocked them
  // from ever counting a cook).
  const ids = row.shown_to_user_ids ?? [];
  const inSet = ids.includes(user.id);
  let recordedInTable = false;

  const { error: cookInsErr } = await supabase
    .from('recipes_pending_cooks')
    .insert({ pending_id: id, user_id: user.id });

  if (!cookInsErr) {
    recordedInTable = true;
  } else if (cookInsErr.code === '23505') {
    // Unique violation — this user already cooked it.
    return NextResponse.json({
      alreadyCooked: true,
      promoted: false,
      cooksNeeded: Math.max(0, 3 - row.cooked_count),
    });
  } else {
    // Table not migrated yet (or unavailable) — legacy guard on
    // shown_to_user_ids. At creation the requester is pre-seeded into it
    // BUT cooked_count starts at 0:
    //   a) user NOT in set                 → add + increment.
    //   b) user IN set && cooked_count==0  → requester's seeded-but-uncounted
    //                                         first cook → increment, no re-add.
    //   c) user IN set && cooked_count>0   → treated as already cooked.
    if (inSet && row.cooked_count > 0) {
      return NextResponse.json({
        alreadyCooked: true,
        promoted: false,
        cooksNeeded: Math.max(0, 3 - row.cooked_count),
      });
    }
  }

  // NOTE: We intentionally do NOT insert into cooking_history here.
  // cooking_history.recipe_id is a FK to recipes(id); a pending id is not a
  // real recipes row, so inserting would violate the FK. Cooking of pending
  // recipes is tracked purely via recipes_pending.cooked_count / shown_to_user_ids
  // (and recipes_pending_cooks once migrated).

  // 6. Count the cook. Two concurrent cooks must not both read N and write N+1.
  let newCookedCount: number;

  if (recordedInTable) {
    // Table mode: the per-user rows are the source of truth, so COUNT them
    // (each concurrent request sees its own insert, so the count is exact).
    // Cooks from before the migration only live in cooked_count, so never go
    // below the value we read + this cook.
    const { count, error: countErr } = await supabase
      .from('recipes_pending_cooks')
      .select('user_id', { count: 'exact', head: true })
      .eq('pending_id', id);

    newCookedCount = Math.max(row.cooked_count + 1, countErr ? 0 : (count ?? 0));

    // Monotonic write: only raise cooked_count, never lower it, so a slower
    // request with a smaller count can't overwrite a faster one's value.
    const { error: updErr } = await supabase
      .from('recipes_pending')
      .update({ cooked_count: newCookedCount })
      .eq('id', id)
      .lt('cooked_count', newCookedCount);

    if (updErr) {
      // Undo the per-user record so a retry can count this cook.
      await supabase
        .from('recipes_pending_cooks')
        .delete()
        .eq('pending_id', id)
        .eq('user_id', user.id);
      return NextResponse.json({ error: 'Kuch gadbad ho gayi' }, { status: 500 });
    }

    // Keep shown_to_user_ids in step (visibility only — best effort).
    if (!inSet) {
      const { error: shownErr } = await supabase
        .from('recipes_pending')
        .update({ shown_to_user_ids: [...ids, user.id] })
        .eq('id', id);
      if (shownErr) console.error('[pending/cook] shown_to_user_ids update failed:', shownErr.message);
    }
  } else {
    // Legacy mode (table not migrated): optimistic compare-and-set on
    // cooked_count — the update only applies if nobody changed it since we
    // read it; on a conflict re-read and retry a few times.
    let current: Pick<RecipePending, 'cooked_count' | 'shown_to_user_ids' | 'status'> = {
      cooked_count: row.cooked_count,
      shown_to_user_ids: ids,
      status: row.status,
    };
    let applied = false;
    newCookedCount = current.cooked_count + 1;

    for (let attempt = 0; attempt < 3 && !applied; attempt++) {
      const curIds = current.shown_to_user_ids ?? [];
      const curInSet = curIds.includes(user.id);
      if (current.status !== 'pending' || (curInSet && current.cooked_count > 0)) {
        return NextResponse.json({
          alreadyCooked: true,
          promoted: false,
          cooksNeeded: Math.max(0, 3 - current.cooked_count),
        });
      }

      newCookedCount = current.cooked_count + 1;
      const { data: updRows, error: updErr } = await supabase
        .from('recipes_pending')
        .update({
          cooked_count: newCookedCount,
          shown_to_user_ids: curInSet ? curIds : [...curIds, user.id],
        })
        .eq('id', id)
        .eq('cooked_count', current.cooked_count)
        .select('id');

      if (updErr) {
        return NextResponse.json({ error: 'Kuch gadbad ho gayi' }, { status: 500 });
      }
      if (updRows && updRows.length > 0) {
        applied = true;
        break;
      }

      // Lost the race — re-read and try again.
      const { data: fresh } = await supabase
        .from('recipes_pending')
        .select('cooked_count, shown_to_user_ids, status')
        .eq('id', id)
        .single<Pick<RecipePending, 'cooked_count' | 'shown_to_user_ids' | 'status'>>();
      if (!fresh) {
        return NextResponse.json({ error: 'Recipe nahi mili' }, { status: 404 });
      }
      current = fresh;
    }

    if (!applied) {
      return NextResponse.json(
        { error: 'Abhi bahut log ek saath bana rahe hain — thodi der mein phir try karein' },
        { status: 409 },
      );
    }
  }

  // 7. Promotion check: 3+ cooks AND zero reports.
  if (newCookedCount >= 3 && row.reported_count === 0) {
    // Claim the promotion atomically BEFORE inserting into recipes: only the
    // request whose conditional update flips status pending→promoted inserts
    // the canonical row, so concurrent cooks can't create duplicates.
    const { data: claimed, error: claimErr } = await supabase
      .from('recipes_pending')
      .update({ status: 'promoted', promoted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', 'pending')
      .eq('reported_count', 0)
      .select('id');

    if (claimErr) {
      console.error('[pending/cook] promotion claim failed:', claimErr.message);
    }

    if (!claimErr && claimed && claimed.length > 0) {
      const gen = row.generated_recipe as Partial<GeneratedRecipe>;
      const dietType = await resolvePromotedDiet(supabase, row);

      // Embed on promotion (same as admin approve) so the recipe is reachable by
      // vector search, not just by name. Best-effort: a failed embedding still
      // promotes — direct name/tag search finds it.
      let embeddingFields: { embedding_text?: string; embedding?: number[] } = {};
      if (gen.name_hinglish) {
        try {
          const embeddingText = buildRecipeEmbeddingText({
            name_hinglish: gen.name_hinglish,
            description: gen.description ?? '',
            ingredients: gen.ingredients ?? [],
            vibes: gen.vibes ?? [],
            tags: gen.tags ?? [],
            category: 'sabzi',
            region_origin: 'pan-north-indian',
            is_vrat_friendly: gen.is_vrat_friendly === true,
          });
          embeddingFields = {
            embedding_text: embeddingText,
            embedding: await getEmbedding(embeddingText),
          };
        } catch (err) {
          console.error('[pending/cook] embedding failed on promotion:', err);
        }
      }

      const { data: promoted, error: promoteErr } = await supabase
        .from('recipes')
        .insert({
          name_hinglish: gen.name_hinglish,
          description: gen.description ?? '',
          ingredients: gen.ingredients ?? [],
          steps: gen.steps ?? [],
          cook_time_minutes: gen.cook_time_minutes ?? 0,
          vibes: gen.vibes ?? [],
          tags: gen.tags ?? [],
          // Promoted recipes become real library entries. Schema forbids source='ai'
          // (TS RecipeSource = 'curated' | 'user'); 'curated' also makes them visible
          // to /surprise and the empty-state fallback, which filter source='curated'.
          source: 'curated',
          // YouTube video frame as instant placeholder; replaced by AI art below.
          thumbnail_url: row.youtube_video_id ? youtubeThumbnailUrl(row.youtube_video_id) : null,
          thumbnail_source: row.youtube_video_id ? 'youtube-temp' : 'none',
          category: 'sabzi', // safe default — generated recipes lack category
          diet_type: dietType,
          is_vrat_friendly: gen.is_vrat_friendly === true,
          ...embeddingFields,
          youtube_video_id: row.youtube_video_id ?? null,
          youtube_video_url: row.youtube_video_url ?? null,
          youtube_channel_name: row.youtube_channel_name ?? null,
        })
        .select('id')
        .single<{ id: string }>();

      if (!promoteErr && promoted) {
        const { error: linkErr } = await supabase
          .from('recipes_pending')
          .update({ promoted_recipe_id: promoted.id })
          .eq('id', id);
        if (linkErr) {
          console.error('[pending/cook] setting promoted_recipe_id failed:', linkErr.message);
        }

        // Best-effort AI thumbnail — promotion already succeeded; failures
        // just leave the YouTube placeholder in place.
        try {
          const thumbnailUrl = await generateThumbnail(promoted.id, gen.name_hinglish ?? '');
          if (thumbnailUrl) {
            await supabase
              .from('recipes')
              .update({ thumbnail_url: thumbnailUrl, thumbnail_source: 'ai' })
              .eq('id', promoted.id);
          }
        } catch {
          console.error('[thumbnail] generation failed for', gen.name_hinglish);
        }

        return NextResponse.json({ promoted: true, recipeId: promoted.id });
      }

      // Insert failed — give the claim back so a later cook (or admin) can
      // promote it. Fall through and just report progress.
      console.error('[pending/cook] promotion insert failed:', promoteErr?.message);
      const { error: revertErr } = await supabase
        .from('recipes_pending')
        .update({ status: 'pending', promoted_at: null })
        .eq('id', id)
        .eq('status', 'promoted')
        .is('promoted_recipe_id', null);
      if (revertErr) {
        console.error('[pending/cook] reverting promotion claim failed:', revertErr.message);
      }
    }
  }

  return NextResponse.json({
    promoted: false,
    cooksNeeded: Math.max(0, 3 - newCookedCount),
  });
}
