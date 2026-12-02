import { createClient } from '@/lib/supabase/server'
import { CHAT_MODEL, RateLimitError, streamGemini, type ChatMessage } from '@/lib/ai/gemini'
import { retrieve, type Source } from '@/lib/rag/retrieve'
import { buildSystemPrompt, NO_ANSWER } from '@/lib/rag/prompt'
import { encodeSources, slimSources } from '@/lib/rag/sources'
import { persistStream, type FinishStatus } from '@/lib/chat/persist'
import { makeTitle } from '@/lib/chat/title'

export const maxDuration = 60

type Row = { id: string; role: 'user' | 'assistant'; content: string; created_at: string }
type Body = { mode?: 'send' | 'regenerate' | 'edit'; content?: string; messageId?: string }

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id: chatId } = await ctx.params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const body = ((await req.json().catch(() => null)) ?? {}) as Body
  const mode = body.mode ?? 'send'
  const content = typeof body.content === 'string' ? body.content.trim().slice(0, 8000) : ''

  // RLS: only the owner's chats are visible here.
  const { data: chat } = await supabase
    .from('chats')
    .select('id, project_id, title, custom_instructions')
    .eq('id', chatId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!chat) return Response.json({ error: 'Chat not found' }, { status: 404 })

  const { data: existing, error: loadErr } = await supabase
    .from('messages')
    .select('id, role, content, created_at')
    .eq('chat_id', chatId)
    .order('created_at', { ascending: true })
  if (loadErr) return Response.json({ error: loadErr.message }, { status: 500 })
  const msgs = (existing ?? []) as Row[]

  let history: Row[] = msgs
  let firstUserText: string | null = null

  if (mode === 'send') {
    if (!content) return Response.json({ error: 'content is required' }, { status: 400 })
    const { data: inserted, error } = await supabase
      .from('messages')
      .insert({ chat_id: chatId, role: 'user', content })
      .select('id, role, content, created_at')
      .single()
    if (error || !inserted) return Response.json({ error: error?.message ?? 'Save failed' }, { status: 500 })
    history = [...msgs, inserted as Row]
    if (msgs.length === 0) firstUserText = content
  } else if (mode === 'regenerate') {
    const last = msgs[msgs.length - 1]
    if (!last) return Response.json({ error: 'Nothing to regenerate' }, { status: 400 })
    if (last.role === 'assistant') {
      await supabase.from('messages').delete().eq('id', last.id)
      history = msgs.slice(0, -1)
    }
  } else if (mode === 'edit') {
    const idx = msgs.findIndex((m) => m.id === body.messageId && m.role === 'user')
    if (idx < 0 || !content) return Response.json({ error: 'Invalid edit' }, { status: 400 })
    const target = msgs[idx]
    await supabase.from('messages').update({ content }).eq('id', target.id)
    await supabase.from('messages').delete().eq('chat_id', chatId).gt('created_at', target.created_at)
    history = [...msgs.slice(0, idx), { ...target, content }]
    if (idx === 0) firstUserText = content
  } else {
    return Response.json({ error: 'Unknown mode' }, { status: 400 })
  }

  if (history.length === 0 || history[history.length - 1].role !== 'user') {
    return Response.json({ error: 'Last message must be from the user' }, { status: 400 })
  }

  // Bump the chat (sidebar order) and auto-title it from the first question.
  const patch: { updated_at: string; title?: string } = { updated_at: new Date().toISOString() }
  if (firstUserText && chat.title === 'New chat') patch.title = makeTitle(firstUserText)
  await supabase.from('chats').update(patch).eq('id', chatId)

  const save = async (text: string, status: FinishStatus, srcs: Source[]) => {
    let out = text
    if (!out.trim()) {
      if (status !== 'complete') return
      out = '(The model returned no text.)'
    }
    await supabase.from('messages').insert({
      chat_id: chatId,
      role: 'assistant',
      content: out,
      sources: slimSources(srcs, 1200),
      model: CHAT_MODEL,
      status,
    })
    await supabase.from('chats').update({ updated_at: new Date().toISOString() }).eq('id', chatId)
  }

  // Retrieval query: last question, plus the one before it if the last is very short ("and retries?").
  const userMsgs = history.filter((m) => m.role === 'user')
  const lastQ = userMsgs[userMsgs.length - 1].content
  const query =
    lastQ.length < 40 && userMsgs.length > 1 ? `${userMsgs[userMsgs.length - 2].content}\n${lastQ}` : lastQ

  let sources: Source[]
  try {
    sources = await retrieve(supabase, chat.project_id, query)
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

  // Nothing relevant in the docs: refuse without spending a model call.
  if (sources.length === 0) {
    await save(NO_ANSWER, 'complete', [])
    return new Response(NO_ANSWER, { headers })
  }

  // Gemini needs the conversation to start with a user turn.
  const modelHistory: ChatMessage[] = history
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }))
  while (modelHistory.length > 0 && modelHistory[0].role === 'assistant') modelHistory.shift()

  try {
    const upstream = await streamGemini({
      system: buildSystemPrompt(sources, chat.custom_instructions),
      messages: modelHistory,
    })
    return new Response(persistStream(upstream, (text, status) => save(text, status, sources)), { headers })
  } catch (e) {
    if (e instanceof RateLimitError) {
      return Response.json({ error: 'Rate limited. Try again shortly.' }, { status: 429 })
    }
    return Response.json({ error: e instanceof Error ? e.message : 'Model call failed' }, { status: 500 })
  }
}
