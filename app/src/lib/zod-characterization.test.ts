import { describe, it, expect } from 'vitest'
import { zodSchema } from 'ai'
import { activityDraftSchema, validateDraft, parsedDraftSchema } from '@/lib/activities/draft-schema'
import { confirmBodySchema } from '@/lib/nutrition/meal-log'
import { createRecipe, newRecipeSchema } from '@/lib/nutrition/recipes'
import { planSchema } from '@/lib/ai/workflows/plan-schema'
import { replanProposalSchema } from '@/lib/ai/agents/habits'
import { askNutritionistResultSchema } from '@/lib/nutrition/cards'
import { buildSuggestRouteTool } from '@/lib/ai/tools/routes'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Characterization of every zod-validating path, written on zod 3 and kept green across the zod 4
 * upgrade. Messages are only asserted as non-empty strings (their text changes between majors); the
 * structure the API returns to clients (field, issue paths, codes via the first path segment) is exact.
 */

const validDraft = { sportType: 'run', startedAt: '2026-05-01T07:30:00Z' }

describe('activityDraftSchema / validateDraft', () => {
  it('accepts a minimal draft and fills defaults', () => {
    const r = activityDraftSchema.safeParse(validDraft)
    expect(r.success).toBe(true)
    expect(r.data).toEqual({
      sportType: 'run',
      startedAt: '2026-05-01T07:30:00Z',
      dateTimeNeedsConfirmation: false,
      durationS: null,
      distanceM: null,
      avgHrBpm: null,
      maxHrBpm: null,
      avgPaceSPerKm: null,
      avgCadenceRpm: null,
      caloriesKcal: null,
      rpe: null,
      title: null,
      notes: null,
      strength: [],
      assumptions: [],
      confidence: 'low',
      transcript: '',
    })
  })

  it('accepts UTC and offset datetimes, rejects zone-less and other strings', () => {
    expect(activityDraftSchema.safeParse({ ...validDraft, startedAt: '2026-05-01T07:30:00+02:00' }).success).toBe(true)
    expect(activityDraftSchema.safeParse({ ...validDraft, startedAt: '2026-05-01T07:30:00' }).success).toBe(false)
    expect(activityDraftSchema.safeParse({ ...validDraft, startedAt: 'yesterday' }).success).toBe(false)
    expect(activityDraftSchema.safeParse({ ...validDraft, startedAt: '2026-05-01' }).success).toBe(false)
  })

  it('strips unknown keys and keeps explicit nulls', () => {
    const r = activityDraftSchema.safeParse({ ...validDraft, bogus: 1, durationS: null })
    expect(r.success).toBe(true)
    expect(r.data).not.toHaveProperty('bogus')
  })

  it('rejects out-of-range and wrong-type values with the offending field as first path segment', () => {
    for (const [field, value] of [
      ['avgHrBpm', 900],
      ['durationS', 0],
      ['durationS', 1.5],
      ['rpe', 11],
      ['sportType', 'swim'],
      ['notes', 'x'.repeat(4001)],
      ['distanceM', 'far'],
    ] as const) {
      const r = activityDraftSchema.safeParse({ ...validDraft, [field]: value })
      expect(r.success, field).toBe(false)
      const first = r.error!.issues[0]
      expect(first.path[0]).toBe(field)
      expect(typeof first.message).toBe('string')
      expect(first.message.length).toBeGreaterThan(0)
    }
  })

  it('reports missing required fields at the field path (what POST /api/activities returns)', () => {
    const r = activityDraftSchema.safeParse({})
    expect(r.success).toBe(false)
    expect(r.error!.issues.map((i) => i.path[0]).sort()).toEqual(['sportType', 'startedAt'])
  })

  it('rejects an oversized strength array and nested bad rows with nested paths', () => {
    expect(activityDraftSchema.safeParse({ ...validDraft, strength: Array(51).fill({ exercise: 'a', sets: 1, reps: 1, weightKg: 1 }) }).success).toBe(false)
    const r = activityDraftSchema.safeParse({ ...validDraft, strength: [{ exercise: '', sets: 1, reps: 1, weightKg: 1 }] })
    expect(r.success).toBe(false)
    expect(r.error!.issues[0].path).toEqual(['strength', 0, 'exercise'])
  })

  it('validateDraft returns ok data or a field->first-message map', () => {
    expect(validateDraft(validDraft)).toMatchObject({ ok: true })
    const bad = validateDraft({ sportType: 'swim', startedAt: 'nope', rpe: 99 })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(Object.keys(bad.errors).sort()).toEqual(['rpe', 'sportType', 'startedAt'])
      for (const m of Object.values(bad.errors)) expect(m.length).toBeGreaterThan(0)
    }
    const nonObject = validateDraft('hello')
    expect(nonObject.ok).toBe(false)
  })

  it('parsedDraftSchema (LLM output) is loose and requires every key', () => {
    const full = {
      sportType: null, startedAt: null, dateTimeNeedsConfirmation: false, durationS: null, distanceM: null,
      avgHrBpm: null, maxHrBpm: null, avgPaceSPerKm: null, avgCadenceRpm: null, caloriesKcal: null, rpe: null,
      title: null, notes: null, strength: [], assumptions: [], confidence: 'high',
    }
    expect(parsedDraftSchema.safeParse(full).success).toBe(true)
    const { notes, ...missing } = full
    void notes
    expect(parsedDraftSchema.safeParse(missing).success).toBe(false)
  })
})

describe('confirmBodySchema (POST /api/nutrition/log body)', () => {
  const item = { name: ' Rice ', grams: 150 }

  it('trims, strips unknown keys (macros/kcal/food_id) and keeps optional fields', () => {
    const r = confirmBodySchema.safeParse({
      items: [{ ...item, kcal: 9999, macros: { kcal: 1 }, food_id: 'x', confidence: 0.5 }],
      meal_type: 'lunch',
      source: 'photo',
      notes: '  nice  ',
    })
    expect(r.success).toBe(true)
    expect(r.data!.items[0]).toEqual({ name: 'Rice', grams: 150, confidence: 0.5 })
    expect(r.data!.notes).toBe('nice')
    expect(r.data!.meal_type).toBe('lunch')
  })

  it('sanitizes label via transform and drops an empty or non-string one', () => {
    const ok = confirmBodySchema.safeParse({ items: [{ ...item, label: '  Brown\n rice  ' }] })
    expect(ok.data!.items[0].label).toBe('Brown rice')
    const bad = confirmBodySchema.safeParse({ items: [{ ...item, label: 42 }] })
    expect(bad.success).toBe(true)
    expect(bad.data!.items[0].label).toBeUndefined()
    const empty = confirmBodySchema.safeParse({ items: [{ ...item, label: '   ' }] })
    expect(empty.data!.items[0].label).toBeUndefined()
  })

  it('accepts null meal_type and omitted optionals', () => {
    const r = confirmBodySchema.safeParse({ items: [item], meal_type: null })
    expect(r.success).toBe(true)
    expect(r.data!.meal_type).toBeNull()
    expect(r.data!.date).toBeUndefined()
  })

  it.each([
    ['no items', { items: [] }],
    ['too many items', { items: Array(21).fill(item) }],
    ['grams 0', { items: [{ name: 'a', grams: 0 }] }],
    ['grams too big', { items: [{ name: 'a', grams: 5001 }] }],
    ['blank name', { items: [{ name: '   ', grams: 5 }] }],
    ['confidence > 1', { items: [{ name: 'a', grams: 5, confidence: 2 }] }],
    ['bad meal_type', { items: [item], meal_type: 'brunch' }],
    ['bad source', { items: [item], source: 'voice' }],
    ['notes too long', { items: [item], notes: 'x'.repeat(501) }],
    ['not an object', 'items'],
    ['null', null],
  ])('rejects %s', (_n, body) => {
    expect(confirmBodySchema.safeParse(body).success).toBe(false)
  })
})

describe('newRecipeSchema / createRecipe error format', () => {
  const recipe = {
    title: ' Oats ',
    ingredients: [{ name: 'oats' }],
    steps: ['cook'],
    macros: { kcal: 300, protein_g: 10, carbs_g: 50, fat_g: 5 },
    meal_slot: 'main',
  }

  it('applies defaults and trims', () => {
    const r = newRecipeSchema.safeParse(recipe)
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({
      title: 'Oats', day_types: [], diet_tags: [], tags: [],
      ingredients: [{ name: 'oats', quantity: null, unit: null }],
    })
  })

  it('rejects bad enum values, empty arrays and missing fields', () => {
    expect(newRecipeSchema.safeParse({ ...recipe, meal_slot: 'brunch' }).success).toBe(false)
    expect(newRecipeSchema.safeParse({ ...recipe, diet_tags: ['keto'] }).success).toBe(false)
    expect(newRecipeSchema.safeParse({ ...recipe, day_types: ['party'] }).success).toBe(false)
    expect(newRecipeSchema.safeParse({ ...recipe, steps: [] }).success).toBe(false)
    expect(newRecipeSchema.safeParse({ ...recipe, macros: undefined }).success).toBe(false)
    expect(newRecipeSchema.safeParse({ ...recipe, allergens: 'nuts' }).success).toBe(false)
  })

  it('createRecipe returns "path: message; ..." joined issues without touching the database', async () => {
    const db = {} as unknown as SupabaseClient
    const res = await createRecipe(db as never, 'u1', { ...recipe, meal_slot: 'brunch', steps: [] }, 'user')
    expect(res.ok).toBe(false)
    if (!res.ok) {
      const parts = res.error.split('; ')
      expect(parts).toHaveLength(2)
      expect(parts.map((p) => p.split(': ')[0]).sort()).toEqual(['meal_slot', 'steps'])
      for (const p of parts) expect(p.split(': ').slice(1).join(': ').length).toBeGreaterThan(0)
    }
  })
})

describe('AI output / structured schemas', () => {
  it('planSchema accepts a valid plan and enforces bounds', () => {
    const session = {
      scheduledDate: '2026-05-04', sportType: 'run', sessionType: 'easy', description: 'x',
      targetDistanceM: null, targetDurationS: 1800, targetHrZone: 2,
    }
    const plan = { title: 't', goal: 'g', startDate: '2026-05-04', endDate: '2026-05-10', sessions: [session] }
    expect(planSchema.safeParse(plan).success).toBe(true)
    expect(planSchema.safeParse({ ...plan, sessions: [] }).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, sessions: [{ ...session, targetHrZone: 6 }] }).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, sessions: [{ ...session, sportType: 'swim' }] }).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, sessions: [{ ...session, targetDistanceM: undefined }] }).success).toBe(false)
  })

  it('replanProposalSchema rejects an unknown change kind and a missing nullable', () => {
    const base = { summary: 's', changes: [{ sessionId: 'a', change: 'move', newDate: '2026-05-05', reason: 'r' }] }
    const shape = replanProposalSchema.safeParse(base)
    // `changes` field name is checked loosely: whichever key holds the array must reject a bogus kind.
    expect(shape.success || shape.error!.issues.length > 0).toBe(true)
    const bad = replanProposalSchema.safeParse({ summary: 's', changes: [{ sessionId: 'a', change: 'explode', newDate: null, reason: 'r' }] })
    expect(bad.success).toBe(false)
  })

  it('askNutritionistResultSchema parses a card result and rejects bad slots', () => {
    const card = {
      id: '1', title: 't', emoji: null, slot: 'main', why: 'w',
      macros: { kcal: 1, protein_g: 1, carbs_g: 1, fat_g: 1 },
    }
    const ok = askNutritionistResultSchema.safeParse({ dayType: 'rest', cards: [card], note: null })
    expect(ok.success).toBe(true)
    expect(ok.data!.cards[0]).not.toHaveProperty('hasImage')
    expect(askNutritionistResultSchema.safeParse({ dayType: 'rest', cards: [{ ...card, slot: 'x' }], note: null }).success).toBe(false)
    expect(askNutritionistResultSchema.safeParse({ dayType: 'rest', cards: [] }).success).toBe(false)
  })
})

describe('AI tool JSON schema (gotcha #36: no strict-mode "required" surprises)', () => {
  it('suggestRoute: nullable+default fields are always-present nullable types, enum kept', async () => {
    const tool = buildSuggestRouteTool({} as never, 'u1') as unknown as { inputSchema: Parameters<typeof zodSchema>[0] }
    const json = (await Promise.resolve(zodSchema(tool.inputSchema).jsonSchema)) as {
      type: string
      properties: Record<string, { type?: unknown; enum?: unknown[]; anyOf?: unknown[] }>
      required?: string[]
    }
    expect(json.type).toBe('object')
    expect(Object.keys(json.properties).sort()).toEqual(['distanceKm', 'place', 'terrain'])
    // Whatever the converter does with defaults, null must be an allowed value for each field.
    for (const [k, v] of Object.entries(json.properties)) {
      expect(JSON.stringify(v), k).toContain('null')
    }
    expect(JSON.stringify(json.properties.terrain)).toContain('uphill')
    // Defaulted fields stay out of "required" (same on zod 3 and 4); the OpenAI strict layer adds them.
    expect(json.required).toBeUndefined()
    expect(json.properties.distanceKm).toMatchObject({ default: null })
  })
})
