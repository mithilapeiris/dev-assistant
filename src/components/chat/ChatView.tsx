'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Markdown } from './Markdown'
import type { SlimSource } from '@/lib/rag/sources'

export type Msg = {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources: SlimSource[]
  status: string
}
type Chat = { id: string; title: string; custom_instructions: string | null }
type RunBody = { mode: 'send' | 'regenerate' | 'edit'; content?: string; messageId?: string }

function decodeSources(header: string | null): SlimSource[] {
  if (!header) return []
  try {
    const bytes = Uint8Array.from(atob(header), (c) => c.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes)) as SlimSource[]
  } catch {
    return []
  }
}

function SourceChips({
  sources,
  open,
  onOpen,
}: {
  sources: SlimSource[]
  open: number | null
  onOpen: (n: number | null) => void
}) {
  if (sources.length === 0) return null
  const active = sources.find((s) => s.n === open)
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {sources.map((s) => (
          <button
            key={s.n}
            type="button"
            onClick={() => onOpen(open === s.n ? null : s.n)}
            className={`rounded-full border px-2 py-0.5 text-xs ${
              open === s.n ? 'border-blue-600 bg-blue-50 dark:bg-blue-950' : 'hover:bg-gray-100 dark:hover:bg-gray-900'
            }`}
          >
            [{s.n}] {s.filename}
            {s.page ? ` · p.${s.page}` : ''}
          </button>
        ))}
      </div>
      {active && (
        <div className="rounded border bg-gray-50 p-2 text-xs dark:bg-gray-900">
          <div className="mb-1 font-semibold">
            {active.filename}
            {active.page ? ` · p.${active.page}` : ''}
            {active.section ? ` · ${active.section}` : ''}
            <span className="ml-2 font-normal text-gray-500">similarity {active.similarity}</span>
          </div>
          <div className="whitespace-pre-wrap text-gray-600 dark:text-gray-400">{active.content}</div>
        </div>
      )}
    </div>
  )
}

export function ChatView({ chat, initialMessages }: { chat: Chat; initialMessages: Msg[] }) {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])

  const [messages, setMessages] = useState<Msg[]>(initialMessages)
  const [input, setInput] = useState('')
  const [live, setLive] = useState<{ answer: string; sources: SlimSource[] } | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [openSrc, setOpenSrc] = useState<{ key: string; n: number } | null>(null)
  const [instr, setInstr] = useState(chat.custom_instructions ?? '')
  const [showInstr, setShowInstr] = useState(false)
  const [instrSaved, setInstrSaved] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, live?.answer])

  async function fetchMessages(): Promise<Msg[]> {
    const { data } = await supabase
      .from('messages')
      .select('id, role, content, sources, status')
      .eq('chat_id', chat.id)
      .order('created_at', { ascending: true })
    return (data ?? []) as Msg[]
  }

  async function run(body: RunBody, optimistic: (m: Msg[]) => Msg[]) {
    if (streaming) return
    setError(null)
    setStreaming(true)
    setLive({ answer: '', sources: [] })
    setOpenSrc(null)
    setMessages(optimistic)

    const controller = new AbortController()
    abortRef.current = controller
    let aborted = false

    try {
      const res = await fetch(`/api/chats/${chat.id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error ?? `Request failed (${res.status})`)
      }
      setLive({ answer: '', sources: decodeSources(res.headers.get('X-Sources')) })

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        setLive((l) => (l ? { ...l, answer: l.answer + chunk } : l))
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') aborted = true
      else setError((err as Error).message)
    } finally {
      setStreaming(false)
      abortRef.current = null
      // After a stop, give the server a moment to save the partial answer.
      if (aborted) await new Promise((r) => setTimeout(r, 500))
      const rows = await fetchMessages()
      setMessages(rows)
      setLive(null)
      router.refresh() // refresh sidebar (title / order)
    }
  }

  function send() {
    const text = input.trim()
    if (!text || streaming) return
    setInput('')
    run({ mode: 'send', content: text }, (ms) => [
      ...ms,
      { id: `tmp-${Date.now()}`, role: 'user', content: text, sources: [], status: 'complete' },
    ])
  }

  function regenerate() {
    run({ mode: 'regenerate' }, (ms) => (ms[ms.length - 1]?.role === 'assistant' ? ms.slice(0, -1) : ms))
  }

  function saveEdit() {
    if (!editing) return
    const { id, text } = editing
    const t = text.trim()
    if (!t) return
    setEditing(null)
    run({ mode: 'edit', messageId: id, content: t }, (ms) => {
      const i = ms.findIndex((m) => m.id === id)
      return i < 0 ? ms : [...ms.slice(0, i), { ...ms[i], content: t }]
    })
  }

  async function saveInstructions() {
    await supabase
      .from('chats')
      .update({ custom_instructions: instr.trim() || null })
      .eq('id', chat.id)
    setInstrSaved(true)
    setTimeout(() => setInstrSaved(false), 1500)
  }

  async function deleteChat() {
    if (!confirm('Delete this chat?')) return
    await supabase.from('chats').delete().eq('id', chat.id)
    router.push('/chat')
    router.refresh()
  }

  const last = messages[messages.length - 1]
  const canRetry = !streaming && last?.role === 'user' && !last.id.startsWith('tmp-')

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b px-4 py-3">
        <h1 className="truncate font-semibold">{chat.title}</h1>
        <div className="flex gap-3 text-sm">
          <button onClick={() => setShowInstr((v) => !v)} className="underline">
            Instructions{instr.trim() ? ' •' : ''}
          </button>
          <button onClick={deleteChat} className="text-red-600">
            Delete
          </button>
        </div>
      </header>

      {showInstr && (
        <div className="space-y-2 border-b bg-gray-50 p-4 dark:bg-gray-900">
          <label className="text-sm font-medium">Custom instructions for this chat</label>
          <textarea
            value={instr}
            onChange={(e) => setInstr(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="e.g. Answer briefly, and show TypeScript examples."
            className="w-full rounded border p-2 text-sm"
          />
          <button onClick={saveInstructions} className="rounded border px-3 py-1 text-sm">
            {instrSaved ? 'Saved' : 'Save'}
          </button>
        </div>
      )}

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-6">
        {messages.length === 0 && !live && (
          <p className="text-center text-sm text-gray-500">Ask a question about your project docs.</p>
        )}

        {messages.map((m, i) => {
          const isLast = i === messages.length - 1
          if (m.role === 'user') {
            if (editing?.id === m.id) {
              return (
                <div key={m.id} className="ml-auto max-w-[85%] space-y-2">
                  <textarea
                    value={editing.text}
                    onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                    rows={3}
                    className="w-full rounded border p-2 text-sm"
                  />
                  <div className="flex justify-end gap-2 text-sm">
                    <button onClick={() => setEditing(null)} className="rounded border px-3 py-1">
                      Cancel
                    </button>
                    <button onClick={saveEdit} className="rounded bg-blue-600 px-3 py-1 text-white">
                      Save &amp; rerun
                    </button>
                  </div>
                </div>
              )
            }
            return (
              <div key={m.id} className="group ml-auto max-w-[85%]">
                <div className="whitespace-pre-wrap rounded-2xl bg-blue-600 px-4 py-2 text-sm text-white">
                  {m.content}
                </div>
                {!streaming && !m.id.startsWith('tmp-') && (
                  <button
                    onClick={() => setEditing({ id: m.id, text: m.content })}
                    className="mt-1 block text-xs text-gray-500 opacity-0 group-hover:opacity-100"
                  >
                    Edit
                  </button>
                )}
              </div>
            )
          }
          return (
            <div key={m.id} className="max-w-[90%]">
              <Markdown
                text={m.content}
                sourceCount={m.sources.length}
                onCite={(n) => setOpenSrc({ key: m.id, n })}
              />
              {m.status === 'stopped' && <p className="mt-1 text-xs text-gray-500">(stopped)</p>}
              <SourceChips
                sources={m.sources}
                open={openSrc?.key === m.id ? openSrc.n : null}
                onOpen={(n) => setOpenSrc(n ? { key: m.id, n } : null)}
              />
              {isLast && !streaming && (
                <button onClick={regenerate} className="mt-2 text-xs text-gray-500 underline">
                  Regenerate
                </button>
              )}
            </div>
          )
        })}

        {live && (
          <div className="max-w-[90%]">
            {live.answer ? (
              <Markdown
                text={live.answer}
                sourceCount={live.sources.length}
                onCite={(n) => setOpenSrc({ key: 'live', n })}
              />
            ) : (
              <p className="text-sm text-gray-500">Thinking…</p>
            )}
            <SourceChips
              sources={live.sources}
              open={openSrc?.key === 'live' ? openSrc.n : null}
              onOpen={(n) => setOpenSrc(n ? { key: 'live', n } : null)}
            />
          </div>
        )}

        {error && (
          <div className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
            {error}
            {canRetry && (
              <button onClick={regenerate} className="ml-3 underline">
                Retry
              </button>
            )}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        className="flex gap-2 border-t p-3"
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          rows={2}
          placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)"
          className="flex-1 resize-none rounded border p-2 text-sm"
        />
        {streaming ? (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="rounded border px-4 text-sm"
          >
            Stop
          </button>
        ) : (
          <button className="rounded bg-black px-4 text-sm text-white dark:bg-white dark:text-black">
            Send
          </button>
        )}
      </form>
    </div>
  )
}
