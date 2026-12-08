-- ─────────────────────────────────────────────────────────────────────────────
-- recipes_pending_cooks — who actually COOKED a pending AI recipe
--
-- STATUS: NOT APPLIED. Written 2026-12-07 (premium-upgrade Phase 1).
-- Idempotent (IF NOT EXISTS everywhere); safe to run repeatedly.
--
-- Why: /api/recipes/pending/[id]/cook used recipes_pending.shown_to_user_ids
-- as the "cooked-by" set. But /api/recipes/generate's segment dedup adds every
-- user it SHOWS the recipe to into that same array. Once cooked_count > 0,
-- any shown-but-not-yet-cooked user hits the "already cooked" branch, so
-- cooked_count can effectively never reach the promotion gate (>= 3 cooks,
-- 0 reports) — AI recipes almost never auto-promote.
--
-- Code that depends on it: src/app/api/recipes/pending/[id]/cook/route.ts
-- inserts (pending_id, user_id) here; the primary key makes "one cook per
-- user" atomic. If the table does not exist yet, the route falls back to the
-- old shown_to_user_ids logic, so nothing breaks before this is applied.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.recipes_pending_cooks (
  pending_id  UUID NOT NULL REFERENCES public.recipes_pending(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  cooked_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (pending_id, user_id)
);

COMMENT ON TABLE public.recipes_pending_cooks IS
  'One row per (pending AI recipe, user) cook. Source of truth for recipes_pending.cooked_count; separate from shown_to_user_ids (which also records users the recipe was merely shown to).';

CREATE INDEX IF NOT EXISTS recipes_pending_cooks_user_idx
  ON public.recipes_pending_cooks (user_id);

-- Same posture as the other user tables: RLS on, no public policies,
-- service role only.
ALTER TABLE public.recipes_pending_cooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recipes_pending_cooks FROM anon, authenticated;

-- No backfill: past cooks were only recorded in cooked_count, not per user.
-- Existing cooked_count values are kept as-is.
