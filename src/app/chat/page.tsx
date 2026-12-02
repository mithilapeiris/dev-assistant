'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

type Project = { id: string; name: string }

export default function NewChatPage() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [projectId, setProjectId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    ;(async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) return
      const { data } = await supabase
        .from('projects')
        .select('id, name')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
      setProjects(data ?? [])
      if (data?.[0]) setProjectId(data[0].id)
    })()
  }, [supabase])

  async function start() {
    if (!projectId) return
    setBusy(true)
    setError(null)
    const { data, error } = await supabase.from('chats').insert({ project_id: projectId }).select('id').single()
    if (error || !data) {
      setError(error?.message ?? 'Could not create chat')
      setBusy(false)
      return
    }
    router.push(`/chat/${data.id}`)
    router.refresh()
  }

  return (
    <div className="mx-auto flex h-full max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">New chat</h1>
      {projects === null ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : projects.length === 0 ? (
        <p className="text-sm">
          You need a project with documents first.{' '}
          <Link href="/projects" className="underline">
            Create one
          </Link>
          .
        </p>
      ) : (
        <>
          <label className="text-sm font-medium">Which project&apos;s docs should it use?</label>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded border px-3 py-2"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            onClick={start}
            disabled={busy}
            className="rounded bg-black px-4 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-black"
          >
            Start chat
          </button>
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  )
}
