import { describe, expect, it } from 'vitest'
import { fakeAdmin, newState } from './__fixtures__'
import {
  listUserObjects,
  removeOwnedRecipeImages,
  removeUserFiles,
  StorageCleanupError,
  USER_BUCKETS,
} from './storage-cleanup'

const U = 'user-1'

describe('USER_BUCKETS', () => {
  it('is the three per-user-prefix buckets of migration 008', () => {
    expect([...USER_BUCKETS]).toEqual(['activities', 'nutrition', 'audio'])
  })
})

describe('listUserObjects', () => {
  it('walks sub-folders and reads every page', async () => {
    const s = newState()
    s.pageCap = 100
    s.files.activities = [
      ...Array.from({ length: 250 }, (_, i) => `${U}/activities/${String(i).padStart(4, '0')}.fit`),
      ...Array.from({ length: 120 }, (_, i) => `${U}/top-${String(i).padStart(3, '0')}.gpx`),
      `${U}/a/b/c/deep.tcx`,
      'user-2/activities/other.fit',
      'user-10/activities/prefix-lookalike.fit',
    ]
    const found = await listUserObjects(fakeAdmin(s) as never, 'activities', U)
    expect(found).toHaveLength(250 + 120 + 1)
    expect(found).toContain(`${U}/a/b/c/deep.tcx`)
    expect(found.every((p) => p.startsWith(`${U}/`))).toBe(true)
    // 250 entries need 3 pages in the folder, 121 need 2 pages at the top.
    expect(s.calls.filter((c) => c === 'storage.list:activities').length).toBeGreaterThanOrEqual(6)
  })

  it('returns nothing for an athlete without files', async () => {
    expect(await listUserObjects(fakeAdmin(newState()) as never, 'audio', U)).toEqual([])
  })

  it('throws a coded error that names no path when listing fails', async () => {
    const s = newState()
    s.files.audio = [`${U}/secret-name.webm`]
    s.fail.add('storage.list:audio')
    const err = await listUserObjects(fakeAdmin(s) as never, 'audio', U).catch((e) => e)
    expect(err).toBeInstanceOf(StorageCleanupError)
    expect(err.code).toBe('list_failed')
    expect(err.message).not.toContain('secret-name')
  })
})

describe('removeUserFiles', () => {
  it('removes in batches of 100 and counts per bucket, other athletes untouched', async () => {
    const s = newState()
    s.files.activities = Array.from({ length: 230 }, (_, i) => `${U}/activities/${i}.fit`)
    s.files.nutrition = [`${U}/meal.jpg`]
    s.files.audio = [`${U}/v/1.webm`, 'user-2/keep.webm']
    s.files.activities.push('user-2/activities/keep.fit')
    const counts = await removeUserFiles(fakeAdmin(s) as never, U)
    expect(counts).toEqual({ activities: 230, nutrition: 1, audio: 1 })
    expect(s.calls.filter((c) => c === 'storage.remove:activities')).toHaveLength(3)
    expect(s.files.activities).toEqual(['user-2/activities/keep.fit'])
    expect(s.files.audio).toEqual(['user-2/keep.webm'])
  })

  it('a failed remove throws remove_failed and leaves the rest for a retry', async () => {
    const s = newState()
    s.files.activities = [`${U}/a.fit`]
    s.files.nutrition = [`${U}/n.jpg`]
    s.failOnce.add('storage.remove:nutrition')
    await expect(removeUserFiles(fakeAdmin(s) as never, U)).rejects.toMatchObject({
      code: 'remove_failed',
    })
    expect(s.files.activities).toEqual([])
    expect(s.files.nutrition).toEqual([`${U}/n.jpg`])
    expect(await removeUserFiles(fakeAdmin(s) as never, U)).toEqual({
      activities: 0,
      nutrition: 1,
      audio: 0,
    })
  })
})

describe('removeOwnedRecipeImages', () => {
  it('removes only the images of recipes the athlete owns', async () => {
    const s = newState()
    s.db.recipes = [
      { id: 'r1', owner_id: U, image_path: 'r1.png' },
      { id: 'r2', owner_id: U, image_path: null },
      { id: 'r3', owner_id: 'user-2', image_path: 'r3.png' },
      { id: 'g1', owner_id: null, image_path: 'g1.webp' },
    ]
    s.files['recipe-images'] = ['r1.png', 'r3.png', 'g1.webp']
    expect(await removeOwnedRecipeImages(fakeAdmin(s) as never, U)).toBe(1)
    expect(s.files['recipe-images']).toEqual(['r3.png', 'g1.webp'])
  })

  it('throws read_recipes_failed when the recipes cannot be read', async () => {
    const s = newState()
    s.fail.add('db.select:recipes')
    await expect(removeOwnedRecipeImages(fakeAdmin(s) as never, U)).rejects.toMatchObject({
      code: 'read_recipes_failed',
    })
  })
})
