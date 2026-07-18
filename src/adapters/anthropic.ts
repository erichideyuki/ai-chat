/**
 * Anthropic adapter (Messages API streaming, `stream: true`) — parses the
 * result of a fetch MADE BY THE HOST; never calls the API.
 *
 * Supported wire format (named events):
 *   event: content_block_delta
 *   data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}
 *   data: {"type":"content_block_delta","delta":{"type":"citations_delta","citation":{...}}}
 *   event: message_stop
 *   data: {"type":"message_stop"}
 *
 * Citations (answers with `citations` enabled) are mapped to the assistant-chat
 * model; `ping`/`message_start`/`content_block_start|stop`/`message_delta`
 * are ignored.
 */
import type { Citation } from "../types.js"
import { readSseEvents, type SseSource } from "./sse.js"
import type { ProviderStreamEvent } from "./types.js"

interface AnthropicCitation {
  type?: string
  url?: string
  title?: string
  cited_text?: string
  document_title?: string
  document_index?: number
  start_char_index?: number
}

interface AnthropicEvent {
  type?: string
  error?: { message?: string }
  delta?: {
    type?: string
    text?: string
    citation?: AnthropicCitation
  }
}

function toCitation(citation: AnthropicCitation, index: number): Citation {
  return {
    id:
      citation.url ??
      (citation.document_index !== undefined
        ? `anthropic-doc-${citation.document_index}-${citation.start_char_index ?? index}`
        : `anthropic-citation-${index}`),
    url: citation.url,
    title: citation.title ?? citation.document_title,
    snippet: citation.cited_text,
  }
}

/**
 * Converts the Messages API stream into uniform events.
 * `source`: the host fetch `Response` (or just its `body`).
 */
export async function* anthropicStream(source: SseSource): AsyncGenerator<ProviderStreamEvent> {
  let citationIndex = 0
  for await (const { data } of readSseEvents(source)) {
    if (data === "") continue

    let event: AnthropicEvent
    try {
      event = JSON.parse(data) as AnthropicEvent
    } catch {
      throw new Error(`Malformed Anthropic stream: ${data.slice(0, 120)}`)
    }

    switch (event.type) {
      case "content_block_delta": {
        const delta = event.delta
        if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text !== "") {
          yield { type: "text", text: delta.text }
        } else if (delta?.type === "citations_delta" && delta.citation) {
          yield { type: "citation", citation: toCitation(delta.citation, citationIndex++) }
        }
        break
      }
      case "error":
        yield { type: "error", message: event.error?.message ?? "Provider error" }
        return
      case "message_stop":
        yield { type: "done" }
        return
      default:
        // ping, message_start, content_block_start|stop, message_delta…
        break
    }
  }
  // stream ended without message_stop: treat as complete
  yield { type: "done" }
}
