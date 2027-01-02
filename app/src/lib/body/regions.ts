/**
 * Body map regions (spec: .kiro/specs/athlete-profile-body-map, Req 4.7, 4.8, 4.16).
 *
 * The regions follow the body areas of Table 4 in Bahr R et al., "International Olympic Committee
 * consensus statement: methods for recording and reporting of epidemiological data on injury and
 * illness in sport 2020", Br J Sports Med 2020;54(7):372-389. Only the area names are used. The
 * body regions also follow the Orchard Sports Injury and Illness Classification System (OSIICS),
 * which is free to use with acknowledgement. The acknowledgement line is shown in the app.
 *
 * Ids are stable and never change once released. The side is part of the id and is the athlete's
 * own left or right. `view` is where the region is drawn: F front, B back, FB both.
 * `ioc_area` is the IOC 2020 body area of the region: the buttock belongs to lumbosacral (Table 4),
 * and the thigh and lower-leg splits belong to one area each.
 *
 * The same ids are in the CHECK of `region_soreness` (supabase/migrations/037_region_soreness.sql).
 * region-soreness-migration.test.ts keeps both lists equal.
 */

export type RegionGroup = 'head_neck' | 'upper_limb' | 'trunk' | 'lower_limb'
export type RegionSide = 'left' | 'right'
export type RegionView = 'F' | 'B' | 'FB'
export type IocArea =
  | 'head'
  | 'neck'
  | 'shoulder'
  | 'upper_arm'
  | 'elbow'
  | 'forearm'
  | 'wrist'
  | 'hand'
  | 'chest'
  | 'abdomen'
  | 'thoracic_spine'
  | 'lumbosacral'
  | 'hip_groin'
  | 'thigh'
  | 'knee'
  | 'lower_leg'
  | 'ankle'
  | 'foot'

/** Muscle sub-areas. They exist only for the exposure hint: never tappable, never stored (Req 4.8). */
export type MuscleSubArea = 'quadriceps' | 'gastrocnemius' | 'soleus'

export interface BodyRegion {
  id: string
  ioc_area: IocArea
  group: RegionGroup
  side: RegionSide | null
  view: RegionView
  label: { en: string; fr: string }
  /** Sub-areas drawn inside this region, for the exposure hint only. */
  subAreas?: readonly MuscleSubArea[]
}

const SUB_AREAS: Record<string, readonly MuscleSubArea[]> = {
  thigh_front_left: ['quadriceps'],
  thigh_front_right: ['quadriceps'],
  lower_leg_back_left: ['gastrocnemius', 'soleus'],
  lower_leg_back_right: ['gastrocnemius', 'soleus'],
}

const BASE_REGIONS = [
  {
    id: 'head',
    ioc_area: 'head',
    group: 'head_neck',
    side: null,
    view: 'FB',
    label: { en: 'Head', fr: 'Tête' },
  },
  {
    id: 'neck',
    ioc_area: 'neck',
    group: 'head_neck',
    side: null,
    view: 'FB',
    label: { en: 'Neck', fr: 'Cou' },
  },
  {
    id: 'chest',
    ioc_area: 'chest',
    group: 'trunk',
    side: null,
    view: 'F',
    label: { en: 'Chest', fr: 'Poitrine' },
  },
  {
    id: 'abdomen',
    ioc_area: 'abdomen',
    group: 'trunk',
    side: null,
    view: 'F',
    label: { en: 'Abdomen', fr: 'Abdomen' },
  },
  {
    id: 'thoracic_spine',
    ioc_area: 'thoracic_spine',
    group: 'trunk',
    side: null,
    view: 'B',
    label: { en: 'Upper and mid back', fr: 'Haut et milieu du dos' },
  },
  {
    id: 'lumbosacral',
    ioc_area: 'lumbosacral',
    group: 'trunk',
    side: null,
    view: 'B',
    label: { en: 'Lower back', fr: 'Bas du dos' },
  },
  {
    id: 'shoulder_left',
    ioc_area: 'shoulder',
    group: 'upper_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Shoulder, left', fr: 'Épaule, gauche' },
  },
  {
    id: 'shoulder_right',
    ioc_area: 'shoulder',
    group: 'upper_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Shoulder, right', fr: 'Épaule, droite' },
  },
  {
    id: 'upper_arm_left',
    ioc_area: 'upper_arm',
    group: 'upper_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Upper arm, left', fr: 'Bras, gauche' },
  },
  {
    id: 'upper_arm_right',
    ioc_area: 'upper_arm',
    group: 'upper_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Upper arm, right', fr: 'Bras, droite' },
  },
  {
    id: 'elbow_left',
    ioc_area: 'elbow',
    group: 'upper_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Elbow, left', fr: 'Coude, gauche' },
  },
  {
    id: 'elbow_right',
    ioc_area: 'elbow',
    group: 'upper_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Elbow, right', fr: 'Coude, droite' },
  },
  {
    id: 'forearm_left',
    ioc_area: 'forearm',
    group: 'upper_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Forearm, left', fr: 'Avant-bras, gauche' },
  },
  {
    id: 'forearm_right',
    ioc_area: 'forearm',
    group: 'upper_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Forearm, right', fr: 'Avant-bras, droite' },
  },
  {
    id: 'wrist_left',
    ioc_area: 'wrist',
    group: 'upper_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Wrist, left', fr: 'Poignet, gauche' },
  },
  {
    id: 'wrist_right',
    ioc_area: 'wrist',
    group: 'upper_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Wrist, right', fr: 'Poignet, droite' },
  },
  {
    id: 'hand_left',
    ioc_area: 'hand',
    group: 'upper_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Hand, left', fr: 'Main, gauche' },
  },
  {
    id: 'hand_right',
    ioc_area: 'hand',
    group: 'upper_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Hand, right', fr: 'Main, droite' },
  },
  {
    id: 'buttock_left',
    ioc_area: 'lumbosacral',
    group: 'trunk',
    side: 'left',
    view: 'B',
    label: { en: 'Buttock, left', fr: 'Fessier, gauche' },
  },
  {
    id: 'buttock_right',
    ioc_area: 'lumbosacral',
    group: 'trunk',
    side: 'right',
    view: 'B',
    label: { en: 'Buttock, right', fr: 'Fessier, droite' },
  },
  {
    id: 'hip_groin_left',
    ioc_area: 'hip_groin',
    group: 'lower_limb',
    side: 'left',
    view: 'F',
    label: { en: 'Hip and groin, left', fr: 'Hanche et aine, gauche' },
  },
  {
    id: 'hip_groin_right',
    ioc_area: 'hip_groin',
    group: 'lower_limb',
    side: 'right',
    view: 'F',
    label: { en: 'Hip and groin, right', fr: 'Hanche et aine, droite' },
  },
  {
    id: 'thigh_front_left',
    ioc_area: 'thigh',
    group: 'lower_limb',
    side: 'left',
    view: 'F',
    label: { en: 'Front of thigh, left', fr: 'Avant de la cuisse, gauche' },
  },
  {
    id: 'thigh_front_right',
    ioc_area: 'thigh',
    group: 'lower_limb',
    side: 'right',
    view: 'F',
    label: { en: 'Front of thigh, right', fr: 'Avant de la cuisse, droite' },
  },
  {
    id: 'thigh_back_left',
    ioc_area: 'thigh',
    group: 'lower_limb',
    side: 'left',
    view: 'B',
    label: { en: 'Back of thigh, left', fr: 'Arrière de la cuisse, gauche' },
  },
  {
    id: 'thigh_back_right',
    ioc_area: 'thigh',
    group: 'lower_limb',
    side: 'right',
    view: 'B',
    label: { en: 'Back of thigh, right', fr: 'Arrière de la cuisse, droite' },
  },
  {
    id: 'knee_left',
    ioc_area: 'knee',
    group: 'lower_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Knee, left', fr: 'Genou, gauche' },
  },
  {
    id: 'knee_right',
    ioc_area: 'knee',
    group: 'lower_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Knee, right', fr: 'Genou, droite' },
  },
  {
    id: 'lower_leg_front_left',
    ioc_area: 'lower_leg',
    group: 'lower_limb',
    side: 'left',
    view: 'F',
    label: { en: 'Shin, left', fr: 'Tibia, gauche' },
  },
  {
    id: 'lower_leg_front_right',
    ioc_area: 'lower_leg',
    group: 'lower_limb',
    side: 'right',
    view: 'F',
    label: { en: 'Shin, right', fr: 'Tibia, droite' },
  },
  {
    id: 'lower_leg_back_left',
    ioc_area: 'lower_leg',
    group: 'lower_limb',
    side: 'left',
    view: 'B',
    label: { en: 'Calf, left', fr: 'Mollet, gauche' },
  },
  {
    id: 'lower_leg_back_right',
    ioc_area: 'lower_leg',
    group: 'lower_limb',
    side: 'right',
    view: 'B',
    label: { en: 'Calf, right', fr: 'Mollet, droite' },
  },
  {
    id: 'ankle_left',
    ioc_area: 'ankle',
    group: 'lower_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Ankle, left', fr: 'Cheville, gauche' },
  },
  {
    id: 'ankle_right',
    ioc_area: 'ankle',
    group: 'lower_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Ankle, right', fr: 'Cheville, droite' },
  },
  {
    id: 'foot_left',
    ioc_area: 'foot',
    group: 'lower_limb',
    side: 'left',
    view: 'FB',
    label: { en: 'Foot, left', fr: 'Pied, gauche' },
  },
  {
    id: 'foot_right',
    ioc_area: 'foot',
    group: 'lower_limb',
    side: 'right',
    view: 'FB',
    label: { en: 'Foot, right', fr: 'Pied, droite' },
  },
] as const satisfies readonly Omit<BodyRegion, 'subAreas'>[]

export type RegionId = (typeof BASE_REGIONS)[number]['id']

export const REGIONS: readonly BodyRegion[] = BASE_REGIONS.map((r) =>
  SUB_AREAS[r.id] ? { ...r, subAreas: SUB_AREAS[r.id] } : r
)

export const REGION_IDS: readonly RegionId[] = BASE_REGIONS.map((r) => r.id)

const BY_ID: ReadonlyMap<string, BodyRegion> = new Map(REGIONS.map((r) => [r.id, r]))

export function isRegionId(value: unknown): value is RegionId {
  return typeof value === 'string' && BY_ID.has(value)
}

export function regionById(id: string): BodyRegion | undefined {
  return BY_ID.get(id)
}

export function regionLabel(id: string, lang: 'en' | 'fr'): string {
  return BY_ID.get(id)?.label[lang] ?? id
}

export function regionsByGroup(group: RegionGroup): BodyRegion[] {
  return REGIONS.filter((r) => r.group === group)
}

export function regionsByIocArea(area: IocArea): BodyRegion[] {
  return REGIONS.filter((r) => r.ioc_area === area)
}

/** Region ids that carry a muscle sub-area. */
export function regionsWithSubArea(sub: MuscleSubArea): RegionId[] {
  return REGIONS.filter((r) => r.subAreas?.includes(sub)).map((r) => r.id as RegionId)
}
