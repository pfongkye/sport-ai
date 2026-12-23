import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { getAthleteToday } from '@/lib/plan/session-guard'
import { addDays, isIsoDate, mondayOf, WEEKDAY_NAMES, weekdayIndex } from '@/lib/plan/dates'
import { loadActivePlan } from '@/lib/plan/load-plan'
import { loadForm, loadHabitPatterns, loadWeather, weatherDayView } from '@/lib/plan/replan'
import { isHardSession } from '@/lib/plan/replan-rules'
import { hasConstraints } from '@/lib/plan/constraints'

/**
 * Read-only tools of the HabitsAgent. Schemas are NOT strict (gotcha #36): optional values are
 * nullable and validated here. Nothing here changes a session.
 */
export function buildHabitsTools(
  supabase: SupabaseClient<Database>,
  userId: string,
  timeZone: string
) {
  const getHabitPatterns = createTool({
    id: 'getHabitPatterns',
    description:
      "The athlete's training habits learned from the last 90 days of saved sessions: weekdays and time of day they train, typical sessions, weekly volume, long-run day, rest days. If reliable is false there is too little history: say habits are not reliable yet and do not describe any habit.",
    inputSchema: z.object({}),
    execute: async () => {
      const today = await getAthleteToday(supabase, userId, new Date(), timeZone)
      const p = await loadHabitPatterns(supabase, userId, timeZone, today)
      if (!p.reliable) {
        return {
          reliable: false,
          reason: p.reason,
          note: 'Habits are not reliable yet. Lean on the existing plan.',
        }
      }
      return {
        reliable: true,
        windowDays: p.windowDays,
        sessionCount: p.sessionCount,
        sessionsPerWeek: p.consistency.sessionsPerWeek,
        weekdayHistogramMondayFirst: p.weekdayHistogram,
        timeOfDayHistogram: p.timeOfDayHistogram,
        typicalSessions: p.typicalSessions,
        weeklyVolume: p.weeklyVolume,
        preferredLongRunDay:
          p.preferredLongRunDay == null ? null : WEEKDAY_NAMES[p.preferredLongRunDay],
        restDays: p.restDays.map((d) => WEEKDAY_NAMES[d]),
      }
    },
  })

  const getForm = createTool({
    id: 'getForm',
    description:
      'Current form 0-100 and label (Fresh, Optimal, Tired, Very Fatigued): training load combined with the latest mood, energy and soreness check-in. Low form means less intensity.',
    inputSchema: z.object({}),
    execute: async () => {
      const today = await getAthleteToday(supabase, userId, new Date(), timeZone)
      return await loadForm(supabase, userId, today)
    },
  })

  const getWeatherForecast = createTool({
    id: 'getWeatherForecast',
    description:
      "Daily weather forecast for the next days at the athlete's location (indicative only, from Open-Meteo, up to about 2 weeks). Each day says whether an outdoor session is runnable and why not. Always call it indicative. Returns available=false when there is no location or no forecast: then continue without weather.",
    inputSchema: z.object({
      days: z.number().nullable().describe('How many days from today, 1 to 14. Default 7.'),
    }),
    execute: async (input) => {
      const today = await getAthleteToday(supabase, userId, new Date(), timeZone)
      const n = Math.min(
        14,
        Math.max(1, Math.round(typeof input.days === 'number' ? input.days : 7))
      )
      const { location, days } = await loadWeather(
        supabase,
        userId,
        timeZone,
        today,
        addDays(today, n - 1)
      )
      if (!days)
        return {
          available: false,
          indicative: true,
          note: 'No forecast available. Say so and continue without weather.',
        }
      return {
        available: true,
        indicative: true,
        location: location?.label ?? null,
        days: days.map(weatherDayView),
      }
    },
  })

  const getWeekSessions = createTool({
    id: 'getWeekSessions',
    description:
      'The remaining planned sessions (today and later) of one week of the active plan (default: this week; days already behind us are left out), with sessionId, date, type, targets, status, whether each is hard and whether it is editable (upcoming and pending).',
    inputSchema: z.object({
      weekStart: z
        .string()
        .nullable()
        .describe('Monday of the week as YYYY-MM-DD. Null = this week.'),
    }),
    execute: async (input) => {
      const plan = await loadActivePlan(supabase, userId, new Date(), timeZone)
      if (!plan) return { hasPlan: false, message: 'The athlete has no active plan.' }
      const start = isIsoDate(input.weekStart) ? mondayOf(input.weekStart) : mondayOf(plan.today)
      const end = addDays(start, 6)
      const sessions = plan.sessions
        .filter((s) => s.scheduled_date >= (start > plan.today ? start : plan.today))
        .filter((s) => s.scheduled_date <= end)
        .map((s) => ({
          sessionId: s.id,
          date: s.scheduled_date,
          weekday: WEEKDAY_NAMES[weekdayIndex(s.scheduled_date)],
          sport: s.sport_type,
          type: s.session_type,
          description: s.description,
          distanceM: s.target_distance_m,
          durationS: s.target_duration_s,
          hrZone: s.target_hr_zone,
          status: s.status,
          hard: isHardSession(s),
          editable:
            ['pending', 'modified'].includes(s.status) &&
            s.scheduled_date >= plan.today &&
            s.completed_activity_id == null,
        }))
      const remainingFrom = start > plan.today ? start : plan.today
      return {
        hasPlan: true,
        weekStart: start,
        weekEnd: end,
        today: plan.today,
        remainingFrom,
        note: 'Days before today are done and are not listed. Never touch them.',
        sessions,
      }
    },
  })

  const getConstraints = createTool({
    id: 'getConstraints',
    description:
      "The athlete's plan constraints: weekdays they cannot train on (hard rule, never schedule there), free-text notes and the race goal.",
    inputSchema: z.object({}),
    execute: async () => {
      const plan = await loadActivePlan(supabase, userId, new Date(), timeZone)
      if (!plan) return { hasPlan: false, unavailableWeekdays: [], notes: null }
      const c = plan.plan.constraints
      return {
        hasPlan: true,
        hasConstraints: hasConstraints(c),
        unavailableWeekdays: c.unavailableWeekdays,
        notes: c.notes,
        race: c.race,
      }
    },
  })

  return { getHabitPatterns, getForm, getWeatherForecast, getWeekSessions, getConstraints }
}

/** The coach's way to the habits agent ("what should I run this weekend?"). */
export function buildAskHabitsTool(runHabits?: (question: string) => Promise<string | null>) {
  return createTool({
    id: 'askHabitsAgent',
    description:
      'Ask the habits and recommendation specialist what to train and when: it knows the athlete\'s learned habits (days, times of day), their form and mood, the indicative weather forecast, the planned week and the constraints. Use it for "what should I run this weekend?", "when do I usually train?" or "is tomorrow a good day for intervals?". It only advises; it never changes the plan. To change sessions use adjustUpcomingSessions after the athlete agrees, or tell them the Replan this week button on the Plan page previews a whole-week replan. Write a self-contained question.',
    inputSchema: z.object({
      question: z
        .string()
        .describe('Self-contained question, with any day or sport the athlete named.'),
    }),
    execute: async (input) => {
      const question = (input.question ?? '').trim().slice(0, 1000)
      if (!question) return { ok: false, message: 'No question given.' }
      if (!runHabits) return { ok: false, message: 'The habits specialist is not available.' }
      try {
        const answer = await runHabits(question)
        if (!answer)
          return {
            ok: false,
            message: 'The specialist returned nothing. Say so and offer to retry.',
          }
        return {
          ok: true,
          answer,
          note: 'Weather in the answer is an indicative forecast: say so. If habits are described as not reliable yet, repeat that.',
        }
      } catch (e) {
        console.error('[ai/habits] delegate failed:', e instanceof Error ? e.message : String(e))
        return {
          ok: false,
          message: 'The habits specialist failed. Tell the athlete and offer to retry.',
        }
      }
    },
  })
}
