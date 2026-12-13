import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { MAX_TABLES_PER_ANSWER, type AnalystAnswer } from '../agents/analyst'

/**
 * The coach's way to the run data analyst sub-agent. The analyst measures recorded runs
 * (recorded laps, best N x L m segments, interval reps and rests, splits every N m) and
 * returns its answer plus the tables its tools produced. The app shows the tables to the
 * athlete from this tool result, so the coach must not retype them.
 */
export function buildAskRunAnalystTool(runAnalyst?: (question: string) => Promise<AnalystAnswer>) {
  return createTool({
    id: 'askRunAnalyst',
    description:
      'Ask the run data analyst to measure a recorded run: laps and splits, the fastest N x L metre segments ("my 4 fastest 100 m"), an interval session with its reps and rests ("2x4x100m"), a breakdown every N metres, or pace and heart rate over a stretch. It uses recorded laps when they exist and exact GPS measurements otherwise, and returns an answer plus tables that the app shows to the athlete. It also FINDS the run the athlete describes ("my marathon", "my 10 km run", "the run on Tuesday morning") and, when several runs fit, shows the athlete a list to choose from. Write a self-contained question: include the run as the athlete described it (distance, name, date as YYYY-MM-DD, time of day; "last run" only if that is all they said), the distances and counts they asked for, and the structure if they described one. Not for plans or advice.',
    inputSchema: z.object({
      question: z
        .string()
        .describe('Self-contained question for the analyst: which run, what to measure, the lengths and counts asked.'),
    }),
    execute: async (inputData) => {
      const question = (inputData.question ?? '').trim().slice(0, 1000)
      if (!question) return { ok: false, message: 'No question given.' }
      if (!runAnalyst) return { ok: false, message: 'The run analyst is not available.' }
      try {
        const { answer, tables, tablesDropped } = await runAnalyst(question)
        if (!answer && tables.length === 0) {
          return { ok: false, message: 'The analyst returned nothing. Say the analysis could not be done and offer to retry.' }
        }
        return {
          ok: true,
          answer,
          tables,
          ...(tablesDropped > 0 ? { tablesDropped } : {}),
          note: [
            tables.length
              ? 'The tables are shown to the athlete by the app. Do not repeat or retype them, and never write a table yourself. Summarize with numbers copied from the analyst answer only.'
              : '',
            tablesDropped > 0
              ? `${tablesDropped} more table(s) were not shown (the limit is ${MAX_TABLES_PER_ANSWER} per question). Tell the athlete and ask which one to detail.`
              : '',
          ]
            .filter(Boolean)
            .join(' ') || undefined,
        }
      } catch (e) {
        console.error('[ai/analyst] delegate failed:', e instanceof Error ? e.message : String(e))
        return { ok: false, message: 'The run analysis failed. Tell the athlete and offer to retry.' }
      }
    },
  })
}
