import type { ModelMessage } from 'ai'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { buildCoachAgent, streamAgentText } from '@/lib/ai/agents/coach'
import { buildAnalystAgent, streamAnalystText } from '@/lib/ai/agents/analyst'
import { isLocale, LANG_COOKIE, localeFromAcceptLanguage } from '@/lib/i18n/locales'
import { tzFromCookieHeader } from '@/lib/plan/timezone'
import { resolveUserAISettings } from '@/lib/ai/provider'
import { computeReadiness } from '@/lib/ai/readiness'
import { retrieveRelevantContext, embedForStorage } from '@/lib/ai/memory'
import { embedText, toPgVector } from '@/lib/ai/embeddings'
import {
  createChatSession,
  DEFAULT_SESSION_TITLE,
  getNewestChatSession,
  getOwnedChatSession,
  titleFromMessage,
} from '@/lib/ai/chat-sessions/sessions'
import { formatCoachMemories, listCoachMemories } from '@/lib/ai/chat-sessions/memories'

export const runtime = 'nodejs' // Mastra + MCP need Node APIs
export const maxDuration = 60

/** Which agent answers. The analyst is a separate agent with its own instructions and tools. */
type ChatAgent = 'coach' | 'analyst'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Safety-net cap on how many prior messages we forward to the LLM per turn.
 * The client sends the full thread, which grows unbounded → rising token cost
 * and eventual context-limit errors. We keep only the most recent slice.
 *
 * This is a blunt recency window, NOT real memory — durable facts and semantic
 * recall are handled by RAG (see Task 2.10 in the spec). Once RAG lands, older
 * context is recovered by retrieval rather than by sending the whole thread.
 */
const MAX_CONTEXT_MESSAGES = 20
/** Hard cap per message to avoid a single huge paste blowing the window. */
const MAX_MESSAGE_CHARS = 8000

/**
 * POST /api/ai/chat
 * Body: { messages: {role, content}[], sessionId?, agent?: 'coach' | 'analyst' } — full turn history from the client.
 * `agent` defaults to 'coach'. The analyst reply can contain ```sportai-table blocks (see lib/ai/analyst/table-block.ts).
 * Streams the assistant reply as plain text chunks (text/plain stream).
 * Persists the latest user message and the full assistant reply.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })

  let body: { messages?: ChatMessage[]; sessionId?: string; agent?: string }
  try {
    body = await request.json()
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400 })
  }

  const agentKind: ChatAgent = body.agent === 'analyst' ? 'analyst' : 'coach'

  const allMessages = (body.messages ?? [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }))

  const lastUser = [...allMessages].reverse().find((m) => m.role === 'user')
  if (!lastUser) {
    return new Response(JSON.stringify({ error: 'No user message' }), { status: 400 })
  }

  // Resolve the chat session: explicit id (must be owned), else newest, else create.
  let session
  if (typeof body.sessionId === 'string' && body.sessionId) {
    session = await getOwnedChatSession(supabase, user.id, body.sessionId)
    if (!session) return new Response(JSON.stringify({ error: 'Chat not found.' }), { status: 404 })
  } else {
    session = (await getNewestChatSession(supabase, user.id)) ?? (await createChatSession(supabase, user.id))
    if (!session) {
      return new Response(JSON.stringify({ error: 'Could not create the chat.' }), { status: 500 })
    }
  }
  const sessionId = session.id

  // Safety net: only send the most recent window to the LLM. Always keep the
  // final message (the current user turn). Real long-term memory comes from RAG
  // (Task 2.10) — this just bounds token cost / prevents context overflow now.
  const messages =
    allMessages.length > MAX_CONTEXT_MESSAGES
      ? allMessages.slice(-MAX_CONTEXT_MESSAGES)
      : allMessages

  // Load user context in parallel
  const [{ data: profile }, aiSettings, readiness] = await Promise.all([
    supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()
      .then((r) => ({ data: r.data })),
    resolveUserAISettings(user.id),
    computeReadiness(supabase, user.id),
  ])

  // Service-role client — used for RAG persistence (off the request lifecycle)
  // and by the Strava coach tools (token decryption needs service_role).
  const admin = await createAdminClient()

  let agent
  try {
    agent =
      agentKind === 'analyst'
        ? buildAnalystAgent({
            supabase,
            userId: user.id,
            settings: aiSettings.settings,
            userApiKey: aiSettings.userApiKey,
            timeZone: tzFromCookieHeader(request.headers.get('cookie')),
            locale: requestLocale(request),
          })
        : await buildCoachAgent({
            supabase,
            userId: user.id,
            profile: profile ?? null,
            settings: aiSettings.settings,
            readiness,
            userApiKey: aiSettings.userApiKey,
            admin,
            timeZone: tzFromCookieHeader(request.headers.get('cookie')),
            locale: requestLocale(request),
          })
  } catch (err) {
    console.error('[ai/chat] failed to build agent', err)
    return new Response(
      JSON.stringify({ error: 'AI is not configured. Add an API key in Settings.' }),
      { status: 500 }
    )
  }

  // RAG: embed the user message ONCE (best-effort; null means no retrieval and no stored
  // embedding), then reuse it for retrieval and for the stored row.
  const queryEmbedding = await embedText(lastUser.content, aiSettings.userApiKey)
  const userEmbedding = queryEmbedding ? toPgVector(queryEmbedding) : null
  // The analyst answers from recorded data only, so it gets no recalled memories or notes.
  const retrievedContext =
    agentKind === 'analyst'
      ? ''
      : await retrieveRelevantContext(admin, user.id, queryEmbedding, {
          sessionId,
          recallOtherChats: session.recall_other_chats,
        })

  // Persist the user's message immediately (tagged as chat, with embedding).
  await supabase.from('coaching_messages').insert({
    user_id: user.id,
    role: 'user',
    content: lastUser.content,
    metadata: { kind: 'chat', agent: agentKind },
    session_id: sessionId,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    embedding: userEmbedding as any,
  })

  // Title from the first user message; always bump updated_at so the list sorts by activity.
  await supabase
    .from('coach_sessions')
    .update({
      updated_at: new Date().toISOString(),
      ...(session.title === DEFAULT_SESSION_TITLE ? { title: titleFromMessage(lastUser.content) } : {}),
    })
    .eq('id', sessionId)
    .eq('user_id', user.id)

  // Kept summaries from deleted chats (best-effort, never fails the chat).
  let memoriesText = ''
  try {
    if (agentKind === 'coach') memoriesText = formatCoachMemories(await listCoachMemories(supabase, user.id, 5))
  } catch (err) {
    console.error('[ai/chat] could not load coach memories', err)
  }

  // Prepend retrieved memory as a system message so the agent can recall
  // things from outside the recent window.
  const systemMessages: ModelMessage[] = []
  if (memoriesText) systemMessages.push({ role: 'system', content: memoriesText })
  if (retrievedContext) {
    systemMessages.push({
      role: 'system',
      content: `Relevant context from this athlete's past conversations and session notes (use if helpful, don't force it):\n${retrievedContext}`,
    })
  }
  const llmMessages: ModelMessage[] = [
    ...systemMessages,
    ...(messages.map((m) => ({ role: m.role, content: m.content })) as ModelMessage[]),
  ]

  // Stream the agent reply via Mastra 1.x standard agent.stream() (v5 models).
  let result
  try {
    result = agentKind === 'analyst' ? await streamAnalystText(agent, llmMessages) : await streamAgentText(agent, llmMessages)
  } catch (err) {
    console.error('[ai/chat] stream failed', err)
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'AI request failed' }),
      { status: 502 }
    )
  }

  // Tee the text stream: forward to client, accumulate for persistence.
  const encoder = new TextEncoder()
  let full = ''

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of result.textStream) {
          full += chunk
          controller.enqueue(encoder.encode(chunk))
        }
      } catch (err) {
        console.error('[ai/chat] mid-stream error', err instanceof Error ? err.stack || err.message : String(err))
      } finally {
        controller.close()
        // Persist assistant reply (best-effort) using admin client so it isn't
        // tied to the request lifecycle/RLS cookie after the stream ends.
        if (full.trim()) {
          const assistantEmbedding = await embedForStorage(full, aiSettings.userApiKey)
          await admin.from('coaching_messages').insert({
            user_id: user.id,
            role: 'assistant',
            content: full,
            metadata: { kind: 'chat', agent: agentKind },
            session_id: sessionId,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            embedding: assistantEmbedding as any,
          })
        }
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}

/** Language cookie, else Accept-Language (same order as getLocale without the saved preference). */
function requestLocale(request: Request): string | null {
  const cookie = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=([^;]+)`))?.[1]
  return isLocale(cookie) ? cookie : localeFromAcceptLanguage(request.headers.get('accept-language'))
}
