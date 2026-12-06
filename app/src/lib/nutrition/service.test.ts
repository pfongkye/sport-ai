import { describe, it, expect } from 'vitest'
import { makeNutritionFake } from './__fixtures__'
import { SEED_RECIPES } from './seed-recipes'
import {
  favoriteRecipes,
  fuelingContext,
  likeRecipe,
  logSuggestions,
  missingIngredients,
  parsePreferences,
  recommendForDay,
  savePreferences,
  skipRecipe,
  unlikeRecipe,
} from './service'

const DATE = '2025-06-02'
const longRun = { user_id: 'u1', scheduled_date: DATE, sport_type: 'run', session_type: 'long run', target_duration_s: 6000, status: 'pending' }

describe('fuelingContext', () => {
  it('classifies the day from planned sessions and builds slot targets', async () => {
    const { client } = makeNutritionFake({ planned_sessions: [longRun] })
    const f = await fuelingContext(client, 'u1', null, DATE)
    expect(f.dayType).toBe('long')
    expect(f.slots.map((s) => s.slot)).toEqual(['pre', 'during', 'post', 'main'])
  })
  it('falls back to rest with no sessions', async () => {
    const { client } = makeNutritionFake()
    expect((await fuelingContext(client, 'u1', null, DATE)).dayType).toBe('rest')
  })
})

describe('recommendForDay', () => {
  it('returns one card per slot, in the right slot', async () => {
    const { client } = makeNutritionFake({ planned_sessions: [longRun] })
    const f = await fuelingContext(client, 'u1', null, DATE)
    const recs = await recommendForDay(client, 'u1', f, { rng: () => 0.99 })
    expect(recs.map((r) => r.slot)).toEqual(['pre', 'during', 'post', 'main'])
    for (const r of recs) {
      expect(r.card?.slot).toBe(r.slot)
      expect(r.card?.why).toBeTruthy()
    }
  })
  it('never returns an allergen recipe', async () => {
    const { client } = makeNutritionFake({
      user_nutrition_preferences: [
        { user_id: 'u1', diet: 'omnivore', allergies: ['gluten', 'dairy', 'egg', 'nuts'], dislikes: [], cuisines: [] },
      ],
    })
    const f = await fuelingContext(client, 'u1', null, DATE)
    const recs = await recommendForDay(client, 'u1', f, { count: 5, rng: () => 0.99 })
    const bad = new Set(['gluten', 'dairy', 'egg', 'nuts'])
    for (const c of recs.flatMap((r) => r.cards)) {
      const recipe = SEED_RECIPES.find((r) => r.id === c.id)!
      expect(recipe.allergens.some((a) => bad.has(a))).toBe(false)
    }
  })
  it('more likes put a recipe first', async () => {
    const base = makeNutritionFake()
    const f = await fuelingContext(base.client, 'u1', null, DATE)
    const first = (await recommendForDay(base.client, 'u1', f, { slots: ['main'], count: 3, rng: () => 0.99 }))[0].cards
    const underdog = first[2].id
    const liked = makeNutritionFake({}, { [underdog]: 500 })
    const after = await recommendForDay(liked.client, 'u1', f, { slots: ['main'], count: 3, rng: () => 0.99 })
    expect(after[0].cards[0].id).toBe(underdog)
    expect(after[0].cards[0].why).toContain('500 athletes')
  })
  it('repeat requests on the same day give the same pick, even after logging it', async () => {
    const fake = makeNutritionFake({ planned_sessions: [longRun] })
    const f = await fuelingContext(fake.client, 'u1', null, DATE)
    const ids = async () => (await recommendForDay(fake.client, 'u1', f)).map((r) => r.card?.id)
    const first = await ids()
    for (let i = 0; i < 5; i++) {
      await logSuggestions(fake.client, 'u1', f, (await recommendForDay(fake.client, 'u1', f)).flatMap((r) => r.cards))
      expect(await ids()).toEqual(first)
    }
  })
  it('still rotates recipes shown on earlier days', async () => {
    const base = makeNutritionFake()
    const f = await fuelingContext(base.client, 'u1', null, DATE)
    const prev = (await recommendForDay(base.client, 'u1', f, { slots: ['main'], rng: () => 0.99 }))[0].card!
    const hist = makeNutritionFake({
      recipe_suggestions: [
        { user_id: 'u1', recipe_id: prev.id, suggested_date: '2025-06-01', meal_slot: 'main', day_type: 'rest', action: 'suggested' },
      ],
    })
    const after = await recommendForDay(hist.client, 'u1', f, { slots: ['main'], rng: () => 0.99 })
    expect(after[0].card?.id).not.toBe(prev.id)
  })
  it('ingredient mode keeps fit: a missing item does not outrank a clearly better recipe', async () => {
    const { client } = makeNutritionFake()
    const f = await fuelingContext(client, 'u1', null, DATE)
    const off = SEED_RECIPES.find((r) => r.meal_slot === 'main' && !r.day_types.includes('rest'))!
    const recs = await recommendForDay(client, 'u1', f, {
      slots: ['main'],
      count: 3,
      availableIngredients: off.ingredients.map((i) => i.name),
    })
    const picked = recs[0].cards.map((c) => c.id)
    expect(picked).toContain(off.id) // still eligible
    const onDay = SEED_RECIPES.filter((r) => r.meal_slot === 'main' && r.day_types.includes('rest')).map((r) => r.id)
    expect(picked.some((id) => onDay.includes(id))).toBe(true)
  })
  it('prefers recipes needing the fewest extra ingredients and lists missing ones', async () => {
    const { client } = makeNutritionFake()
    const f = await fuelingContext(client, 'u1', null, DATE)
    const pre = SEED_RECIPES.filter((r) => r.meal_slot === 'main' && r.day_types.includes('rest'))
    const target = pre[pre.length - 1]
    const have = target.ingredients.map((i) => i.name)
    const recs = await recommendForDay(client, 'u1', f, { slots: ['main'], availableIngredients: have })
    expect(recs[0].card?.missingIngredients).toEqual([])
  })
  it('missingIngredients matches loosely', () => {
    expect(
      missingIngredients(
        { ingredients: [{ name: 'rolled oats', quantity: 1, unit: null }, { name: 'banana', quantity: 1, unit: null }] },
        ['Oats']
      )
    ).toEqual(['banana'])
  })
})

describe('logSuggestions', () => {
  it('inserts once per recipe/slot/day', async () => {
    const fake = makeNutritionFake()
    const f = await fuelingContext(fake.client, 'u1', null, DATE)
    const cards = (await recommendForDay(fake.client, 'u1', f, { rng: () => 0.99 })).flatMap((r) => r.cards)
    await logSuggestions(fake.client, 'u1', f, cards)
    await logSuggestions(fake.client, 'u1', f, cards)
    expect(fake.tables.recipe_suggestions).toHaveLength(cards.length)
    expect(fake.tables.recipe_suggestions[0]).toMatchObject({ user_id: 'u1', action: 'suggested', suggested_date: DATE })
  })
})

describe('likes', () => {
  const id = SEED_RECIPES[0].id
  it('like is idempotent and unlike removes only the caller row', async () => {
    const fake = makeNutritionFake({ recipe_likes: [{ user_id: 'u2', recipe_id: id }] })
    expect(await likeRecipe(fake.client, 'u1', id)).toBe(true)
    expect(await likeRecipe(fake.client, 'u1', id)).toBe(true)
    expect(fake.tables.recipe_likes.filter((l) => l.user_id === 'u1')).toHaveLength(1)
    await unlikeRecipe(fake.client, 'u1', id)
    await unlikeRecipe(fake.client, 'u1', id)
    expect(fake.tables.recipe_likes).toEqual([{ user_id: 'u2', recipe_id: id }])
  })
  it('refuses unknown recipes', async () => {
    const fake = makeNutritionFake()
    expect(await likeRecipe(fake.client, 'u1', 'missing')).toBe(false)
    expect(fake.tables.recipe_likes ?? []).toHaveLength(0)
  })
  it('favorites lists only own likes', async () => {
    const fake = makeNutritionFake({
      recipe_likes: [
        { user_id: 'u1', recipe_id: SEED_RECIPES[1].id, created_at: '2025-01-01' },
        { user_id: 'u2', recipe_id: SEED_RECIPES[2].id, created_at: '2025-01-02' },
      ],
    })
    expect((await favoriteRecipes(fake.client, 'u1')).map((r) => r.id)).toEqual([SEED_RECIPES[1].id])
  })
})

describe('preferences', () => {
  it('validates and normalizes', () => {
    expect(parsePreferences({ diet: 'vegan', allergies: [' Gluten '], dislikes: ['Olives', 'olives'], cuisines: [] })).toEqual({
      diet: 'vegan',
      allergies: ['gluten'],
      dislikes: ['olives'],
      cuisines: [],
    })
    expect(parsePreferences({ diet: 'carnivore' })).toBeNull()
    expect(parsePreferences({ diet: 'vegan', allergies: ['kryptonite'] })).toBeNull()
    expect(parsePreferences({ diet: 'vegan', dislikes: [5] })).toBeNull()
    expect(parsePreferences(null)).toBeNull()
  })
  it('saves as insert then update', async () => {
    const fake = makeNutritionFake()
    const p = { diet: 'vegan' as const, allergies: [], dislikes: [], cuisines: [] }
    await savePreferences(fake.client, 'u1', p)
    await savePreferences(fake.client, 'u1', { ...p, diet: 'omnivore' })
    expect(fake.tables.user_nutrition_preferences).toHaveLength(1)
    expect(fake.tables.user_nutrition_preferences[0].diet).toBe('omnivore')
  })
})

describe('skipRecipe', () => {
  const f = { date: DATE, dayType: 'long' as const }
  it('skipped today drops that recipe from today picks, per slot', async () => {
    const { client, tables } = makeNutritionFake({ planned_sessions: [longRun] })
    const ctx = await fuelingContext(client, 'u1', null, DATE)
    const first = await recommendForDay(client, 'u1', ctx, { rng: () => 0.5 })
    const card = first.find((r) => r.slot === 'main')!.card!
    expect(await skipRecipe(client, 'u1', f, card.id, 'main')).toBe(true)
    expect(tables.recipe_suggestions).toMatchObject([{ recipe_id: card.id, action: 'skipped', day_type: 'long' }])
    const again = await recommendForDay(client, 'u1', ctx, { rng: () => 0.5 })
    expect(again.find((r) => r.slot === 'main')!.card?.id).not.toBe(card.id)
  })
  it('does not downgrade a skipped row when suggestions are logged again', async () => {
    const { client, tables } = makeNutritionFake()
    const id = SEED_RECIPES.find((r) => r.meal_slot === 'main')!.id
    await skipRecipe(client, 'u1', f, id, 'main')
    await logSuggestions(client, 'u1', f, [{ id, slot: 'main' } as never])
    expect(tables.recipe_suggestions).toHaveLength(1)
    expect(tables.recipe_suggestions[0].action).toBe('skipped')
  })
  it('returns false for an unknown recipe', async () => {
    const { client } = makeNutritionFake()
    expect(await skipRecipe(client, 'u1', f, 'nope', 'main')).toBe(false)
  })
})
