/** Test utilities: SSE Response mocks imitating the real call. */

/**
 * Builds a mocked fetch Response whose body delivers the chunks EXACTLY as
 * given — allows simulating events split mid-way, CRLF handling, etc.
 */
export function sseResponse(chunks: string[], init?: ResponseInit): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
    ...init,
  })
}

/** Collects a whole AsyncIterable into an array. */
export async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const item of stream) out.push(item)
  return out
}
