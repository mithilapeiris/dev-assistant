import type { SupabaseClient } from '@supabase/supabase-js'
import { embedTexts } from '@/lib/ai/gemini'

export type Source = {
  n: number
  document_id: string
  filename: string
  page: number | null
  section: string | null
  similarity: number
  content: string
}

// Below this cosine similarity we treat the docs as not covering the question.
// Tune it with the eval script (phase 5). Override with MIN_SIMILARITY in .env.local.
export const MIN_SIMILARITY = Number(process.env.MIN_SIMILARITY ?? 0.55)

type Row = Omit<Source, 'n'>

export async function retrieve(
  supabase: SupabaseClient,
  projectId: string,
  query: string,
  k = 6
): Promise<Source[]> {
  const [vec] = await embedTexts([query], 'RETRIEVAL_QUERY')
  const { data, error } = await supabase.rpc('match_chunks', {
    query_embedding: JSON.stringify(vec),
    p_project_id: projectId,
    match_count: k,
    min_similarity: MIN_SIMILARITY,
  })
  if (error) throw new Error(`Retrieval failed: ${error.message}`)
  return ((data ?? []) as Row[]).map((r, i) => ({ ...r, n: i + 1 }))
}
