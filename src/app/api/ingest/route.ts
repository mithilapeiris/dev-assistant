import { createClient } from '@/lib/supabase/server'
import { embedTexts, RateLimitError } from '@/lib/ai/gemini'
import { parseFile } from '@/lib/rag/parse'

export const maxDuration = 60

const MAX_BYTES = 5 * 1024 * 1024
const MAX_CHUNKS = 300 // keeps one upload inside free embedding limits

export async function POST(req: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const form = await req.formData()
  const projectId = form.get('projectId')
  const file = form.get('file')
  if (typeof projectId !== 'string' || !(file instanceof File)) {
    return Response.json({ error: 'projectId and file are required' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: 'File too large (max 5 MB)' }, { status: 413 })
  }

  // RLS means this only finds projects the caller owns.
  const { data: project } = await supabase
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .maybeSingle()
  if (!project) return Response.json({ error: 'Project not found' }, { status: 404 })

  const { data: doc, error: docErr } = await supabase
    .from('documents')
    .insert({ project_id: projectId, filename: file.name, mime_type: file.type || null })
    .select('id')
    .single()
  if (docErr || !doc) {
    return Response.json({ error: docErr?.message ?? 'Could not create document' }, { status: 500 })
  }

  try {
    const chunks = await parseFile(file)
    if (chunks.length === 0) throw new Error('No readable text found in this file')
    if (chunks.length > MAX_CHUNKS) {
      throw new Error(`File is too large for free-tier limits (${chunks.length} chunks, max ${MAX_CHUNKS})`)
    }

    const vectors = await embedTexts(
      chunks.map((c) => c.content),
      'RETRIEVAL_DOCUMENT'
    )

    const rows = chunks.map((c, i) => ({
      document_id: doc.id,
      project_id: projectId,
      chunk_index: i,
      content: c.content,
      page: c.page,
      section: c.section,
      embedding: JSON.stringify(vectors[i]),
    }))
    for (let i = 0; i < rows.length; i += 50) {
      const { error } = await supabase.from('chunks').insert(rows.slice(i, i + 50))
      if (error) throw new Error(error.message)
    }

    await supabase.from('documents').update({ status: 'ready' }).eq('id', doc.id)
    return Response.json({ ok: true, documentId: doc.id, chunks: chunks.length })
  } catch (e) {
    await supabase.from('chunks').delete().eq('document_id', doc.id)
    await supabase.from('documents').update({ status: 'failed' }).eq('id', doc.id)
    if (e instanceof RateLimitError) {
      return Response.json(
        { error: 'Embedding rate limit reached. Wait a minute and re-upload.' },
        { status: 429 }
      )
    }
    return Response.json({ error: e instanceof Error ? e.message : 'Ingest failed' }, { status: 500 })
  }
}
