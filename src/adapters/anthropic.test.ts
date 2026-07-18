import { describe, expect, it } from "vitest"
import { anthropicStream } from "./anthropic.js"
import { collect, sseResponse } from "./test-utils.js"

/** SSE block in the real Messages API wire format. */
const wire = (type: string, payload: object = {}) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`

describe("anthropicStream", () => {
  it("converts the full event sequence into text + done", async () => {
    const events = await collect(
      anthropicStream(
        sseResponse([
          wire("message_start", { message: { id: "msg_1", role: "assistant" } }),
          wire("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
          wire("ping"),
          wire("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Hello" } }),
          wire("content_block_delta", { index: 0, delta: { type: "text_delta", text: " world" } }),
          wire("content_block_stop", { index: 0 }),
          wire("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 12 } }),
          wire("message_stop"),
        ]),
      ),
    )
    expect(events).toEqual([
      { type: "text", text: "Hello" },
      { type: "text", text: " world" },
      { type: "done" },
    ])
  })

  it("maps citations_delta to citations (url and document)", async () => {
    const events = await collect(
      anthropicStream(
        sseResponse([
          wire("content_block_delta", {
            index: 0,
            delta: {
              type: "citations_delta",
              citation: { type: "web_search_result_location", url: "https://ex.com", title: "Exemplo", cited_text: "trecho" },
            },
          }),
          wire("content_block_delta", {
            index: 0,
            delta: {
              type: "citations_delta",
              citation: { type: "char_location", document_title: "Doc", document_index: 0, start_char_index: 5, cited_text: "outro trecho" },
            },
          }),
          wire("message_stop"),
        ]),
      ),
    )
    expect(events[0]).toEqual({
      type: "citation",
      citation: { id: "https://ex.com", url: "https://ex.com", title: "Exemplo", snippet: "trecho" },
    })
    expect(events[1]).toEqual({
      type: "citation",
      citation: { id: "anthropic-doc-0-5", url: undefined, title: "Doc", snippet: "outro trecho" },
    })
  })

  it("emits error for the error event and stops", async () => {
    const events = await collect(
      anthropicStream(
        sseResponse([
          wire("error", { error: { type: "overloaded_error", message: "Overloaded" } }),
          wire("content_block_delta", { delta: { type: "text_delta", text: "must not arrive" } }),
        ]),
      ),
    )
    expect(events).toEqual([{ type: "error", message: "Overloaded" }])
  })

  it("reassembles events split mid-way by the network", async () => {
    const full = wire("content_block_delta", { index: 0, delta: { type: "text_delta", text: "abc" } }) + wire("message_stop")
    const events = await collect(anthropicStream(sseResponse([full.slice(0, 45), full.slice(45)])))
    expect(events).toEqual([{ type: "text", text: "abc" }, { type: "done" }])
  })

  it("throws on malformed JSON", async () => {
    await expect(
      collect(anthropicStream(sseResponse(["event: message_start\ndata: {quebrado\n\n"]))),
    ).rejects.toThrow(/Malformed/)
  })

  it("emits done even without message_stop", async () => {
    const events = await collect(
      anthropicStream(sseResponse([wire("content_block_delta", { delta: { type: "text_delta", text: "fim" } })])),
    )
    expect(events.at(-1)).toEqual({ type: "done" })
  })
})
