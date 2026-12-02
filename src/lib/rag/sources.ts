import type { Source } from './retrieve'

export type SlimSource = {
  n: number
  filename: string
  page: number | null
  section: string | null
  similarity: number
  content: string
}

export function slimSources(sources: Source[], maxChars: number): SlimSource[] {
  return sources.map((s) => ({
    n: s.n,
    filename: s.filename,
    page: s.page,
    section: s.section,
    similarity: Number(s.similarity.toFixed(3)),
    content: s.content.slice(0, maxChars),
  }))
}

/** Sources travel in a response header (base64 JSON) so the body stays a plain text stream. */
export function encodeSources(sources: Source[]): string {
  return Buffer.from(JSON.stringify(slimSources(sources, 240)), 'utf8').toString('base64')
}
