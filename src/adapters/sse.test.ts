import { describe, expect, it } from "vitest"
import { readSseEvents } from "./sse.js"
import { collect, sseResponse } from "./test-utils.js"

describe("readSseEvents", () => {
  it("splits blocks on blank lines and extracts data:", async () => {
    const events = await collect(readSseEvents(sseResponse(['data: {"a":1}\n\ndata: {"b":2}\n\n'])))
    expect(events).toEqual([{ event: undefined, data: '{"a":1}' }, { event: undefined, data: '{"b":2}' }])
  })

  it("captures named events (event:)", async () => {
    const events = await collect(
      readSseEvents(sseResponse(["event: message_stop\ndata: {}\n\n"])),
    )
    expect(events).toEqual([{ event: "message_stop", data: "{}" }])
  })

  it("joins multiple data: lines with \\n (SSE spec)", async () => {
    const events = await collect(readSseEvents(sseResponse(["data: linha1\ndata: linha2\n\n"])))
    expect(events[0]?.data).toBe("linha1\nlinha2")
  })

  it("reassembles events split across network chunks", async () => {
    const events = await collect(
      readSseEvents(sseResponse(['data: {"tex', 't":"hi', '"}\n', "\n", 'data: {"x":1}\n\n'])),
    )
    expect(events.map((e) => e.data)).toEqual(['{"text":"hi"}', '{"x":1}'])
  })

  it("normalizes CRLF, including a lone CR at chunk end", async () => {
    const events = await collect(
      readSseEvents(sseResponse(["data: a\r", "\n\r\ndata: b\r\n\r\n"])),
    )
    expect(events.map((e) => e.data)).toEqual(["a", "b"])
  })

  it("ignores comments/keepalives (lines starting with :)", async () => {
    const events = await collect(
      readSseEvents(sseResponse([": keepalive\n\ndata: real\n\n: outro\n"])),
    )
    expect(events.map((e) => e.data)).toEqual(["real"])
  })

  it("flushes the final block without a trailing \\n\\n", async () => {
    const events = await collect(readSseEvents(sseResponse(["data: ultimo"])))
    expect(events.map((e) => e.data)).toEqual(["ultimo"])
  })

  it("accepts a raw ReadableStream (no Response)", async () => {
    const body = sseResponse(["data: x\n\n"]).body!
    const events = await collect(readSseEvents(body))
    expect(events.map((e) => e.data)).toEqual(["x"])
  })

  it("rejects an error-status Response (host must handle it first)", async () => {
    const response = sseResponse(["data: x\n\n"], { status: 500 })
    await expect(collect(readSseEvents(response))).rejects.toThrow(/500/)
  })
})
