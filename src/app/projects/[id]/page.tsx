'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

type Doc = { id: string; filename: string; status: string }
type Src = {
  n: number
  filename: string
  page: number | null
  section: string | null
  similarity: number
  snippet: string
}

function decodeSources(header: string | null): Src[] {
  if (!header) return []
  try {
    const bytes = Uint8Array.from(atob(header), (c) => c.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes)) as Src[]
  } catch {
    return []
  }
}

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>()
  const supabase = useMemo(() => createClient(), [])

  const [docs, setDocs] = useState<Doc[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadMsg, setUploadMsg] = useState<string | null>(null)

  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [sources, setSources] = useState<Src[]>([])
  const [streaming, setStreaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const loadDocs = useCallback(async () => {
    const { data } = await supabase
      .from('documents')
      .select('id, filename, status')
      .eq('project_id', id)
      .order('created_at', { ascending: false })
    setDocs(data ?? [])
  }, [supabase, id])

  useEffect(() => {
    loadDocs()
  }, [loadDocs])

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    setUploading(true)
    const messages: string[] = []
    for (const file of files) {
      const form = new FormData()
      form.append('projectId', id)
      form.append('file', file)
      const res = await fetch('/api/ingest', { method: 'POST', body: form })
      const json = await res.json().catch(() => ({}))
      messages.push(res.ok ? `${file.name}: ${json.chunks} chunks` : `${file.name}: ${json.error ?? 'failed'}`)
    }
    setUploadMsg(messages.join(' · '))
    setUploading(false)
    loadDocs()
  }

  async function removeDoc(docId: string) {
    await supabase.from('documents').delete().eq('id', docId)
    loadDocs()
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault()
    const q = question.trim()
    if (!q || streaming) return
    setAnswer('')
    setSources([])
    setError(null)
    setStreaming(true)
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: id, messages: [{ role: 'user', content: q }] }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error ?? `Request failed (${res.status})`)
      }
      setSources(decodeSources(res.headers.get('X-Sources')))
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        setAnswer((a) => a + decoder.decode(value, { stream: true }))
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError((err as Error).message)
    } finally {
      setStreaming(false)
      abortRef.current = null
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-8 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Project</h1>
        <Link href="/projects" className="text-sm underline">
          All projects
        </Link>
      </div>

      <section className="space-y-3">
        <h2 className="font-semibold">Documents</h2>
        <input
          type="file"
          multiple
          accept=".pdf,.md,.markdown,.txt"
          onChange={upload}
          disabled={uploading}
        />
        {uploading && <p className="text-sm text-gray-500">Embedding… this can take a few seconds.</p>}
        {uploadMsg && <p className="text-sm">{uploadMsg}</p>}
        <ul className="divide-y rounded border">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <span>
                {d.filename} <span className="text-gray-500">· {d.status}</span>
              </span>
              <button onClick={() => removeDoc(d.id)} className="text-red-600">
                Remove
              </button>
            </li>
          ))}
          {docs.length === 0 && <li className="px-3 py-2 text-sm text-gray-500">No documents yet.</li>}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Ask</h2>
        <form onSubmit={ask} className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="How do I retry a failed webhook?"
            className="flex-1 rounded border px-3 py-2"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="rounded border px-4 py-2"
            >
              Stop
            </button>
          ) : (
            <button className="rounded bg-black px-4 py-2 text-white dark:bg-white dark:text-black">
              Ask
            </button>
          )}
        </form>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {answer && <div className="whitespace-pre-wrap rounded border p-3 text-sm">{answer}</div>}

        {sources.length > 0 && (
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">Sources</h3>
            <ul className="space-y-1 text-sm">
              {sources.map((s) => (
                <li key={s.n} className="rounded border p-2">
                  <b>[{s.n}]</b> {s.filename}
                  {s.page ? ` · p.${s.page}` : ''}
                  {s.section ? ` · ${s.section}` : ''}{' '}
                  <span className="text-gray-500">(similarity {s.similarity})</span>
                  <div className="text-gray-500">{s.snippet}…</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </main>
  )
}
