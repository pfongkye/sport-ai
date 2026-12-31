/**
 * Storage files of one athlete, for account deletion (spec account-deletion, Req 3.2).
 *
 * The cascade on `auth.users` does not touch Storage, so the files are removed here, before the
 * auth user is deleted. Everything runs with the service-role client.
 *
 * Two kinds of bucket (migrations 008 and 022):
 *  - `USER_BUCKETS`: objects live under `<user_id>/`. Listed recursively and removed.
 *  - `recipe-images`: objects are `<recipe_id>.<ext>`, shared by recipe, not by user. Only the images
 *    of recipes the athlete owns are removed (`recipes.image_path`, `owner_id = user`). Global recipes
 *    have `owner_id` null and are never touched.
 *
 * `storage-buckets.test.ts` fails when a migration creates a bucket that is in neither list.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

/** Buckets whose objects are stored under `<user_id>/`. */
export const USER_BUCKETS = ['activities', 'nutrition', 'audio'] as const

/** Bucket of the recipe pictures. Handled by `removeOwnedRecipeImages`, not by prefix. */
export const RECIPE_IMAGES_BUCKET = 'recipe-images'

/** Every bucket this module cleans. The Req 5.2 test compares migrations with this list. */
export const HANDLED_BUCKETS: readonly string[] = [...USER_BUCKETS, RECIPE_IMAGES_BUCKET]

/** Storage `list` returns at most 100 entries per call by default. */
export const LIST_PAGE_SIZE = 100
/** Paths removed per `remove` call. */
export const REMOVE_BATCH_SIZE = 100
/** Safety stop for a malformed listing (a folder that lists itself). */
const MAX_FOLDER_DEPTH = 10

/** A failure with a short code. The message never carries a file name, a path or Storage's text. */
export class StorageCleanupError extends Error {
  constructor(
    readonly code: string,
    readonly bucket: string
  ) {
    super(`storage cleanup failed: ${code}`)
    this.name = 'StorageCleanupError'
  }
}

/** Loose client type: the bucket names and table are strings here. */
type Admin = SupabaseClient<never, never, never>

/**
 * All object paths under `<userId>/` of one bucket. `list` shows one folder level per call, and a
 * folder is an entry without an `id`. Folders are walked breadth first, every page of each folder
 * is read. Paths are all collected before anything is removed, so paging is not shifted by removals.
 */
export async function listUserObjects(
  admin: Admin,
  bucket: string,
  userId: string
): Promise<string[]> {
  const files: string[] = []
  let level = [userId]
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MAX_FOLDER_DEPTH) throw new StorageCleanupError('too_deep', bucket)
    const next: string[] = []
    for (const folder of level) {
      for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
        const { data, error } = await admin.storage.from(bucket).list(folder, {
          limit: LIST_PAGE_SIZE,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        })
        if (error) throw new StorageCleanupError('list_failed', bucket)
        for (const entry of data ?? []) {
          const path = `${folder}/${entry.name}`
          if (entry.id === null || entry.id === undefined) next.push(path)
          else files.push(path)
        }
        if ((data?.length ?? 0) < LIST_PAGE_SIZE) break
      }
    }
    level = next
  }
  return files
}

/** Remove paths in batches. Returns how many were sent for removal. */
export async function removeObjects(
  admin: Admin,
  bucket: string,
  paths: string[]
): Promise<number> {
  for (let i = 0; i < paths.length; i += REMOVE_BATCH_SIZE) {
    const { error } = await admin.storage.from(bucket).remove(paths.slice(i, i + REMOVE_BATCH_SIZE))
    if (error) throw new StorageCleanupError('remove_failed', bucket)
  }
  return paths.length
}

/** Remove every object under `<userId>/` in each of `USER_BUCKETS`. Returns the count per bucket. */
export async function removeUserFiles(
  admin: Admin,
  userId: string
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const bucket of USER_BUCKETS) {
    counts[bucket] = await removeObjects(admin, bucket, await listUserObjects(admin, bucket, userId))
  }
  return counts
}

/** Remove the `recipe-images` objects of the recipes this athlete owns. Returns the count. */
export async function removeOwnedRecipeImages(admin: Admin, userId: string): Promise<number> {
  const { data, error } = await admin
    .from('recipes' as never)
    .select('image_path')
    .eq('owner_id', userId)
    .not('image_path', 'is', null)
  if (error) throw new StorageCleanupError('read_recipes_failed', RECIPE_IMAGES_BUCKET)
  const paths = ((data ?? []) as unknown as Array<{ image_path: string | null }>)
    .map((r) => r.image_path)
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
  return removeObjects(admin, RECIPE_IMAGES_BUCKET, paths)
}
