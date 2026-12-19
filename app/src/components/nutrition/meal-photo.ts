/** Longest side sent to the server. Plenty for food recognition, keeps phone photos far below the 8 MB cap. */
export const MEAL_PHOTO_MAX_SIDE = 1280

/** Pure: size that fits `max` on the longest side, never upscaled. */
export function fitWithin(width: number, height: number, max: number = MEAL_PHOTO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Turn a picked photo into a small JPEG.
 *
 * The file is read into memory first: on mobile a picked file's OS handle can be revoked before a later
 * read (AGENTS.md gotcha 19). Re-encoding through a canvas also converts HEIC (where the browser can
 * decode it, e.g. Safari) to JPEG, since the server only accepts JPEG, PNG and WebP. Throws when the
 * browser cannot decode the image.
 */
export async function prepareMealPhoto(file: File): Promise<Blob> {
  const snapshot = new Blob([await file.arrayBuffer()], { type: file.type })
  const bitmap = await createImageBitmap(snapshot)
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) throw new Error('encode failed')
    return blob
  } finally {
    bitmap.close()
  }
}
