import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { formatDistance } from '@/lib/utils'
import { ORS_LOOP_TOO_FAR } from '@/lib/integrations/ors/client'
import { suggestRoute as suggestRouteSvc, NO_LOCATION, type Terrain } from '@/lib/integrations/ors/suggest'

/**
 * suggestRoute tool. The whole routes module (OpenRouteService client, route suggestion) is reached
 * from the coach only through this builder, and only when the athlete has the 'routes' feature
 * (see lib/features). Keep it that way: tools/index.ts must not import lib/integrations/ors.
 */
export function buildSuggestRouteTool(supabase: SupabaseClient<Database>, userId: string) {
  return createTool({
    id: 'suggestRoute',
    description:
      'Suggest a round-trip running route of roughly a given distance near the athlete, biased flat or uphill. ' +
      'Use this when the athlete asks for a route/loop to run (e.g. "give me a flat 8k near home", "a hilly 10k around the park"). ' +
      'Resolves the start automatically: a named place if given, else the athlete\'s saved home, else their last run\'s start. ' +
      'Returns the actual vs requested distance, ascent, terrain and start label — read these back honestly. ' +
      'If it returns needsLocation=true, ask the athlete where they want to run (a place name or to set their home in Settings).',
    // gotcha #36: every model-facing optional field is .nullable().default(null),
    // NEVER bare .optional() (strict function-calling still emits it as required,
    // so omitting it fails validation and silently kills the turn). No
    // .min/.max/.uuid — we clamp/validate inside execute(). z.enum is fine.
    inputSchema: z.object({
      distanceKm: z
        .number()
        .nullable()
        .default(null)
        .describe('Target round-trip distance in km; null = default ~8km. Clamped to 1..60.'),
      terrain: z
        .enum(['flat', 'uphill'])
        .nullable()
        .default(null)
        .describe('Terrain preference; null = flat.'),
      place: z
        .string()
        .nullable()
        .default(null)
        .describe('A named place to start from (geocoded); null uses the saved home or last run start.'),
    }),
    execute: async (inputData) => {
      // Normalise null/defaults here (see schema note). Clamp distance 1..60.
      const rawKm = typeof inputData.distanceKm === 'number' ? inputData.distanceKm : 8
      const distanceKm = Math.min(Math.max(rawKm, 1), 60)
      const terrain: Terrain = inputData.terrain === 'uphill' ? 'uphill' : 'flat'
      const place =
        typeof inputData.place === 'string' && inputData.place.trim() ? inputData.place.trim() : null

      try {
        // No browserCoord in chat — resolution falls back to place → home → last run.
        const route = await suggestRouteSvc(supabase, userId, {
          distanceKm,
          terrain,
          placeText: place,
        })
        return {
          distance: formatDistance(route.distanceM),
          requestedDistance: formatDistance(route.requestedDistanceM),
          terrain: route.terrain,
          ascent: `${route.ascentM} m`,
          startLabel: route.start.label ?? 'your start point',
          distanceWithinTolerance: route.distanceWithinTolerance !== false,
          ...(route.distanceWithinTolerance === false
            ? {
                toleranceNote:
                  'No loop landed within 10% of the requested distance. Say plainly that this is the closest loop found and give both distances.',
              }
            : {}),
          note:
            'Describe the distance, ascent and terrain honestly, including how the actual distance ' +
            'compares to what was requested. Do NOT invent named streets or landmarks.',
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg === NO_LOCATION) {
          return {
            needsLocation: true,
            message: 'Ask the athlete where they want to run.',
          }
        }
        if (msg === ORS_LOOP_TOO_FAR) {
          return {
            error:
              "Couldn't find a loop of about the requested distance from there (the area may be an island or have limited paths). Tell the athlete to try a different start point or distance.",
          }
        }
        // ORS_* sentinels or any other failure — surface a plain message, never throw.
        return {
          error:
            'I couldn\'t build a route right now. Tell the athlete to try a different distance or start point, or try again shortly.',
        }
      }
    },
  })
}
