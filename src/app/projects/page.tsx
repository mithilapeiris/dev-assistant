'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'

type Project = { id: string; name: string; created_at: string }

export default function ProjectsPage() {
  const supabase = useMemo(() => createClient(), [])
  const [projects, setProjects] = useState<Project[]>([])
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function load() {
    const { data, error } = await supabase
      .from('projects')
      .select('id, name, created_at')
      .order('created_at', { ascending: false })
    if (error) setError(error.message)
    else setProjects(data ?? [])
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    const { error } = await supabase.from('projects').insert({ name: name.trim() })
    if (error) setError(error.message)
    else {
      setName('')
      load()
    }
  }

  async function remove(id: string) {
    if (!confirm('Delete this project and all its documents?')) return
    const { error } = await supabase.from('projects').delete().eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  return (
    <main className="mx-auto max-w-xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Projects</h1>
        <Link href="/" className="text-sm underline">
          Home
        </Link>
      </div>

      <form onSubmit={create} className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New project name (e.g. Payments API docs)"
          className="flex-1 rounded border px-3 py-2"
        />
        <button className="rounded bg-black px-4 py-2 text-white dark:bg-white dark:text-black">
          Create
        </button>
      </form>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <ul className="divide-y rounded border">
        {projects.map((p) => (
          <li key={p.id} className="flex items-center justify-between px-3 py-2">
            <Link href={`/projects/${p.id}`} className="font-medium underline">
              {p.name}
            </Link>
            <button onClick={() => remove(p.id)} className="text-sm text-red-600">
              Delete
            </button>
          </li>
        ))}
        {projects.length === 0 && <li className="px-3 py-2 text-sm text-gray-500">No projects yet.</li>}
      </ul>
    </main>
  )
}
