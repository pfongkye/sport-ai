/**
 * WebGL capability check. maplibre-gl v6 creates its context with
 * `canvas.getContext('webgl2')` only and throws GPUInitializationError
 * otherwise, so WebGL1-only browsers cannot show the basemap: this must test
 * WebGL2 and must NOT accept 'webgl' (AGENTS.md #80).
 */
export function hasWebGL(doc: Pick<Document, 'createElement'> | undefined = globalThis.document): boolean {
  if (!doc) return false
  try {
    const canvas = doc.createElement('canvas')
    return !!canvas.getContext('webgl2')
  } catch {
    return false
  }
}
