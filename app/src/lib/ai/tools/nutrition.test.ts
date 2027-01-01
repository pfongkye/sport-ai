import { describe, it, expect, vi } from 'vitest'
import { buildNutritionTools, buildAskNutritionistTool, describesQuantities } from './nutrition'
import { askNutritionistResultSchema } from '@/lib/nutrition/cards'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_RECIPES } from '@/lib/nutrition/seed-recipes'
import { SEED_TRANSLATIONS_FR } from '@/lib/nutrition/seed-recipes-fr'
import { buildNutritionSystemPrompt } from '../prompts/nutrition'
import { computeItemMacros } from '@/lib/nutrition/food-composition'

type Exec = (input: unknown) => Promise<Record<string, unknown>>
const run = (tool: unknown, input: unknown) => (tool as { execute: Exec }).execute(input)

interface Rng {
  min: number
  max: number
}
interface MacroRange {
  perKg: Rng
  grams: Rng | null
}
const AI_SHARE = [{ id: 'c1', user_id: 'u1', kind: 'ai_share', withdrawn_at: null }]

interface FuelOut {
  dayType: string
  trainingLoad: string
  weightShared: boolean
  weightEstimate: { rangeKg: Rng; dataset: string; source: string; isEstimate: true } | null
  weightKnown: boolean
  weightKg: number | null
  dailyRanges: { carbs: MacroRange; protein: MacroRange }
  slots: Array<{ carbs: MacroRange }>
  duringExercise: Array<{ carbs: { band: string } }>
  hydration: { beforeMl: Rng | null }
  note: string
}
interface IntakeOut {
  weightKg: number | null
  daily: { carbs: MacroRange }
  position: unknown
  slots: Array<{ position: unknown }>
}

describe('nutrition tools', () => {
  const tempo = { user_id: 'u1', scheduled_date: '2025-06-02', sport_type: 'run', session_type: 'tempo', target_duration_s: 3000, status: 'pending' }
  const longRide = { user_id: 'u1', scheduled_date: '2025-06-02', sport_type: 'cycle', session_type: 'long ride', target_duration_s: 10800, status: 'pending' }

  it('getDayFuelingTarget returns the day type and slot ranges in grams for a known weight (ai_share consent)', async () => {
    const fake = makeNutritionFake({ planned_sessions: [tempo, longRide], profiles: [{ id: 'u1', weight_kg: 70 }], health_consents: AI_SHARE })
    const t = buildNutritionTools(fake.client, 'u1')
    const out = (await run(t.getDayFuelingTarget, { date: '2025-06-02' })) as unknown as FuelOut
    expect(out.dayType).toBe('long')
    expect(out.trainingLoad).toBe('high')
    expect(out.weightKnown).toBe(true)
    expect(out.dailyRanges.carbs.perKg).toEqual({ min: 6, max: 10 })
    expect(out.dailyRanges.carbs.grams).toEqual({ min: 420, max: 700 })
    expect(out.slots.length).toBeGreaterThan(1)
    expect(out.duringExercise.map((x) => x.carbs.band)).toEqual(['high'])
    expect(out.hydration.beforeMl).toEqual({ min: 350, max: 700 })
  })

  it('getDayFuelingTarget with no weight gives g/kg ranges, no grams, and says the weight is unknown', async () => {
    const fake = makeNutritionFake({ planned_sessions: [tempo], health_consents: AI_SHARE })
    const t = buildNutritionTools(fake.client, 'u1')
    const out = (await run(t.getDayFuelingTarget, { date: '2025-06-02' })) as unknown as FuelOut
    expect(out.dayType).toBe('quality')
    expect(out.weightKnown).toBe(false)
    expect(out.weightKg).toBeNull()
    expect(out.dailyRanges.carbs).toEqual({ perKg: { min: 6, max: 10 }, grams: null })
    expect(out.dailyRanges.protein.grams).toBeNull()
    for (const s of out.slots) expect(s.carbs.grams).toBeNull()
    expect(out.hydration.beforeMl).toBeNull()
    expect(out.note).toMatch(/not entered a weight/)
    expect(out.note).toMatch(/Do not convert/)
  })

  it('without an ai_share consent: no weight, no grams, no ml, even with an entered weight', async () => {
    const fake = makeNutritionFake({ planned_sessions: [tempo, longRide], profiles: [{ id: 'u1', weight_kg: 70 }] })
    const out = (await run(buildNutritionTools(fake.client, 'u1').getDayFuelingTarget, { date: '2025-06-02' })) as unknown as FuelOut
    expect(out.weightShared).toBe(false)
    expect(out.weightKnown).toBe(false)
    expect(out.weightKg).toBeNull()
    expect(out.weightEstimate).toBeNull()
    expect(out.dailyRanges.carbs).toEqual({ perKg: { min: 6, max: 10 }, grams: null })
    expect(out.dailyRanges.protein.grams).toBeNull()
    for (const s of out.slots) expect(s.carbs.grams).toBeNull()
    expect(out.hydration.beforeMl).toBeNull()
    expect(out.note).toMatch(/not allowed sharing health data/)
    expect(JSON.stringify(out)).not.toMatch(/"weightKg":70|420|700/)
  })

  it('a withdrawn ai_share consent counts as none', async () => {
    const fake = makeNutritionFake({
      profiles: [{ id: 'u1', weight_kg: 70 }],
      health_consents: [{ ...AI_SHARE[0], withdrawn_at: '2025-05-01T00:00:00Z' }],
    })
    const out = (await run(buildNutritionTools(fake.client, 'u1').getDayFuelingTarget, { date: '2025-06-02' })) as unknown as FuelOut
    expect(out.weightShared).toBe(false)
    expect(out.dailyRanges.carbs.grams).toBeNull()
  })

  it('no weight entered, consent given: grams from the population estimate, labelled, locale picks the survey', async () => {
    const profiles = [{ id: 'u1', weight_kg: null, height_cm: 175, date_of_birth: '1990-01-15', gender: 'male' }]
    const fr = (await run(
      buildNutritionTools(makeNutritionFake({ planned_sessions: [tempo], profiles, health_consents: AI_SHARE }).client, 'u1', null, 'fr').getDayFuelingTarget,
      { date: '2025-06-02' }
    )) as unknown as FuelOut
    // ESTEBAN men 26.0 x 1.75^2 = 79.6 kg; quality day 6-10 g/kg
    expect(fr.weightKnown).toBe(false)
    expect(fr.weightKg).toBeNull()
    expect(fr.weightEstimate).toMatchObject({ rangeKg: { min: 79.6, max: 79.6 }, dataset: 'esteban_2015', isEstimate: true })
    expect(fr.dailyRanges.carbs.grams).toEqual({ min: 477.6, max: 796 })
    expect(fr.hydration.beforeMl).toBeNull()
    expect(fr.note).toMatch(/population estimate/)
    expect(fr.note).toMatch(/never the athlete's weight/)

    const en = (await run(
      buildNutritionTools(makeNutritionFake({ planned_sessions: [tempo], profiles, health_consents: AI_SHARE }).client, 'u1', null, 'en').getDayFuelingTarget,
      { date: '2025-06-02' }
    )) as unknown as FuelOut
    // NHANES men 30-39: 29.5 x 3.0625 = 90.3 kg
    expect(en.weightEstimate).toMatchObject({ rangeKg: { min: 90.3, max: 90.3 }, dataset: 'nhanes_2021_2023' })
  })

  it('no weight entered and no consent: the estimate is not sent either', async () => {
    const profiles = [{ id: 'u1', weight_kg: null, height_cm: 175, date_of_birth: '1990-01-15', gender: 'male' }]
    const out = (await run(buildNutritionTools(makeNutritionFake({ profiles }).client, 'u1', null, 'fr').getDayFuelingTarget, {
      date: '2025-06-02',
    })) as unknown as FuelOut
    expect(out.weightEstimate).toBeNull()
    expect(out.dailyRanges.carbs.grams).toBeNull()
    expect(JSON.stringify(out)).not.toMatch(/79\.6|esteban/)
  })

  it('searchRecipes returns cards in the requested slot and logs suggestions', async () => {
    const fake = makeNutritionFake()
    const t = buildNutritionTools(fake.client, 'u1')
    const out = await run(t.searchRecipes, { date: '2025-06-02', slot: 'main', count: 2 })
    const cards = out.cards as Array<{ slot: string }>
    expect(cards).toHaveLength(2)
    expect(cards.every((c) => c.slot === 'main')).toBe(true)
    expect(fake.tables.recipe_suggestions).toHaveLength(2)
  })

  it('saveLike likes once and reports unknown recipes', async () => {
    const fake = makeNutritionFake()
    const t = buildNutritionTools(fake.client, 'u1')
    const id = SEED_RECIPES[0].id
    expect(await run(t.saveLike, { recipeId: id })).toEqual({ liked: true })
    await run(t.saveLike, { recipeId: id })
    expect(fake.tables.recipe_likes).toHaveLength(1)
    expect(await run(t.saveLike, { recipeId: '00000000-0000-4000-8000-000000000000' })).toMatchObject({ liked: false })
  })
})

describe('askNutritionist', () => {
  it('output matches the recipe-card schema and includes the agent note', async () => {
    const fake = makeNutritionFake()
    const tool = buildAskNutritionistTool(fake.client, 'u1', null, async () => 'Swap the milk for oat milk.')
    const out = await run(tool, { question: 'what should I eat?', date: '2025-06-02' })
    const parsed = askNutritionistResultSchema.parse(out)
    expect(parsed.cards.length).toBeGreaterThan(0)
    expect(parsed.note).toBe('Swap the milk for oat milk.')
  })

  it('hands the rendered cards to the agent so the note describes them', async () => {
    const fake = makeNutritionFake()
    let seen: unknown[] = []
    const tool = buildAskNutritionistTool(fake.client, 'u1', null, async (_q, cards) => {
      seen = cards
      return 'ok'
    })
    const out = askNutritionistResultSchema.parse(await run(tool, { question: 'x', date: '2025-06-02' }))
    expect(seen).toEqual(out.cards)
  })

  it('still returns cards when the agent fails or is absent', async () => {
    const fake = makeNutritionFake()
    const failing = buildAskNutritionistTool(fake.client, 'u1', null, async () => {
      throw new Error('model down')
    })
    const a = askNutritionistResultSchema.parse(await run(failing, { question: 'x', date: '2025-06-02' }))
    expect(a.note).toBeNull()
    expect(a.cards.length).toBeGreaterThan(0)
    const b = askNutritionistResultSchema.parse(
      await run(buildAskNutritionistTool(fake.client, 'u1'), { question: 'x', date: '2025-06-02' })
    )
    expect(b.note).toBeNull()
  })

  it('rejects a card that breaks the schema', () => {
    expect(() =>
      askNutritionistResultSchema.parse({ dayType: 'rest', note: null, cards: [{ id: 'a', title: 'T' }] })
    ).toThrow()
  })
})

describe('askNutritionist language', () => {
  const rows = SEED_TRANSLATIONS_FR.map((t) => ({ ...t, recipe_id: t.recipeId, source: 'seed' }))

  it('returns cards with French titles for a French user', async () => {
    const fake = makeNutritionFake({ recipe_translations: rows })
    const tool = buildAskNutritionistTool(fake.client, 'u1', null, undefined, 'fr')
    const out = askNutritionistResultSchema.parse(await run(tool, { question: 'à manger ?', date: '2025-06-02' }))
    expect(out.cards.length).toBeGreaterThan(0)
    for (const c of out.cards) {
      expect(c.title).toBe(SEED_TRANSLATIONS_FR.find((t) => t.recipeId === c.id)!.title)
      expect(c.translationPending).toBeUndefined()
    }
  })

  it('keeps English cards without a language and flags untranslated ones for a French user', async () => {
    vi.stubEnv('NUTRITION_TRANSLATIONS_DISABLED', '1')
    const fake = makeNutritionFake()
    const en = askNutritionistResultSchema.parse(
      await run(buildAskNutritionistTool(fake.client, 'u1', null), { question: 'eat?', date: '2025-06-02' })
    )
    expect(en.cards.every((c) => !c.translationPending)).toBe(true)
    const fr = askNutritionistResultSchema.parse(
      await run(buildAskNutritionistTool(fake.client, 'u1', null, undefined, 'fr'), { question: 'eat?', date: '2025-06-02' })
    )
    expect(fr.cards.every((c) => c.title === SEED_RECIPES.find((r) => r.id === c.id)!.title)).toBe(true)
    vi.unstubAllEnvs()
  })

  it('the NutritionAgent prompt asks for the user language', () => {
    expect(buildNutritionSystemPrompt({ today: '2025-06-02', locale: 'fr' })).toContain('Always reply in French')
    expect(buildNutritionSystemPrompt({ today: '2025-06-02', locale: 'en' })).toContain('Always reply in English')
  })
})

describe('meal logging tools', () => {
  const ident = (items: Array<{ name: string; grams: number; confidence?: number }>) => async () =>
    items.map((i) => computeItemMacros({ confidence: 0.9, ...i }))
  const tools = (fake: ReturnType<typeof makeNutritionFake>, items: Parameters<typeof ident>[0]) =>
    buildNutritionTools(fake.client, 'u1', null, null, ident(items))

  it('exposes logMeal and getIntakeSoFar', () => {
    const t = buildNutritionTools(makeNutritionFake().client, 'u1')
    expect(Object.keys(t)).toEqual(expect.arrayContaining(['logMeal', 'getIntakeSoFar']))
  })

  it('logMeal saves when quantities are stated and everything is recognised, with computed macros', async () => {
    const fake = makeNutritionFake()
    const t = tools(fake, [{ name: 'cooked rice', grams: 200 }, { name: 'chicken', grams: 150 }])
    const out = await run(t.logMeal, { description: '200 g rice and 150 g chicken', quantitiesStated: true, mealType: 'lunch', date: '2025-06-02' })
    expect(out.status).toBe('saved')
    expect((out.totals as { kcal: number }).kcal).toBe(260 + 248)
    expect(fake.tables.nutrition_logs).toHaveLength(1)
    expect(fake.tables.nutrition_logs[0]).toMatchObject({ status: 'confirmed', local_date: '2025-06-02', meal_type: 'lunch' })
  })

  it('logMeal returns a draft and saves nothing when quantities were not stated', async () => {
    const fake = makeNutritionFake()
    const out = await run(tools(fake, [{ name: 'rice', grams: 200 }]).logMeal, { description: 'some rice', quantitiesStated: false })
    expect(out.status).toBe('draft')
    expect(fake.tables.nutrition_logs ?? []).toHaveLength(0)
  })

  it('logMeal drafts and reports low-confidence and unknown foods instead of guessing', async () => {
    const fake = makeNutritionFake()
    const out = await run(tools(fake, [{ name: 'rice', grams: 200, confidence: 0.3 }, { name: 'dragon stew', grams: 100 }]).logMeal, {
      description: '200 g rice, dragon stew',
      quantitiesStated: true,
    })
    expect(out).toMatchObject({ status: 'draft', unmatched: ['dragon stew'], lowConfidence: ['rice'] })
    expect((out.totals as { kcal: number; unmatched: number }).unmatched).toBe(1)
    expect(fake.tables.nutrition_logs ?? []).toHaveLength(0)
  })

  it('logMeal reports an error when identification fails or the daily cap is hit', async () => {
    const fake = makeNutritionFake()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = buildNutritionTools(fake.client, 'u1', null, null, async () => {
      throw new Error('down')
    })
    expect((await run(failing.logMeal, { description: 'x', quantitiesStated: true })).status).toBe('error')
    process.env.NUTRITION_ANALYZE_DAILY_CAP = '0'
    try {
      expect((await run(tools(fake, [{ name: 'rice', grams: 1 }]).logMeal, { description: 'x', quantitiesStated: true })).status).toBe('error')
    } finally {
      delete process.env.NUTRITION_ANALYZE_DAILY_CAP
    }
  })

  it('logMeal and getIntakeSoFar reject an invalid date instead of falling back to today', async () => {
    const fake = makeNutritionFake()
    const t = tools(fake, [{ name: 'rice', grams: 200 }])
    expect((await run(t.logMeal, { description: '200 g rice', quantitiesStated: true, date: 'yesterday' })).status).toBe('error')
    expect(fake.tables.nutrition_logs ?? []).toHaveLength(0)
    expect((await run(t.getIntakeSoFar, { date: 'yesterday' })).status).toBe('error')
  })

  it('logMeal drafts when the description has no amount even if the model says quantities were stated', async () => {
    const fake = makeNutritionFake()
    const out = await run(tools(fake, [{ name: 'rice', grams: 200 }]).logMeal, { description: 'pasta and chicken', quantitiesStated: true })
    expect(out.status).toBe('draft')
    expect(fake.tables.nutrition_logs ?? []).toHaveLength(0)
  })

  const lunch = { id: 'a', user_id: 'u1', local_date: '2025-06-02', status: 'confirmed', logged_at: '2025-06-02T12:00:00Z', meal_type: 'lunch', macros: { kcal: 700, protein_g: 40, carbs_g: 80, fat_g: 20, fiber_g: 6 }, items: [] }

  it('getIntakeSoFar compares intake with the gram ranges when the weight is known', async () => {
    const fake = makeNutritionFake({ nutrition_logs: [lunch], profiles: [{ id: 'u1', weight_kg: 70 }], health_consents: AI_SHARE })
    const out = await run(buildNutritionTools(fake.client, 'u1').getIntakeSoFar, { date: '2025-06-02' })
    const o = out as unknown as {
      daily: { carbs: { grams: { min: number } } }
      intake: { kcal: number }
      position: { carbs: { state: string; toMinG: number }; protein: { state: string } }
      meals: number
    }
    expect(o.intake.kcal).toBe(700)
    expect(o.daily.carbs.grams.min).toBe(210)
    expect(o.position.carbs).toEqual({ state: 'below', toMinG: 130, overMaxG: 0 })
    expect(o.position.protein.state).toBe('below')
    expect(o.meals).toBe(1)
  })

  it('getIntakeSoFar with no weight has no gram ranges and no position', async () => {
    const fake = makeNutritionFake({ nutrition_logs: [lunch] })
    const out = (await run(buildNutritionTools(fake.client, 'u1').getIntakeSoFar, { date: '2025-06-02' })) as unknown as IntakeOut
    expect(out.weightKg).toBeNull()
    expect(out.daily.carbs.grams).toBeNull()
    expect(out.position).toEqual({ carbs: null, protein: null })
    expect(out.slots.every((s) => JSON.stringify(s.position) === '{"carbs":null,"protein":null}')).toBe(true)
  })

  it('getIntakeSoFar without consent: no weight, no grams, no positions', async () => {
    const fake = makeNutritionFake({ nutrition_logs: [lunch], profiles: [{ id: 'u1', weight_kg: 70 }] })
    const out = (await run(buildNutritionTools(fake.client, 'u1').getIntakeSoFar, { date: '2025-06-02' })) as unknown as IntakeOut
    expect(out.weightKg).toBeNull()
    expect(out.daily.carbs.grams).toBeNull()
    expect(out.position).toEqual({ carbs: null, protein: null })
    expect(out.slots.every((s) => JSON.stringify(s.position) === '{"carbs":null,"protein":null}')).toBe(true)
  })

  it('searchRecipes still returns cards when the weight is unknown (no macro closeness, no guessed grams)', async () => {
    const fake = makeNutritionFake()
    const out = await run(buildNutritionTools(fake.client, 'u1').searchRecipes, { date: '2025-06-02', slot: 'main', count: 2 })
    expect((out.cards as unknown[]).length).toBe(2)
  })

  it('the prompt keeps macros tool-only and asks to confirm uncertain portions', () => {
    const p = buildNutritionSystemPrompt({ today: '2025-06-02' })
    expect(p).toContain('ONLY from tool results')
    expect(p).toContain('logMeal')
    expect(p).toContain('getIntakeSoFar')
    expect(p).toMatch(/lowConfidence/)
    expect(p).toMatch(/never guess/i)
  })

  it('the prompt asks for suggested ranges and handles an unknown weight', () => {
    const p = buildNutritionSystemPrompt({ today: '2025-06-02' })
    expect(p).toContain('"suggested" or "typical range"')
    expect(p).toContain('When the gram ranges are null, give the g/kg range only')
    expect(p).toContain('never turn it into grams')
    expect(p).toContain('When weightEstimate is set')
    expect(p).toContain('never "your weight"')
    expect(p).toContain('sweat rate')
  })
})

describe('describesQuantities', () => {
  it('accepts amounts with units or number words', () => {
    expect(describesQuantities('150 g of rice')).toBe(true)
    expect(describesQuantities('2.5 dl milk')).toBe(true)
    expect(describesQuantities('two eggs and toast')).toBe(true)
    expect(describesQuantities('deux pommes')).toBe(true)
    expect(describesQuantities('a bowl of oats')).toBe(true)
  })
  it('rejects digits that are not amounts and French articles', () => {
    expect(describesQuantities('pasta at 12:30 with chicken')).toBe(false)
    expect(describesQuantities('a snack after my 5k')).toBe(false)
    expect(describesQuantities('une pomme et du riz')).toBe(false)
  })
})
