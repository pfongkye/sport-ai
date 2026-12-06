import { describe, it, expect, vi } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import {
  DEFAULT_DAILY_CAP,
  ensureRecipeImages,
  generateRecipeImage,
  imagePrompt,
  type ImageDeps,
} from './images'

const NOW = new Date('2025-06-02T10:00:00Z')
const recipe = (id: string, over = {}) => ({
  id,
  title: `Dish ${id}`,
  ingredients: [{ name: 'rice', quantity: 1, unit: 'cup' }],
  image_path: null as string | null,
  ...over,
})

function setup(tables: Record<string, Record<string, unknown>[]> = {}, opts: { failInsertCode?: string } = {}) {
  const fake = makeFakeSupabase({ tables: { recipes: [recipe('r1'), recipe('r2'), recipe('r3')], ...tables } })
  const upload = vi.fn(async () => ({ error: null }))
  const base = fake.client as unknown as { from: (t: string) => Record<string, unknown> }
  const admin = {
    from: (t: string) => {
      const c = base.from(t)
      if (t === 'recipe_image_generations' && opts.failInsertCode) {
        c.insert = () => ({
          select: () => ({
            single: async () => ({ data: null, error: { code: opts.failInsertCode, message: 'dup' } }),
          }),
        })
      }
      return c
    },
    storage: { from: () => ({ upload }) },
  }
  return { admin: admin as never, tables: fake.tables, upload }
}

const deps = (over: Partial<ImageDeps> = {}): ImageDeps & { generate: ReturnType<typeof vi.fn> } => ({
  canGenerate: async () => true,
  generate: vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png' })),
  now: () => NOW,
  ...over,
}) as never

describe('imagePrompt', () => {
  it('keeps the fixed top-down style and names the dish', () => {
    const p = imagePrompt(recipe('r1', { title: 'Lemon salmon' }))
    expect(p).toContain('Top-down food photography')
    expect(p).toContain('neutral')
    expect(p).toContain('Lemon salmon')
    expect(p).toContain('rice')
  })
})

describe('generateRecipeImage', () => {
  it('generates, uploads, saves image_path and marks the claim done', async () => {
    const { admin, tables, upload } = setup()
    const d = deps()
    expect(await generateRecipeImage(admin, 'u1', recipe('r1'), d)).toBe('generated')
    expect(d.generate).toHaveBeenCalledOnce()
    expect(upload).toHaveBeenCalledWith('r1.png', expect.any(Uint8Array), { contentType: 'image/png', upsert: true })
    expect(tables.recipes.find((r) => r.id === 'r1')?.image_path).toBe('r1.png')
    expect(tables.recipe_image_generations).toMatchObject([{ user_id: 'u1', recipe_id: 'r1', status: 'done' }])
  })

  it('does nothing when the recipe already has an image (once per recipe)', async () => {
    const { admin, tables } = setup()
    const d = deps()
    expect(await generateRecipeImage(admin, 'u1', recipe('r1', { image_path: 'r1.png' }), d)).toBe('exists')
    expect(d.generate).not.toHaveBeenCalled()
    expect(tables.recipe_image_generations ?? []).toHaveLength(0)
  })

  it('keeps the placeholder when no model is available, without using the cap', async () => {
    const { admin, tables } = setup()
    const d = deps({ canGenerate: async () => false })
    expect(await generateRecipeImage(admin, 'u1', recipe('r1'), d)).toBe('no-model')
    expect(d.generate).not.toHaveBeenCalled()
    expect(tables.recipe_image_generations ?? []).toHaveLength(0)
  })

  it('stops at the per-user daily cap but not for another user or another day', async () => {
    const today = NOW.toISOString()
    const rows = Array.from({ length: DEFAULT_DAILY_CAP }, (_, i) => ({
      id: `g${i}`, user_id: 'u1', recipe_id: `x${i}`, status: 'done', created_at: today,
    }))
    const yesterday = { id: 'old', user_id: 'u2', recipe_id: 'y', status: 'done', created_at: '2025-06-01T23:00:00.000Z' }
    const { admin } = setup({ recipe_image_generations: [...rows, yesterday] })
    const d = deps()
    expect(await generateRecipeImage(admin, 'u1', recipe('r1'), d)).toBe('capped')
    expect(d.generate).not.toHaveBeenCalled()
    expect(await generateRecipeImage(admin, 'u2', recipe('r1'), d)).toBe('generated')
  })

  it('honours a custom cap and counts failed attempts', async () => {
    const { admin } = setup({
      recipe_image_generations: [{ id: 'g', user_id: 'u1', recipe_id: 'x', status: 'failed', created_at: NOW.toISOString() }],
    })
    expect(await generateRecipeImage(admin, 'u1', recipe('r1'), deps({ dailyCap: 1 }))).toBe('capped')
  })

  it('does not generate when another request already claimed the recipe', async () => {
    const { admin } = setup({}, { failInsertCode: '23505' })
    const d = deps()
    expect(await generateRecipeImage(admin, 'u1', recipe('r1'), d)).toBe('busy')
    expect(d.generate).not.toHaveBeenCalled()
  })

  it('returns failed (never throws) when the provider errors, and marks the claim failed', async () => {
    const { admin, tables } = setup()
    const d = deps({ generate: vi.fn(async () => { throw new Error('boom') }) })
    expect(await generateRecipeImage(admin, 'u1', recipe('r1'), d)).toBe('failed')
    expect(tables.recipe_image_generations).toMatchObject([{ status: 'failed' }])
    expect(tables.recipes.find((r) => r.id === 'r1')?.image_path).toBeNull()
  })
})

describe('ensureRecipeImages', () => {
  it('skips recipes that have an image and stops when the cap is reached', async () => {
    const { admin, upload } = setup()
    const d = deps({ dailyCap: 1 })
    await ensureRecipeImages(admin, 'u1', [recipe('r1', { image_path: 'r1.png' }), recipe('r2'), recipe('r3')], d)
    expect(d.generate).toHaveBeenCalledOnce()
    expect(upload).toHaveBeenCalledOnce()
  })
})
