import { describe, it, expect } from 'vitest'
import { buildNutritionTools, buildAskNutritionistTool } from './nutrition'
import { askNutritionistResultSchema } from '@/lib/nutrition/cards'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_RECIPES } from '@/lib/nutrition/seed-recipes'

type Exec = (input: unknown) => Promise<Record<string, unknown>>
const run = (tool: unknown, input: unknown) => (tool as { execute: Exec }).execute(input)

describe('nutrition tools', () => {
  it('getDayFuelingTarget returns day type and slot targets', async () => {
    const fake = makeNutritionFake({
      planned_sessions: [
        { user_id: 'u1', scheduled_date: '2025-06-02', sport_type: 'run', session_type: 'tempo', target_duration_s: 3000, status: 'pending' },
      ],
    })
    const t = buildNutritionTools(fake.client, 'u1')
    const out = await run(t.getDayFuelingTarget, { date: '2025-06-02' })
    expect(out.dayType).toBe('quality')
    expect((out.slots as unknown[]).length).toBeGreaterThan(1)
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
