import { describe, expect, it } from "vitest"
import type { ReplyHandle } from "../host.js"
import type { Citation } from "../types.js"
import { openAIStream } from "./openai.js"
import { pipeToReply, type ProviderStreamEvent } from "./types.js"
import { sseResponse } from "./test-utils.js"

function fakeReply() {
  const calls: string[] = []
  let text = ""
  let citations: Citation[] | undefined
  const reply: ReplyHandle = {
    messageId: "m1",
    append(delta) {
      text += delta
      calls.push("append")
    },
    setCitations(next) {
      citations = next
      calls.push("setCitations")
    },
    done() {
      calls.push("done")
    },
    error(message) {
      calls.push(`error:${message}`)
    },
  }
  return { reply, calls, get text() { return text }, get citations() { return citations } }
}

async function* events(list: ProviderStreamEvent[]) {
  yield* list
}

describe("pipeToReply", () => {
  it("forwards text, accumulates citations and finishes with done", async () => {
    const fake = fakeReply()
    await pipeToReply(
      events([
        { type: "text", text: "Hello " },
        { type: "citation", citation: { id: "c1", title: "Um" } },
        { type: "text", text: "world" },
        { type: "citation", citation: { id: "c2", title: "Dois" } },
        { type: "done" },
      ]),
      fake.reply,
    )
    expect(fake.text).toBe("Hello world")
    expect(fake.citations?.map((c) => c.id)).toEqual(["c1", "c2"])
    expect(fake.calls.at(-1)).toBe("done")
  })

  it("error calls reply.error and does NOT call done", async () => {
    const fake = fakeReply()
    await pipeToReply(events([{ type: "text", text: "a" }, { type: "error", message: "boom" }]), fake.reply)
    expect(fake.calls).toEqual(["append", "error:boom"])
  })

  it("integrates end to end with the OpenAI adapter (mock imitating the call)", async () => {
    const fake = fakeReply()
    const response = sseResponse([
      'data: {"choices":[{"delta":{"content":"Hello from "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"mock"}}]}\n\n',
      "data: [DONE]\n\n",
    ])
    await pipeToReply(openAIStream(response), fake.reply)
    expect(fake.text).toBe("Hello from mock")
    expect(fake.calls.at(-1)).toBe("done")
  })
})
