export type FinishStatus = 'complete' | 'stopped' | 'error'

/**
 * Passes a text stream through unchanged while collecting it, then calls onFinish exactly once:
 * 'complete' when the model finishes, 'stopped' when the client aborts, 'error' if the upstream fails.
 */
export function persistStream(
  source: ReadableStream<Uint8Array>,
  onFinish: (text: string, status: FinishStatus) => Promise<void>
): ReadableStream<Uint8Array> {
  const reader = source.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let finished = false

  const finish = async (status: FinishStatus) => {
    if (finished) return
    finished = true
    try {
      await onFinish(text, status)
    } catch {
      /* saving must never break the stream */
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          await finish('complete')
          controller.close()
          return
        }
        text += decoder.decode(value, { stream: true })
        controller.enqueue(value)
      } catch (e) {
        await finish('error')
        controller.error(e)
      }
    },
    async cancel(reason) {
      await finish('stopped')
      await reader.cancel(reason)
    },
  })
}
