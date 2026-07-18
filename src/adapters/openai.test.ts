import { describe, expect, it } from "vitest"
import { openAIStream } from "./openai.js"
import { collect, sseResponse } from "./test-utils.js"

/** Chunk in the real Chat Completions wire format. */
const chunk = (delta: object) =>
  `data: ${JSON.stringify({ id: "chatcmpl-1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`

describe("openAIStream", () => {
  it("converts content deltas to text events and [DONE] to done", async () => {
    const events = await collect(
      openAIStream(
        sseResponse([
          chunk({ role: "assistant", content: "" }),
          chunk({ content: "Hello" }),
          chunk({ content: " world" }),
          'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      ),
    )
    expect(events).toEqual([
      { type: "text", text: "Hello" },
      { type: "text", text: " world" },
      { type: "done" },
    ])
  })

  it("reassembles deltas split mid-way by the network", async () => {
    const wire = chunk({ content: "abc" }) + chunk({ content: "def" }) + "data: [DONE]\n\n"
    const events = await collect(openAIStream(sseResponse([wire.slice(0, 37), wire.slice(37, 90), wire.slice(90)])))
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text)).toEqual([
      "abc",
      "def",
    ])
    expect(events.at(-1)).toEqual({ type: "done" })
  })

  it("maps url_citation annotations to citations", async () => {
    const events = await collect(
      openAIStream(
        sseResponse([
          chunk({ content: "Veja" }),
          chunk({
            annotations: [
              { type: "url_citation", url_citation: { url: "https://ex.com", title: "Exemplo" } },
            ],
          }),
          "data: [DONE]\n\n",
        ]),
      ),
    )
    expect(events).toContainEqual({
      type: "citation",
      citation: { id: "https://ex.com", url: "https://ex.com", title: "Exemplo" },
    })
  })

  it("emits error for a provider error payload and stops", async () => {
    const events = await collect(
      openAIStream(sseResponse(['data: {"error":{"message":"rate limited"}}\n\n', chunk({ content: "x" })])),
    )
    expect(events).toEqual([{ type: "error", message: "rate limited" }])
  })

  it("throws on malformed JSON", async () => {
    await expect(collect(openAIStream(sseResponse(["data: {quebrado\n\n"])))).rejects.toThrow(/Malformed/)
  })

  it("emits done even without [DONE] (proxies that omit it)", async () => {
    const events = await collect(openAIStream(sseResponse([chunk({ content: "fim" })])))
    expect(events.at(-1)).toEqual({ type: "done" })
  })

  it("ignores chunks without choices (e.g. usage-only from stream_options)", async () => {
    const events = await collect(
      openAIStream(sseResponse(['data: {"usage":{"total_tokens":10},"choices":[]}\n\n', "data: [DONE]\n\n"])),
    )
    expect(events).toEqual([{ type: "done" }])
  })
})
