/**
 * Server-Sent Events reader — port of the opencode client pattern
 * (packages/client/src/generated/client.ts): incremental buffer with
 * streaming decode, CRLF normalization (guarding a trailing CR at chunk end),
 * block splitting on blank lines and `data:`/`event:` line extraction.
 *
 * Does NOT fetch: receives the Response (or body) of a fetch made by the HOST.
 */

export interface SseEvent {
  /** Event name (`event:`); absent on streams without named events. */
  event?: string
  /** Content of the block's `data:` lines, joined with "\n". */
  data: string
}

export type SseSource = Response | ReadableStream<Uint8Array>

/** Buffer limit (1 MiB): a block larger than this is a malformed stream. */
const MAX_BUFFER = 1_048_576

function bodyOf(source: SseSource): ReadableStream<Uint8Array> {
  if (source instanceof ReadableStream) return source
  if (!source.ok) {
    throw new Error(`HTTP response ${source.status} — the host must handle errors before parsing`)
  }
  if (source.body === null) throw new Error("Response has no body")
  return source.body
}

function parseBlock(block: string): SseEvent | undefined {
  let event: string | undefined
  const data: string[] = []
  for (const line of block.split("\n")) {
    if (line.startsWith(":")) continue // comment/keepalive
    if (line.startsWith("event:")) event = line.slice(6).trimStart()
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart())
  }
  if (data.length === 0 && event === undefined) return undefined
  return { event, data: data.join("\n") }
}

export async function* readSseEvents(source: SseSource): AsyncGenerator<SseEvent> {
  const reader = bodyOf(source).getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    for (;;) {
      const next = await reader.read()
      buffer += decoder.decode(next.value, { stream: !next.done })
      if (buffer.length > MAX_BUFFER) throw new Error("Malformed SSE stream (block > 1MiB)")
      // normalize CRLF preserving a lone CR at the chunk end (it may be half
      // of a CRLF that only completes on the next read)
      const trailingCarriageReturn = !next.done && buffer.endsWith("\r")
      if (trailingCarriageReturn) buffer = buffer.slice(0, -1)
      buffer = buffer.replaceAll("\r\n", "\n").replaceAll("\r", "\n")
      if (trailingCarriageReturn) buffer += "\r"
      if (next.done && buffer !== "") buffer += "\n\n" // flush the final block
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const parsed = parseBlock(block)
        if (parsed) yield parsed
        boundary = buffer.indexOf("\n\n")
      }
      if (next.done) return
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // reader already closed
    }
  }
}
