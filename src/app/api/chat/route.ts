import { createClient } from '@/lib/supabase/server'
import { RateLimitError, streamGemini, type ChatMessage } from '@/lib/ai/gemini'
import { retrieve, type Source } from '@/lib/rag/retrieve'
import { buildSystemPrompt, NO_ANSWER } from '@/lib/rag/prompt'

export const maxDuration = 60

/** Sources travel in a response header (base64 JSON) so the body can stay a plain text stream. */
function encodeSources(sources: Source[]): string {
  const slim = sources.map((s) => ({
    n: s.n,
    filename: s.filename,
    page: s.page,
    section: s.section,
    similarity: Number(s.similarity.toFixed(3)),
    snippet: s.content.slice(0, 240),
  }))
  return Buffer.from(JSON.stringify(slim), 'utf8').toString('base64')
}

export async function POST(req: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as {
    projectId?: unknown
    messages?: unknown
  } | null
  const projectId = body?.projectId
  const raw = body?.messages
  if (typeof projectId !== 'string' || !Array.isArray(raw) || raw.length === 0) {
    return Response.json({ error: 'projectId and messages are required' }, { status: 400 })
  }

  const messages: ChatMessage[] = raw
    .filter(
      (m): m is ChatMessage =>
        !!m &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }))
  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return Response.json({ error: 'Last message must be from the user' }, { status: 400 })
  }

  const { data: project } = await supabase
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .maybeSingle()
  if (!project) return Response.json({ error: 'Project not found' }, { status: 404 })

  // Retrieval query: the last question, plus the one before it if the last is very short ("and retries?").
  const userMsgs = messages.filter((m) => m.role === 'user')
  const last = userMsgs[userMsgs.length - 1].content
  const query = last.length < 40 && userMsgs.length > 1 ? `${userMsgs[userMsgs.length - 2].content}\n${last}` : last

  let sources: Source[]
  try {
    sources = await retrieve(supabase, projectId, query)
  } catch (e) {
    if (e instanceof RateLimitError) {
      return Response.json({ error: 'Rate limited. Try again shortly.' }, { status: 429 })
    }
    return Response.json({ error: e instanceof Error ? e.message : 'Retrieval failed' }, { status: 500 })
  }

  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Sources': encodeSources(sources),
  }

  // Nothing relevant in the docs: refuse without spending an LLM call.
  if (sources.length === 0) {
    return new Response(NO_ANSWER, { headers: { ...headers, 'X-No-Answer': '1' } })
  }

  try {
    const stream = await streamGemini({ system: buildSystemPrompt(sources), messages })
    return new Response(stream, { headers })
  } catch (e) {
    if (e instanceof RateLimitError) {
      return Response.json({ error: 'Rate limited. Try again shortly.' }, { status: 429 })
    }
    return Response.json({ error: e instanceof Error ? e.message : 'Model call failed' }, { status: 500 })
  }
}
