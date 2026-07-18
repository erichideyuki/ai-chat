/**
 * OpenAI adapter (Chat Completions streaming, `stream: true`) — parses the
 * result of a fetch MADE BY THE HOST; never calls the API.
 *
 * Supported wire format (which is what "OpenAI-compatible" means out there):
 *   data: {"choices":[{"delta":{"content":"olá"}}]}
 *   data: {"choices":[{"delta":{"annotations":[{"type":"url_citation",...}]}}]}
 *   data: [DONE]
 */
import type { Citation } from "../types.js"
import { readSseEvents, type SseSource } from "./sse.js"
import type { ProviderStreamEvent } from "./types.js"

interface OpenAIUrlCitation {
  url?: string
  title?: string
  start_index?: number
  end_index?: number
}

interface OpenAIChunk {
  error?: { message?: string }
  choices?: Array<{
    delta?: {
      content?: string | null
      annotations?: Array<{ type?: string; url_citation?: OpenAIUrlCitation }>
    }
    finish_reason?: string | null
  }>
}

function toCitation(annotation: OpenAIUrlCitation, index: number): Citation {
  return {
    id: annotation.url ?? `openai-citation-${index}`,
    url: annotation.url,
    title: annotation.title,
  }
}

/**
 * Converts the Chat Completions stream into uniform events.
 * `source`: the host fetch `Response` (or just its `body`).
 */
export async function* openAIStream(source: SseSource): AsyncGenerator<ProviderStreamEvent> {
  let citationIndex = 0
  for await (const { data } of readSseEvents(source)) {
    if (data === "" || data === "[DONE]") {
      if (data === "[DONE]") {
        yield { type: "done" }
        return
      }
      continue
    }

    let chunk: OpenAIChunk
    try {
      chunk = JSON.parse(data) as OpenAIChunk
    } catch {
      throw new Error(`Malformed OpenAI stream: ${data.slice(0, 120)}`)
    }

    if (chunk.error) {
      yield { type: "error", message: chunk.error.message ?? "Provider error" }
      return
    }

    const delta = chunk.choices?.[0]?.delta
    if (!delta) continue

    if (typeof delta.content === "string" && delta.content !== "") {
      yield { type: "text", text: delta.content }
    }
    for (const annotation of delta.annotations ?? []) {
      if (annotation.type === "url_citation" && annotation.url_citation) {
        yield { type: "citation", citation: toCitation(annotation.url_citation, citationIndex++) }
      }
    }
  }
  // stream ended without [DONE] (some proxies omit it): treat as complete
  yield { type: "done" }
}
