import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { SEED_RECIPES } from './seed-recipes'

/** Fake supabase seeded with the global recipes plus an `rpc` stub for like counts. */
export function makeNutritionFake(
  tables: Record<string, Record<string, unknown>[]> = {},
  likeCounts: Record<string, number> = {}
) {
  const fake = makeFakeSupabase({
    tables: {
      recipes: SEED_RECIPES.map((r) => ({ ...r, owner_id: null, visibility: 'global' })),
      ...tables,
    },
  })
  const client = {
    ...(fake.client as object),
    rpc: async (name: string, args: { recipe_ids: string[] }) => {
      if (name === 'claim_nutrition_analysis') return (fake.client as { rpc: (n: string, a: unknown) => Promise<unknown> }).rpc(name, args)
      return {
      data: args.recipe_ids
        .filter((id) => likeCounts[id])
        .map((id) => ({ recipe_id: id, like_count: likeCounts[id] })),
      error: null,
    }
    },
  }
  return { ...fake, client: client as never }
}
