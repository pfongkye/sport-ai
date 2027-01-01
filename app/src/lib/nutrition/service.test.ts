import { describe, it, expect } from 'vitest'
import { makeNutritionFake } from './__fixtures__'
import { SEED_RECIPES } from './seed-recipes'
import { SEED_TRANSLATIONS_FR } from './seed-recipes-fr'
import {
  favoriteRecipes,
  fuelingContext,
  likeRecipe,
  rangePosition,
  sessionFuels,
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
  it('uses profiles.weight_kg for the grams', async () => {
    const { client } = makeNutritionFake({ planned_sessions: [longRun], profiles: [{ id: 'u1', weight_kg: 70 }] })
    const f = await fuelingContext(client, 'u1', null, DATE)
    expect(f.weightKg).toBe(70)
    expect(f.daily.carbs.grams).toEqual({ min: 420, max: 700 })
    expect(f.hydration.beforeMl).toEqual({ min: 350, max: 700 })
  })
  it('has no weight, no grams and no millilitres when the profile has no weight', async () => {
    const { client } = makeNutritionFake({ planned_sessions: [longRun] })
    const f = await fuelingContext(client, 'u1', null, DATE)
    expect(f.weightKg).toBeNull()
    expect(f.daily.carbs.grams).toBeNull()
    expect(f.slots.every((s) => s.carbs.grams === null && s.protein.grams === null)).toBe(true)
    expect(f.hydration.beforeMl).toBeNull()
  })
  it('lists the during-exercise band of a planned long session', async () => {
    const { client } = makeNutritionFake({ planned_sessions: [{ ...longRun, id: 's1' }] })
    const f = await fuelingContext(client, 'u1', null, DATE)
    expect(f.duringExercise).toHaveLength(1)
    expect(f.duringExercise[0]).toMatchObject({ sessionId: 's1', minutes: 100 })
    expect(f.duringExercise[0].carbs.band).toBe('moderate')
  })
  it('no weight entered: grams from the population estimate, hydration without ml', async () => {
    const profiles = [{ id: 'u1', weight_kg: null, height_cm: 175, date_of_birth: '1990-01-15', gender: 'male' }]
    const fr = await fuelingContext(makeNutritionFake({ planned_sessions: [longRun], profiles }).client, 'u1', null, DATE, { locale: 'fr' })
    expect(fr.weightKg).toBeNull()
    expect(fr.weightEstimate).toMatchObject({ dataset: 'esteban_2015', rangeKg: { min: 79.6, max: 79.6 } })
    expect(fr.daily.weightBasis).toBe('estimate')
    expect(fr.daily.carbs.grams).toEqual({ min: 477.6, max: 796 })
    expect(fr.slots.every((s) => s.carbs.grams !== null)).toBe(true)
    expect(fr.hydration.beforeMl).toBeNull()
    const en = await fuelingContext(makeNutritionFake({ planned_sessions: [longRun], profiles }).client, 'u1', null, DATE, { locale: 'en' })
    expect(en.weightEstimate).toMatchObject({ dataset: 'nhanes_2021_2023', rangeKg: { min: 90.3, max: 90.3 } })
    // No locale: NHANES (every language but French).
    const none = await fuelingContext(makeNutritionFake({ planned_sessions: [longRun], profiles }).client, 'u1', null, DATE)
    expect(none.weightEstimate?.dataset).toBe('nhanes_2021_2023')
  })
  it('age is computed on the fueling date', async () => {
    // 20 on 2025-06-02 (NHANES 20-29), 19 the day before (no NHANES estimate).
    const profiles = [{ id: 'u1', weight_kg: null, height_cm: 170, date_of_birth: '2005-06-02', gender: 'female' }]
    const on = await fuelingContext(makeNutritionFake({ profiles }).client, 'u1', null, DATE, { locale: 'en' })
    expect(on.weightEstimate?.ageGroup).toEqual({ min: 20, max: 29 })
    const before = await fuelingContext(makeNutritionFake({ profiles }).client, 'u1', null, '2025-06-01', { locale: 'en' })
    expect(before.weightEstimate).toBeNull()
  })
  it('no estimate without height or date of birth, and none with an entered weight', async () => {
    const noHeight = [{ id: 'u1', weight_kg: null, height_cm: null, date_of_birth: '1990-01-15', gender: 'male' }]
    expect((await fuelingContext(makeNutritionFake({ profiles: noHeight }).client, 'u1', null, DATE)).weightEstimate).toBeNull()
    const noDob = [{ id: 'u1', weight_kg: null, height_cm: 175, date_of_birth: null, gender: 'male' }]
    expect((await fuelingContext(makeNutritionFake({ profiles: noDob }).client, 'u1', null, DATE)).weightEstimate).toBeNull()
    const weighed = [{ id: 'u1', weight_kg: 64, height_cm: 175, date_of_birth: '1990-01-15', gender: 'male' }]
    const f = await fuelingContext(makeNutritionFake({ profiles: weighed }).client, 'u1', null, DATE)
    expect(f.weightEstimate).toBeNull()
    expect(f.daily.weightBasis).toBe('measured')
  })
  it('falls back to rest with no sessions', async () => {
    const { client } = makeNutritionFake()
    expect((await fuelingContext(client, 'u1', null, DATE)).dayType).toBe('rest')
  })
})

describe('sessionFuels', () => {
  const s = (over: Record<string, unknown>) => ({ id: 'x', sport_type: 'run', session_type: 'easy', target_duration_s: 3600, status: 'pending', ...over })
  it('keeps only endurance sessions over 60 minutes', () => {
    expect(sessionFuels([s({ target_duration_s: 3600 })])).toEqual([])
    expect(sessionFuels([s({ target_duration_s: 3660 })])).toHaveLength(1)
    expect(sessionFuels([s({ sport_type: 'gym', target_duration_s: 7200 })])).toEqual([])
    expect(sessionFuels([s({ status: 'skipped', target_duration_s: 7200 })])).toEqual([])
    expect(sessionFuels([s({ target_duration_s: null })])).toEqual([])
  })
  it('gives one band per session', () => {
    const out = sessionFuels([s({ id: 'a', target_duration_s: 4200 }), s({ id: 'b', target_duration_s: 10800 })])
    expect(out.map((x) => [x.sessionId, x.minutes, x.carbs.band])).toEqual([
      ['a', 70, 'mouth_rinse'],
      ['b', 180, 'high'],
    ])
  })
})

describe('rangePosition', () => {
  it('is null without a range', () => {
    expect(rangePosition(100, null)).toBeNull()
  })
  it('says below, within or above, with the gap in grams', () => {
    const r = { min: 200, max: 300 }
    expect(rangePosition(150, r)).toEqual({ state: 'below', toMinG: 50, overMaxG: 0 })
    expect(rangePosition(200, r)).toEqual({ state: 'within', toMinG: 0, overMaxG: 0 })
    expect(rangePosition(300, r)).toEqual({ state: 'within', toMinG: 0, overMaxG: 0 })
    expect(rangePosition(340.25, r)).toEqual({ state: 'above', toMinG: 0, overMaxG: 40.3 })
  })
})

describe('recommendForDay', () => {
  it('still picks one card per slot when the weight is unknown', async () => {
    const { client } = makeNutritionFake({ planned_sessions: [longRun] })
    const f = await fuelingContext(client, 'u1', null, DATE)
    expect(f.weightKg).toBeNull()
    const recs = await recommendForDay(client, 'u1', f, { rng: () => 0.99 })
    expect(recs.map((r) => r.slot)).toEqual(['pre', 'during', 'post', 'main'])
    expect(recs.every((r) => r.card !== null)).toBe(true)
  })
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
    // With a known weight the macro closeness is part of "fit". Without one it is neutral (see the test below).
    const { client } = makeNutritionFake({ profiles: [{ id: 'u1', weight_kg: 70 }] })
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

describe('recommendForDay in another language', () => {
  const seedRows = SEED_TRANSLATIONS_FR.map((t) => ({ ...t, recipe_id: t.recipeId, source: 'seed' }))
  const frTitle = (id: string) => SEED_TRANSLATIONS_FR.find((t) => t.recipeId === id)!.title

  it('returns French titles for seed recipes and nothing pending, with no model call', async () => {
    const { client } = makeNutritionFake({ recipe_translations: seedRows })
    const f = await fuelingContext(client, 'u1', null, DATE)
    const recs = await recommendForDay(client, 'u1', f, { locale: 'fr', count: 2 })
    const cards = recs.flatMap((r) => r.cards)
    expect(cards.length).toBeGreaterThan(0)
    for (const c of cards) {
      expect(c.title).toBe(frTitle(c.id))
      expect(c.translationPending).toBeUndefined()
      expect(c.why).toMatch(/^[A-Z]/) // the coach line stays English
    }
  })

  it('keeps the base title and flags pending when there is no translation yet', async () => {
    const { client } = makeNutritionFake()
    const f = await fuelingContext(client, 'u1', null, DATE)
    const recs = await recommendForDay(client, 'u1', f, { locale: 'fr', slots: ['main'] })
    const card = recs[0].card!
    expect(card.title).toBe(SEED_RECIPES.find((r) => r.id === card.id)!.title)
    expect(card.translationPending).toBe(true)
  })

  it('does not flag pending in the recipes base language', async () => {
    const { client } = makeNutritionFake()
    const f = await fuelingContext(client, 'u1', null, DATE)
    const recs = await recommendForDay(client, 'u1', f, { locale: 'en' })
    expect(recs.flatMap((r) => r.cards).some((c) => c.translationPending)).toBe(false)
  })

  it('matches the search query against the translated title and keeps ranking on canonical data', async () => {
    const { client } = makeNutritionFake({ recipe_translations: seedRows })
    const f = await fuelingContext(client, 'u1', null, DATE)
    // a rest-day recipe whose French title has a word that is not in any English text
    const en = SEED_RECIPES.find(
      (r) => r.day_types.includes('rest') && r.meal_slot === 'main' && frTitle(r.id).split(' ').some((w) => w.length > 5)
    )!
    const target = SEED_TRANSLATIONS_FR.find((t) => t.recipeId === en.id)!
    const word = target.title.split(' ').find((w) => w.length > 5)!.toLowerCase()
    expect(en.title.toLowerCase()).not.toContain(word)
    const recs = await recommendForDay(client, 'u1', f, { locale: 'fr', query: word, count: 5, slots: ['main'] })
    const titles = recs.flatMap((r) => r.cards.map((c) => c.title))
    expect(titles).toContain(target.title)
  })

  it('leaves allergen exclusion on the canonical ingredients', async () => {
    const { client } = makeNutritionFake({
      recipe_translations: seedRows,
      user_nutrition_preferences: [
        { user_id: 'u1', diet: 'omnivore', allergies: ['egg'], dislikes: [], cuisines: [] },
      ],
    })
    const f = await fuelingContext(client, 'u1', null, DATE)
    const recs = await recommendForDay(client, 'u1', f, { locale: 'fr', count: 5 })
    const eggy = new Set(SEED_RECIPES.filter((r) => r.allergens.includes('egg')).map((r) => r.id))
    expect(recs.flatMap((r) => r.cards).some((c) => eggy.has(c.id))).toBe(false)
  })
})

describe('intake vs target', () => {
  const log = (over: Record<string, unknown>) => ({
    id: 'a',
    user_id: 'u1',
    local_date: '2025-06-02',
    status: 'confirmed',
    logged_at: '2025-06-02T12:00:00Z',
    meal_type: 'lunch',
    macros: { kcal: 500, protein_g: 30, carbs_g: 60, fat_g: 10, fiber_g: 5 },
    items: [{ macros: { kcal: 500 } }, { macros: null }],
    ...over,
  })

  it('maps meal types to slots', async () => {
    const { MEAL_TYPE_SLOT } = await import('./service')
    expect(MEAL_TYPE_SLOT).toMatchObject({ breakfast: 'main', snack: 'main', 'pre-workout': 'pre', 'post-workout': 'post' })
  })

  it('summarizeIntake totals logs and slots and counts unmatched items', async () => {
    const { summarizeIntake } = await import('./service')
    const logs = [log({}), log({ id: 'b', meal_type: 'post-workout', macros: { kcal: 300, protein_g: 20, carbs_g: 40, fat_g: 5, fiber_g: 1 }, items: [] }), log({ id: 'c', meal_type: null, macros: { kcal: 100 }, items: [] })] as never
    const s = summarizeIntake('2025-06-02', logs)
    expect(s.total).toMatchObject({ kcal: 900, protein_g: 50, unmatched: 1 })
    expect(s.bySlot.main?.kcal).toBe(500)
    expect(s.bySlot.post?.kcal).toBe(300)
    expect(s.bySlot.pre).toBeUndefined()
    expect(summarizeIntake('2025-06-02', []).total).toMatchObject({ kcal: 0, unmatched: 0 })
  })

  it('intakeForDay reads only the user day confirmed logs; intakeVsTarget compares with the ranges', async () => {
    const { intakeForDay, intakeVsTarget, fuelingContext } = await import('./service')
    const fake = makeNutritionFake({
      nutrition_logs: [log({}), log({ id: 'd', status: 'draft' }), log({ id: 'e', user_id: 'other' }), log({ id: 'f', local_date: '2025-06-03' })],
      profiles: [{ id: 'u1', weight_kg: 70 }],
    })
    const intake = await intakeForDay(fake.client, 'u1', '2025-06-02')
    expect(intake.logs).toHaveLength(1)
    const f = await fuelingContext(fake.client, 'u1', null, '2025-06-02')
    const v = intakeVsTarget(f, intake)
    expect(v.weightKg).toBe(70)
    expect(v.position.carbs?.state).toBe('below')
    const main = v.slots.find((s) => s.slot === 'main')!
    expect(main.carbs.grams).not.toBeNull()
    expect(main.position.carbs).not.toBeNull()
    expect(v.slots.find((s) => s.slot === 'pre')?.intake.kcal ?? 0).toBe(0)
  })

  it('intakeVsTarget has no position when the weight is unknown', async () => {
    const { intakeForDay, intakeVsTarget, fuelingContext } = await import('./service')
    const fake = makeNutritionFake({ nutrition_logs: [log({})] })
    const f = await fuelingContext(fake.client, 'u1', null, '2025-06-02')
    const v = intakeVsTarget(f, await intakeForDay(fake.client, 'u1', '2025-06-02'))
    expect(v.weightKg).toBeNull()
    expect(v.position).toEqual({ carbs: null, protein: null })
    expect(v.daily.carbs.perKg.min).toBeGreaterThan(0)
  })
})
