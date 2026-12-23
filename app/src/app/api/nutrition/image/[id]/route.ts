import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { RECIPE_IMAGE_BUCKET } from '@/lib/nutrition/images'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/nutrition/image/[id]
 * Streams a recipe's generated image. The recipe row is read with the user's session, so
 * private recipes stay private; the file is then read with the service role from the private bucket.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off
  if (!UUID.test(id)) return new NextResponse(null, { status: 404 })

  try {
    const { data: recipe } = await supabase.from('recipes').select('image_path').eq('id', id).maybeSingle()
    const path = (recipe as { image_path: string | null } | null)?.image_path
    if (!path) return new NextResponse(null, { status: 404 })
    const admin = await createAdminClient()
    const { data: blob, error } = await admin.storage.from(RECIPE_IMAGE_BUCKET).download(path)
    if (error || !blob) return new NextResponse(null, { status: 404 })
    return new NextResponse(await blob.arrayBuffer(), {
      headers: {
        'Content-Type': blob.type || 'image/png',
        // Images never change once generated (the path is per recipe).
        'Cache-Control': 'private, max-age=86400, immutable',
      },
    })
  } catch (e) {
    console.error('[nutrition/image/id]', e)
    return new NextResponse(null, { status: 500 })
  }
}
