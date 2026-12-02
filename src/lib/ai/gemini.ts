// Thin Gemini client using plain fetch (no SDK). Phase 4 wraps this behind a provider interface.
const BASE = 'https://generativelanguage.googleapis.com/v1beta'
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL ?? 'gemini-embedding-001'
export const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL ?? 'gemini-2.5-flash-lite'

// Must match vector(768) in the chunks table.
export const EMBED_DIMS = 768

export class RateLimitError extends Error {
  constructor(message = 'Rate limited by provider') {
    super(message)
    this.name = 'RateLimitError'
  }
}

function apiKey() {
  const k = process.env.GEMINI_API_KEY
  if (!k) throw new Error('GEMINI_API_KEY is not set')
  return k
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function postWithRetry(url: string, body: unknown, attempts = 3): Promise<Response> {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey() },
      body: JSON.stringify(body),
    })
    if (res.status === 429) {
      if (i === attempts - 1) throw new RateLimitError()
      await sleep(1500 * 2 ** i)
      continue
    }
    if (!res.ok) throw new Error(`Gemini error ${res.status}: ${await res.text()}`)
    return res
  }
  throw new RateLimitError()
}

export type EmbedTask = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'

export async function embedTexts(texts: string[], taskType: EmbedTask): Promise<number[][]> {
  const BATCH = 50
  const out: number[][] = []
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH)
    const res = await postWithRetry(`${BASE}/models/${EMBED_MODEL}:batchEmbedContents`, {
      requests: batch.map((text) => ({
        model: `models/${EMBED_MODEL}`,
        content: { parts: [{ text }] },
        taskType,
        outputDimensionality: EMBED_DIMS,
      })),
    })
    const json = (await res.json()) as { embeddings: { values: number[] }[] }
    for (const e of json.embeddings) out.push(e.values)
  }
  return out
}

export type ChatMessage = { role: 'user' | 'assistant'; content: string }

/** Returns a stream of plain text chunks. Cancelling the stream cancels the upstream request. */
export async function streamGemini(opts: {
  system: string
  messages: ChatMessage[]
}): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${BASE}/models/${CHAT_MODEL}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: opts.messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: { temperature: 0.2 },
    }),
  })
  if (res.status === 429) throw new RateLimitError()
  if (!res.ok || !res.body) throw new Error(`Gemini error ${res.status}: ${await res.text()}`)
  return sseToTextStream(res.body)
}

/** Converts Gemini's SSE response into a plain text byte stream. Exported for testing. */
export function sseToTextStream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const reader = body.getReader()
  let buffer = ''

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      // Keep reading until we emit something or the upstream ends; a network chunk can end mid-line.
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
          return
        }
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        let emitted = false
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload) continue
          try {
            const j = JSON.parse(payload) as {
              candidates?: { content?: { parts?: { text?: string }[] } }[]
            }
            const text = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
            if (text) {
              controller.enqueue(encoder.encode(text))
              emitted = true
            }
          } catch {
            /* ignore partial / non-JSON lines */
          }
        }
        if (emitted) return
      }
    },
    cancel() {
      return reader.cancel()
    },
  })
}
