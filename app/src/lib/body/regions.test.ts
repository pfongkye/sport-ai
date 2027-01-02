import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  REGIONS,
  REGION_IDS,
  isRegionId,
  regionById,
  regionLabel,
  regionsByGroup,
  regionsByIocArea,
  regionsWithSubArea,
} from './regions'

describe('regions (Req 4.7, 4.8)', () => {
  it('has 36 unique snake case ids: 6 midline and 15 pairs', () => {
    expect(REGION_IDS).toHaveLength(36)
    expect(new Set(REGION_IDS).size).toBe(36)
    for (const id of REGION_IDS) expect(id).toMatch(/^[a-z]+(_[a-z]+)*$/)
    expect(REGIONS.filter((r) => r.side === null).map((r) => r.id)).toEqual([
      'head',
      'neck',
      'chest',
      'abdomen',
      'thoracic_spine',
      'lumbosacral',
    ])
    expect(REGIONS.filter((r) => r.side !== null)).toHaveLength(30)
  })

  it('puts the side in the id and the field, and nowhere else', () => {
    for (const r of REGIONS) {
      if (r.side === null) expect(r.id).not.toMatch(/_(left|right)$/)
      else expect(r.id.endsWith(`_${r.side}`)).toBe(true)
    }
    for (const r of REGIONS.filter((x) => x.side === 'left')) {
      const twin = regionById(r.id.replace(/_left$/, '_right'))
      expect(twin).toBeDefined()
      expect(twin).toMatchObject({ group: r.group, ioc_area: r.ioc_area, view: r.view })
    }
  })

  it('maps the buttock to the IOC area lumbosacral (Decision 3)', () => {
    expect(regionById('buttock_left')?.ioc_area).toBe('lumbosacral')
    expect(regionById('buttock_right')?.ioc_area).toBe('lumbosacral')
    expect(regionsByIocArea('lumbosacral').map((r) => r.id)).toEqual([
      'lumbosacral',
      'buttock_left',
      'buttock_right',
    ])
    expect(regionsByIocArea('thigh')).toHaveLength(4)
    expect(regionsByIocArea('lower_leg')).toHaveLength(4)
  })

  it('has a group, a view, and an en and fr label for every region', () => {
    for (const r of REGIONS) {
      expect(['head_neck', 'upper_limb', 'trunk', 'lower_limb']).toContain(r.group)
      expect(['F', 'B', 'FB']).toContain(r.view)
      expect(r.label.en.length).toBeGreaterThan(0)
      expect(r.label.fr.length).toBeGreaterThan(0)
    }
    expect(regionLabel('knee_left', 'fr')).toBe('Genou, gauche')
    expect(regionLabel('unknown', 'en')).toBe('unknown')
    expect(new Set(REGIONS.map((r) => r.label.en)).size).toBe(36)
    expect(new Set(REGIONS.map((r) => r.label.fr)).size).toBe(36)
  })

  it('groups: 2 head and neck, 12 upper limb, 6 trunk, 16 lower limb', () => {
    expect(regionsByGroup('head_neck')).toHaveLength(2)
    expect(regionsByGroup('upper_limb')).toHaveLength(12)
    expect(regionsByGroup('trunk')).toHaveLength(6)
    expect(regionsByGroup('lower_limb')).toHaveLength(16)
  })

  it('carries sub-areas only on thigh_front and lower_leg_back, for the exposure hint', () => {
    expect(regionsWithSubArea('quadriceps')).toEqual(['thigh_front_left', 'thigh_front_right'])
    expect(regionsWithSubArea('gastrocnemius')).toEqual([
      'lower_leg_back_left',
      'lower_leg_back_right',
    ])
    expect(regionsWithSubArea('soleus')).toEqual(['lower_leg_back_left', 'lower_leg_back_right'])
    expect(REGIONS.filter((r) => r.subAreas).length).toBe(4)
  })

  it('isRegionId accepts only listed ids', () => {
    expect(isRegionId('head')).toBe(true)
    for (const bad of ['Head', 'knee', 'thigh_front', 'quadriceps', '', null, 3, undefined])
      expect(isRegionId(bad)).toBe(false)
  })

  it('uses no OSIICS code letters: every ioc_area is a plain area name', () => {
    for (const r of REGIONS) expect(r.ioc_area).toMatch(/^[a-z]+(_[a-z]+)*$/)
    const src = readFileSync(resolve(__dirname, 'regions.ts'), 'utf8')
    expect(src).not.toMatch(/\b(code|codes)\s*[:=]/i)
  })
})

describe('region ids everywhere', () => {
  it('no migration other than 037 lists region ids', () => {
    const dir = resolve(__dirname, '../../../../supabase/migrations')
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && !n.startsWith('037_'))) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toContain("'thoracic_spine'")
    }
  })
})
