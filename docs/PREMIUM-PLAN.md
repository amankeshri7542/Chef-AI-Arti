# Chef Arti — Premium Upgrade Plan (Dec 2026)

Branch: `premium-upgrade`. Nothing here is merged or deployed, and no migration is
applied to the live database. SQL files in `scripts/migrations/` are written for
Aman to review and run.

## Why
A code review (Dec 7) found that the app looks good on the surface but has trust
bugs under it: paid status never expires, Jain/vegan users can be shown meat, chat
memory silently resets every message, and the offline cache can show one user's
chat to the next person on a shared phone. Cooking mode is a highlighted list, not
a real kitchen tool. Premium starts with "it never lies to you", then "it feels
made for my kitchen".

## Phase 1 — Trust and correctness (code-only)
1. `isPaid()` helper: `subscription_status='paid'` AND (`subscription_ends_at` is null
   OR in the future). Null stays paid so admin-granted users keep access. Used by every gate.
2. Razorpay webhook: handle `halted` / `completed`, take `ends_at` from
   `entity.current_end`, check Supabase errors, release the idempotency claim and
   return 500 on failure so Razorpay retries, timing-safe signature compare.
   Pricing and plan settings untouched.
3. One `dietAllowList()` used by search, browse, thali, surprise, home, recommendations,
   onboarding/done. Jain/vegan map to veg rows; eggetarian to veg+egg.
4. Promoted AI recipes get a real diet: generator returns `diet_type`; fallback is the
   requester's segment diet (never hard-coded `veg`). Always send a diet line to the model.
5. Service worker: authenticated `/api/*` and app pages are NetworkOnly; caches cleared on sign-out.
6. Chat memory: handle Upstash auto-deserialisation (session was reset every message).
7. Generate dedup ignores rejected/reported pending rows.
8. Region: one `regionOriginsFor()` / `normalizeRegion()` (`any` = no preference) used by
   rag, home, recommendations, segment key, bacha-hua.
9. Search: drop stopwords and 1-2 letter tokens, fetch 40 then trigram re-rank; free
   quota charged only when the paid embedding/vector path runs.
10. `cooking_history` filters use `users.id`, not the Clerk id (7-day repeat penalty was dead).
11. `cooked` endpoint: once per user/recipe/day guard; errors checked.
12. Quota given back when the AI call itself fails.

## Phase 2 — Cook Mode (the flagship)
Full-screen, one step per screen, big type, swipe or thumb-zone buttons, screen wake
lock, per-step countdown timers (from `time_minutes` or parsed "10 minute"), a
pressure-cooker **seeti counter**, ingredient check-off, auto read-aloud, resume where
you left off, and a celebration on "Bana liya". Works for AI (pending) recipes too.

## Phase 3 — Design system and polish
One token layer, real font weights (Poppins 700, Playfair italic), a shared accessible
`<Sheet>`, Hinglish copy sweep, label maps for spice/region, dead component removal,
skeletons that match real cards, contrast and 48px fixes, honest optimistic UI
(roll back + toast on failure), read-aloud stops on leaving a page.

## Phase 4 — Features that bring her back
- Gentle weekly cooking streak ("Is hafte 4 din banaya") — no guilt messages.
- Kirana list: add a recipe's samagri, grouped sabzi / kirana / doodh, share on WhatsApp.
- Search that survives back navigation (`?q=` in URL) + recent searches.
- Aaj ki Thali keeps the same dishes after reload, with per-meal "badlo".
- `/chat` becomes a real chat with tappable prompts.
- Fridge: photo preview and the real scans-left count.

## Needs a migration (written, not applied)
- `match_recipes` taking a list of diets (vector search for vegan/jain/non-veg users).
- Pending-recipe cook tracking table so AI recipes can actually auto-promote.

## Not verified
No real phone testing from this environment. Payment flow untested end to end.
