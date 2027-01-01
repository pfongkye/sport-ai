// Deterministic fixtures served by the stub Supabase server (e2e/support/stub-supabase.mjs).
// Keep these static (fixed dates, no Date.now()) so screenshots are reproducible.

export const USER = {
  id: '00000000-0000-4000-8000-000000000001',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'e2e@example.com',
  app_metadata: { provider: 'google', providers: ['google'] },
  user_metadata: { full_name: 'E2E Athlete' },
  created_at: '2025-01-01T00:00:00Z',
}

const act = (n, sport, day, extra = {}) => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
  user_id: USER.id,
  sport_type: sport,
  source: 'strava',
  started_at: `2025-06-${String(day).padStart(2, '0')}T06:30:00Z`,
  duration_s: 3000 + n * 240,
  distance_m: 8000 + n * 1300,
  elevation_gain_m: 40 + n * 12,
  avg_hr_bpm: 148 + n,
  avg_pace_s_per_km: 330 + n * 3,
  avg_cadence_rpm: 168,
  training_load: 55 + n * 4,
  notes: n === 2 ? 'A very long note to make sure long free text wraps instead of pushing the layout wider than the viewport on small phones.' : null,
  ...extra,
})

export const ACTIVITIES = [
  act(1, 'run', 20),
  act(2, 'run', 18, { title: 'Extra long activity title that should truncate or wrap without causing horizontal scroll' }),
  act(3, 'cycle', 15),
  act(4, 'swim', 12),
  act(5, 'run', 9),
  act(6, 'cycle', 5),
]

export const PROFILE = {
  id: USER.id,
  display_name: 'Alex',
  primary_goal: 'Run a sub-4h marathon',
  sport_prefs: ['run', 'cycle'],
  home_lat: 44.8378,
  home_lng: -0.5792,
  home_label: 'Bordeaux, France',
}

// Nutrition: one recipe per timing slot (the ranking has a single candidate per slot, so the page is deterministic).
const recipe = (n, over) => ({
  id: `5eed0000-0000-4000-8000-00000000e${String(n).padStart(3, '0')}`,
  owner_id: null,
  description: null,
  day_types: ['rest', 'easy', 'quality', 'long', 'strength'],
  diet_tags: ['vegetarian', 'vegan', 'pescatarian', 'omnivore'],
  allergens: [],
  tags: [],
  image_path: null,
  source: 'seed',
  visibility: 'global',
  parent_recipe_id: null,
  created_at: '2025-01-01T00:00:00Z',
  ...over,
})
export const RECIPES = [
  recipe(1, {
    title: 'Banana oat pancakes with honey and a very long recipe title that must wrap on narrow phones',
    emoji: '🥞',
    meal_slot: 'pre',
    description: 'Quick carbs two hours before a session.',
    macros: { kcal: 420, protein_g: 14, carbs_g: 78, fat_g: 7 },
    ingredients: [
      { name: 'rolled oats', quantity: 60, unit: 'g' },
      { name: 'banana', quantity: 1, unit: null },
      { name: 'honey', quantity: 1, unit: 'tbsp' },
    ],
    steps: ['Mash the banana and mix with the oats.', 'Cook in a pan for 3 minutes per side.'],
  }),
  recipe(2, {
    title: 'Rice and date energy balls',
    emoji: '🍙',
    meal_slot: 'during',
    macros: { kcal: 180, protein_g: 3, carbs_g: 38, fat_g: 2 },
    ingredients: [{ name: 'sticky rice', quantity: 100, unit: 'g' }, { name: 'dates', quantity: 4, unit: null }],
    steps: ['Blend and roll into balls.'],
  }),
  recipe(3, {
    title: 'Chocolate milk recovery shake',
    emoji: '🥛',
    meal_slot: 'post',
    macros: { kcal: 380, protein_g: 28, carbs_g: 52, fat_g: 7 },
    ingredients: [{ name: 'milk', quantity: 400, unit: 'ml' }, { name: 'cocoa', quantity: 1, unit: 'tbsp' }],
    steps: ['Shake everything together.'],
  }),
  recipe(4, {
    title: 'Lemon salmon with quinoa',
    emoji: '🐟',
    meal_slot: 'main',
    macros: { kcal: 640, protein_g: 42, carbs_g: 62, fat_g: 22 },
    ingredients: [{ name: 'salmon fillet', quantity: 150, unit: 'g' }, { name: 'quinoa', quantity: 80, unit: 'g' }],
    steps: ['Roast the salmon for 12 minutes.', 'Serve over cooked quinoa.'],
  }),
]
// French text of the fixture recipes. The main-meal recipe (RECIPES[3]) has French content too, but the stub hides
// it for `-pending-` tokens so the page shows it in English with a "Translating" note until the poll resolves.
const fr = (r, title, description, ingredients, steps) => ({
  recipe_id: r.id,
  locale: 'fr',
  title,
  description,
  ingredients,
  steps,
  source: 'seed',
})
export const RECIPE_TRANSLATIONS = [
  fr(
    RECIPES[0],
    'Pancakes banane avoine au miel avec un titre de recette très long qui doit passer à la ligne sur petit écran',
    'Des glucides rapides deux heures avant une séance.',
    [{ name: "flocons d'avoine", unit: 'g' }, { name: 'banane', unit: null }, { name: 'miel', unit: 'c. à s.' }],
    ["Écrasez la banane et mélangez-la à l'avoine.", 'Faites cuire à la poêle 3 minutes de chaque côté.']
  ),
  fr(
    RECIPES[1],
    'Boules énergétiques riz et dattes',
    null,
    [{ name: 'riz gluant', unit: 'g' }, { name: 'dattes', unit: null }],
    ['Mixez et formez des boules.']
  ),
  fr(
    RECIPES[2],
    'Shake de récupération au lait chocolaté',
    null,
    [{ name: 'lait', unit: 'ml' }, { name: 'cacao', unit: 'c. à s.' }],
    ['Secouez le tout ensemble.']
  ),
  fr(
    RECIPES[3],
    'Saumon au citron et quinoa',
    null,
    [{ name: 'filet de saumon', unit: 'g' }, { name: 'quinoa', unit: 'g' }],
    ['Faites rôtir le saumon 12 minutes.', 'Servez sur du quinoa cuit.']
  ),
]
// The post-session shake is already a favorite so the Favorites tab has content.
export const RECIPE_LIKES = [{ user_id: USER.id, recipe_id: RECIPES[2].id, created_at: '2025-06-01T00:00:00Z' }]
export const NUTRITION_PREFERENCES = [
  { user_id: USER.id, diet: 'omnivore', allergies: [], dislikes: ['mushrooms'], cuisines: ['italian'] },
]

// One long run today for `e2e-nutrition-` tokens (a long day uses all four timing slots).
// `withRide` adds a 3 h ride the same day (during-exercise band "up to 90 g/h").
export function nutritionSessions(now = new Date(), withRide = false) {
  const sessions = [
    {
      id: '00000000-0000-4000-8000-0000000004aa',
      user_id: USER.id,
      scheduled_date: now.toISOString().slice(0, 10),
      sport_type: 'run',
      session_type: 'long run',
      description: 'Long steady run.',
      target_distance_m: 20000,
      target_duration_s: 6600,
      target_hr_zone: 2,
      status: 'pending',
    },
  ]
  if (withRide) {
    sessions.push({
      id: '00000000-0000-4000-8000-0000000004ab',
      user_id: USER.id,
      scheduled_date: now.toISOString().slice(0, 10),
      sport_type: 'cycle',
      session_type: 'long ride',
      description: 'Long ride.',
      target_distance_m: 90000,
      target_duration_s: 10800,
      target_hr_zone: 2,
      status: 'pending',
    })
  }
  return sessions
}

// table name -> rows. Missing tables return [].
export const TABLES = {
  profiles: [PROFILE],
  activities: ACTIVITIES,
  strava_connections: [],
  activity_streams: [],
  recipes: RECIPES,
  recipe_translations: RECIPE_TRANSLATIONS,
  recipe_likes: RECIPE_LIKES,
  user_nutrition_preferences: NUTRITION_PREFERENCES,
}

// GPS stream for an activity detail page (opt-in: tokens starting with `e2e-gps-`; other users get no
// streams, so their activity pages show no map). Rows are { t seconds, v: [lat, lng] } (lat-first).
export const gpsStreams = (stepSeconds = 50) => [
  {
    stream_type: 'latlng',
    data: Array.from({ length: 60 }, (_, i) => {
      const a = (i / 59) * 2 * Math.PI
      return { t: i * stepSeconds, v: [44.8378 + 0.006 * Math.sin(a), -0.5792 + 0.012 * (1 - Math.cos(a))] }
    }),
  },
  // Heart rate and pace on the same clock (playback readout).
  { stream_type: 'heartrate', data: Array.from({ length: 60 }, (_, i) => ({ t: i * stepSeconds, v: 120 + i })) },
  { stream_type: 'pace', data: Array.from({ length: 60 }, (_, i) => ({ t: i * stepSeconds, v: 300 })) },
]
// 59 steps: default 2950 s (49:10), `e2e-gps-short-` 590 s (about 10 min), `e2e-gps-long-` 10620 s (2:57:00).
export const GPS_STREAMS = gpsStreams()
export const GPS_STREAMS_SHORT = gpsStreams(10)
export const GPS_STREAMS_LONG = gpsStreams(180)
// `e2e-gps-stops-`: the same run with a pace that varies (4:40 to 5:30 /km) and two stops (huge paces,
// like a watch paused at a traffic light), for the pace filter of the activity chart.
export const GPS_STREAMS_STOPS = gpsStreams().map((s) =>
  s.stream_type !== 'pace'
    ? s
    : { ...s, data: s.data.map((d, i) => ({ ...d, v: i === 20 || i === 21 ? 10000 : i === 40 ? 2500 : 280 + ((i * 7) % 50) })) }
)

// Browser-side /api/* responses (used by page.route in e2e/support/mock-api.ts).
export const SUGGESTED_ROUTE = {
  id: 'route-1',
  distanceM: 10120,
  ascentM: 42,
  descentM: 41,
  geometry: {
    type: 'LineString',
    coordinates: [[-0.5792, 44.8378], [-0.57, 44.84], [-0.565, 44.835], [-0.575, 44.83], [-0.5792, 44.8378]],
  },
}

// ── Plan fixtures (opt-in: only for access tokens starting with `e2e-plan-`) ─────────────────────
// Built relative to the current date because the Plan page highlights "the week containing today".
const iso = (d) => d.toISOString().slice(0, 10)
const addDaysIso = (date, n) => iso(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000))

// `clearToday`: drop the generic sessions and activities that land on today, so a test that runs the day
// Sync only sees what it adds itself. Without it the result depends on the weekday: on a Wednesday the
// generic tempo session and unlinked run (offset 2) are also today, and Sync links two runs instead of one.
export function planFixtures(now = new Date(), { relink = false, clearToday = false } = {}) {
  const today = iso(now)
  const dow = (now.getUTCDay() + 6) % 7 // Monday = 0
  const monday = addDaysIso(today, -dow)
  const planId = '00000000-0000-4000-8000-0000000002aa'
  const session = (n, offset, over) => ({
    id: `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`,
    plan_id: planId,
    user_id: USER.id,
    scheduled_date: addDaysIso(monday, offset),
    sport_type: 'run',
    session_type: 'easy',
    description: 'Steady aerobic run.',
    target_distance_m: 8000,
    target_duration_s: 2880,
    target_hr_zone: 2,
    status: 'pending',
    completed_activity_id: null,
    ai_notes: null,
    ...over,
  })
  const relinkSession = relink ? session(30, dow, { session_type: 'Endurance fondamentale', description: 'Easy pace.' }) : null
  return {
    training_plans: [
      {
        id: planId,
        user_id: USER.id,
        title: 'Marathon build',
        goal: 'Run a sub-4h marathon',
        start_date: addDaysIso(monday, -7),
        end_date: addDaysIso(monday, 7 * 8 + 6),
        status: 'active',
        recap: null,
        constraints: {
          unavailableWeekdays: ['tuesday', 'thursday'],
          notes: '1 leisure session per week',
          race: { distance: '10k', distanceKm: 10, targetTimeS: 2400 },
          limits: { maxWeeklyKm: 40 },
        },
        created_at: '2025-06-01T00:00:00Z',
      },
    ],
    planned_sessions: [
      // `-relink-` tokens: a planned run today (it was football before the athlete edited it) while the
      // run done today (A(30), see planActivities) is already saved and not linked.
      ...(relinkSession ? [relinkSession] : []),
      session(1, 0, { status: 'completed', completed_activity_id: ACTIVITIES[0].id }),
      // Completion ring states (target 10 km): 70%, 100%, 110% by distance, and a completed session with nothing to compare.
      session(6, 3, { session_type: 'easy', target_distance_m: 10000, target_duration_s: null, status: 'completed', completed_activity_id: '00000000-0000-4000-8000-000000000420' }),
      session(7, 5, { session_type: 'tempo', target_distance_m: 10000, target_duration_s: null, status: 'completed', completed_activity_id: '00000000-0000-4000-8000-000000000421' }),
      session(8, 5, { session_type: 'easy', target_distance_m: 10000, target_duration_s: null, status: 'completed', completed_activity_id: '00000000-0000-4000-8000-000000000422' }),
      session(9, 6, { session_type: 'recovery', target_distance_m: null, target_duration_s: null, status: 'completed', completed_activity_id: null }),
      session(2, 2, { session_type: 'tempo', target_distance_m: 10000, target_hr_zone: 4 }),
      session(3, 4, { session_type: 'easy', sport_type: 'cycle', description: 'Leisure ride, keep it social.' }),
      // Race day: the plan's end date is a Sunday, which is not a training day but is always a slot.
      session(5, 7 * 8 + 6, {
        session_type: 'race',
        description: 'Race day: 10 km. Target 40:00 (4:00/km).',
        target_distance_m: 10000,
        target_duration_s: 2400,
        target_hr_zone: null,
      }),
      session(4, 5, { session_type: 'long run', target_distance_m: 18000, target_duration_s: 6480, target_hr_zone: 2 }),
    ].filter((s) => !clearToday || s === relinkSession || s.scheduled_date !== today),
  }
}

// Activities for `e2e-plan-` tokens, relative to the same week as planFixtures. `hidden` ones only appear
// after POST /__e2e/reveal-activities (stands in for a Strava import triggered by the day Sync button).
export function planActivities(now = new Date(), { relink = false, clearToday = false } = {}) {
  const today = iso(now)
  const monday = addDaysIso(today, -((now.getUTCDay() + 6) % 7))
  const at = (offset, time) => `${addDaysIso(monday, offset)}T${time}Z`
  const a = (n, sport, started_at, extra = {}) => ({
    ...act(1, sport, 1),
    id: `00000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`,
    started_at,
    ...extra,
  })
  const generic = [
    { ...ACTIVITIES[0], started_at: at(0, '09:30:00') }, // linked to the completed session on Monday
    a(10, 'run', at(2, '08:15:00')), // unlinked run on a day with a planned tempo session
    a(11, 'cycle', at(1, '16:00:00'), { distance_m: 42000, duration_s: 5400, avg_pace_s_per_km: null }), // rest day
    // Linked to the completion ring sessions (10 km target): 7 km, 10 km, 11 km.
    a(20, 'run', at(3, '07:00:00'), { distance_m: 7000, duration_s: 2300 }),
    a(21, 'run', at(5, '07:00:00'), { distance_m: 10000, duration_s: 3300 }),
    a(22, 'run', at(5, '17:00:00'), { distance_m: 11000, duration_s: 3700 }),
  ].filter((x) => !clearToday || x.started_at.slice(0, 10) !== today)
  return [
    ...(relink ? [a(30, 'run', `${today}T07:00:00Z`, { distance_m: 8800, duration_s: 3020 })] : []),
    ...generic,
    a(12, 'run', `${today}T12:00:00Z`, { hidden: true, distance_m: 5000, duration_s: 1500 }),
  ]
}

// 45 activities for `e2e-many-` tokens (activities pagination): newest first, pairs share the same
// started_at (keyset tie-break on id), 27 runs and 18 cycles so a sport filter also spans two pages.
export function manyActivities() {
  return Array.from({ length: 45 }, (_, i) => {
    const n = i + 1
    const day = 30 - Math.floor((n - 1) / 2) // 30 June down to 8 June, two rows per day
    const month = day >= 1 ? '06' : '05'
    return {
      ...act(n % 20 || 20, n % 5 < 3 ? 'run' : 'cycle', 1),
      id: `00000000-0000-4000-8000-0000000005${String(n).padStart(2, '0')}`,
      started_at: `2025-${month}-${String(day).padStart(2, '0')}T06:30:00Z`,
      notes: null,
    }
  })
}

// Activities for `e2e-edit-` tokens (activity edit): a manual gym session whose notes are a long
// free-text description with no title (the header must show only "Gym"), an untitled manual entry
// without notes, and an imported run (only title, description, sport, date and RPE are editable).
export const EDIT_GYM_ID = '00000000-0000-4000-8000-000000000601'
export const EDIT_EMPTY_ID = '00000000-0000-4000-8000-000000000602'
export const EDIT_RUN_ID = '00000000-0000-4000-8000-000000000603'
export function editActivities() {
  const base = { ...act(1, 'gym', 1), distance_m: null, avg_pace_s_per_km: null, avg_cadence_rpm: null, elevation_gain_m: null, training_load: null, title: null }
  return [
    {
      ...base,
      id: EDIT_GYM_ID,
      source: 'manual',
      started_at: '2025-06-14T17:30:00Z',
      duration_s: 3600,
      avg_hr_bpm: 128,
      max_hr_bpm: 161,
      calories_kcal: 420,
      rpe: 7,
      notes:
        'Heavy lower body day after two rest days. Squats 4x6 at 100 kg felt smooth, then Romanian deadlifts 3x8, walking lunges and calf raises. Left knee a bit tight on the last set, keep an eye on it before the weekend long run.',
    },
    { ...base, id: EDIT_EMPTY_ID, source: 'manual', sport_type: 'cycle', started_at: '2025-06-12T07:00:00Z', duration_s: 2700, avg_hr_bpm: null, notes: null, rpe: null },
    { ...act(2, 'run', 10), id: EDIT_RUN_ID, title: null, notes: 'Parc run with the club', rpe: null },
  ]
}
