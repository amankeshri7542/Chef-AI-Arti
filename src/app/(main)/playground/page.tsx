import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Recipe } from '@/types/index';
import seed from '../../../../scripts/seed/recipes.json';
import RecipeDetailClient from '../recipe/[id]/RecipeDetailClient';
import HomeClient from '../home/HomeClient';
import KiranaClient from '../kirana/KiranaClient';

/**
 * Design playground: real screens fed with seed recipes, no database or login.
 * Exists only outside production so previews can be checked by eye.
 */
export const dynamic = 'force-dynamic';

type Seed = Omit<Recipe, 'id' | 'like_count' | 'saved_count' | 'reported_count' | 'reuse_count' | 'avg_rating' | 'rating_count' | 'embedding' | 'created_at' | 'updated_at'>;

function toRecipe(r: Seed, i: number): Recipe {
  const now = new Date().toISOString();
  return {
    ...r,
    id: `seed-${i}`,
    cooked_count: r.cooked_count ?? 0,
    like_count: 0,
    saved_count: 0,
    reported_count: 0,
    reuse_count: 0,
    avg_rating: 0,
    rating_count: 0,
    embedding: null,
    created_at: now,
    updated_at: now,
  } as Recipe;
}

const RECIPES: Recipe[] = (seed as unknown as Seed[]).map(toRecipe);

const VIEWS = ['home', 'recipe', 'kirana'] as const;
type View = (typeof VIEWS)[number];

export default async function Playground({
  searchParams,
}: {
  searchParams: Promise<{ v?: string; r?: string }>;
}) {
  if (process.env.VERCEL_ENV === 'production') notFound();
  const sp = await searchParams;
  const view: View = (VIEWS as readonly string[]).includes(sp.v ?? '') ? (sp.v as View) : 'recipe';
  const recipe =
    RECIPES.find((r) => r.name_hinglish.toLowerCase() === (sp.r ?? 'rajma').toLowerCase()) ?? RECIPES[0];

  return (
    <>
      <nav className="flex gap-2 overflow-x-auto px-4 pt-3 text-xs" aria-label="Playground screens">
        {VIEWS.map((v) => (
          <Link
            key={v}
            href={`/playground?v=${v}`}
            className={`rounded-full border px-3 py-2 ${v === view ? 'bg-[var(--text)] text-white' : ''}`}
          >
            {v}
          </Link>
        ))}
      </nav>
      {view === 'recipe' && (
        <RecipeDetailClient
          recipe={recipe}
          isAuthenticated={false}
          user={{ family_size: 4, subscription_status: 'free', preferred_unit: 'desi', is_vrat_mode: false }}
        />
      )}
      {view === 'home' && (
        <HomeClient
          initialRecipes={RECIPES.filter((r) => r.diet_type === 'veg').slice(0, 20)}
          userName="Aman"
          subscriptionStatus="free"
          initialIsVrat={false}
          isAuthenticated={false}
          dietType="veg"
          cookedCount={3}
        />
      )}
      {view === 'kirana' && <KiranaClient />}
    </>
  );
}
