import { afterEach, describe, expect, it } from "vitest"
import { stream } from "./stream.js"
import { registerFenceRenderer, unregisterFenceRenderer } from "./renderers.js"

const CHART = '```chart\n{"type":"bar","series":[{"data":[1,2]}]}\n```'

describe("stream (static chart fences)", () => {
  it("keeps plain complete text as a single full block", () => {
    const blocks = stream("# hi\n\nworld", false)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.mode).toBe("full")
  })

  it("splits chart fences out of complete text", () => {
    const blocks = stream(`before\n\n${CHART}\n\nafter`, false)
    expect(blocks.map((b) => b.mode)).toEqual(["full", "code", "full"])
    const chart = blocks[1]!
    expect(chart.language).toBe("chart")
    expect(chart.complete).toBe(true)
    expect(chart.src).toBe('{"type":"bar","series":[{"data":[1,2]}]}')
  })

  it("leaves other fences inside the full block", () => {
    const blocks = stream("x\n\n```ts\nconst a = 1\n```\n", false)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.mode).toBe("full")
  })

  it("skips the split when reference-link definitions are present", () => {
    const blocks = stream(`[doc]: https://example.com\n\nsee [doc]\n\n${CHART}`, false)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.mode).toBe("full")
  })

  it("still emits chart code blocks on the live path", () => {
    const blocks = stream(`text\n\n${CHART}\n\ntail`, true)
    const chart = blocks.find((b) => b.mode === "code")
    expect(chart?.language).toBe("chart")
    expect(chart?.complete).toBe(true)
  })

  it("marks a live open chart fence as incomplete", () => {
    const blocks = stream('text\n\n```chart\n{"type":', true)
    const tail = blocks.at(-1)!
    expect(tail.mode).toBe("code")
    expect(tail.language).toBe("chart")
    expect(tail.complete).toBeUndefined()
  })
})

describe("stream (static host-registered renderer fences)", () => {
  afterEach(() => unregisterFenceRenderer("mermaid"))

  const MERMAID = "```mermaid\nflowchart LR\n  A --> B\n```"

  it("does NOT split an unregistered language, even if named like a real tool", () => {
    const blocks = stream(`before\n\n${MERMAID}\n\nafter`, false)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.mode).toBe("full")
  })

  it("splits a REGISTERED language into its own code block", () => {
    registerFenceRenderer("mermaid", () => ({ html: "<svg></svg>" }))
    const blocks = stream(`before\n\n${MERMAID}\n\nafter`, false)
    expect(blocks.map((b) => b.mode)).toEqual(["full", "code", "full"])
    const fence = blocks[1]!
    expect(fence.language).toBe("mermaid")
    expect(fence.complete).toBe(true)
    expect(fence.src).toBe("flowchart LR\n  A --> B")
  })

  it("stops splitting once unregistered again", () => {
    registerFenceRenderer("mermaid", () => ({ html: "<svg></svg>" }))
    unregisterFenceRenderer("mermaid")
    const blocks = stream(`before\n\n${MERMAID}\n\nafter`, false)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.mode).toBe("full")
  })
})
