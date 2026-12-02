export type Chunk = { content: string; page: number | null; section: string | null }

const MAX_CHARS = 1800 // ~450 tokens
const OVERLAP = 200

/** Split long text into overlapping windows, preferring paragraph/sentence breaks. */
export function windowText(text: string): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim()
  if (!clean) return []
  if (clean.length <= MAX_CHARS) return [clean]

  const out: string[] = []
  let start = 0
  while (start < clean.length) {
    let end = Math.min(start + MAX_CHARS, clean.length)
    if (end < clean.length) {
      const slice = clean.slice(start, end)
      const brk = Math.max(slice.lastIndexOf('\n\n'), slice.lastIndexOf('\n'), slice.lastIndexOf('. '))
      if (brk > MAX_CHARS * 0.5) end = start + brk + 1
    }
    const piece = clean.slice(start, end).trim()
    if (piece) out.push(piece)
    if (end >= clean.length) break
    start = Math.max(end - OVERLAP, start + 1)
  }
  return out
}

/** Markdown: split by headings (ignoring ones inside code fences), then window each section. */
export function chunkMarkdown(md: string): Chunk[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const sections: { heading: string | null; body: string[] }[] = [{ heading: null, body: [] }]
  let inFence = false

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    const m = !inFence ? /^#{1,6}\s+(.+?)\s*$/.exec(line) : null
    if (m) sections.push({ heading: m[1], body: [] })
    else sections[sections.length - 1].body.push(line)
  }

  const chunks: Chunk[] = []
  for (const s of sections) {
    for (const piece of windowText(s.body.join('\n'))) {
      chunks.push({
        // Prefix the heading so the embedding knows what the text is about.
        content: s.heading ? `${s.heading}\n\n${piece}` : piece,
        page: null,
        section: s.heading,
      })
    }
  }
  return chunks
}

/** PDF: one entry per page, so citations can say "p.2". */
export function chunkPages(pages: string[]): Chunk[] {
  const chunks: Chunk[] = []
  pages.forEach((text, i) => {
    for (const piece of windowText(text)) chunks.push({ content: piece, page: i + 1, section: null })
  })
  return chunks
}
