import { describe, expect, it } from 'vitest'
import { hasWebGL } from './webgl'

function docWith(getContext: (type: string) => unknown) {
  return { createElement: () => ({ getContext }) } as unknown as Document
}

describe('hasWebGL', () => {
  it('is true when webgl2 is available', () => {
    expect(hasWebGL(docWith((t) => (t === 'webgl2' ? {} : null)))).toBe(true)
  })
  it('is false when only WebGL1 is available (maplibre-gl v6 needs WebGL2)', () => {
    expect(hasWebGL(docWith((t) => (t === 'webgl' ? {} : null)))).toBe(false)
  })
  it('is false when no context can be created', () => {
    expect(hasWebGL(docWith(() => null))).toBe(false)
  })
  it('is false when getContext throws', () => {
    expect(
      hasWebGL(
        docWith(() => {
          throw new Error('boom')
        })
      )
    ).toBe(false)
  })
  it('is false without a document', () => {
    expect(hasWebGL(undefined)).toBe(false)
  })
})
