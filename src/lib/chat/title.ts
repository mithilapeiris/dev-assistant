/** Cheap auto-title: first question, trimmed at a word boundary. (No LLM call, so it costs no quota.) */
export function makeTitle(text: string, max = 48): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return 'New chat'
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const i = cut.lastIndexOf(' ')
  return (i > 20 ? cut.slice(0, i) : cut) + '…'
}
