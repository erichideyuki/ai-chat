import type { Citation } from "../types.js"
import type { ReplyHandle } from "../host.js"

/**
 * Uniform event emitted by the provider adapters (OpenAI/Anthropic).
 * The host consumes it as an AsyncIterable — directly or via {@link pipeToReply}.
 */
export type ProviderStreamEvent =
  | { type: "text"; text: string }
  | { type: "citation"; citation: Citation }
  | { type: "error"; message: string }
  | { type: "done" }

/**
 * Consumes an adapter stream forwarding into the `attachChatHost` ReplyHandle:
 * deltas → `append`, citations → `setCitations` (accumulated), error →
 * `error` (finishes), end → `done`.
 */
export async function pipeToReply(
  stream: AsyncIterable<ProviderStreamEvent>,
  reply: ReplyHandle,
): Promise<void> {
  const citations: Citation[] = []
  for await (const event of stream) {
    if (event.type === "text") {
      reply.append(event.text)
    } else if (event.type === "citation") {
      citations.push(event.citation)
      reply.setCitations(citations.slice())
    } else if (event.type === "error") {
      reply.error(event.message)
      return
    } else if (event.type === "done") {
      break
    }
  }
  reply.done()
}
