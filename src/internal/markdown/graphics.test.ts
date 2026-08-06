import { afterEach, describe, expect, it } from "vitest"
import { fastForwardGraphic, scanSpecialFences, scanSvg, stripPendingGraphic } from "./graphics.js"
import { registerFenceRenderer, unregisterFenceRenderer } from "./renderers.js"

const CHART = `<svg viewBox="0 0 100 50"><rect x="0" y="10" width="20" height="40"/></svg>`

describe("scanSvg", () => {
  it("finds nothing in plain text", () => {
    expect(scanSvg("hello **world**")).toEqual({ closed: [], openStart: -1 })
  })

  it("finds a closed region with exact bounds", () => {
    const text = `before ${CHART} after`
    const { closed, openStart } = scanSvg(text)
    expect(openStart).toBe(-1)
    expect(closed).toEqual([[7, 7 + CHART.length]])
    expect(text.slice(closed[0]![0], closed[0]![1])).toBe(CHART)
  })

  it("reports an unclosed region from its opening tag", () => {
    const text = `intro\n\n<svg viewBox="0 0 10 10"><rect`
    expect(scanSvg(text)).toEqual({ closed: [], openStart: 7 })
  })

  it("detects the open region as soon as '<svg' is spelled (no '>' yet)", () => {
    expect(scanSvg("see <svg viewBo").openStart).toBe(4)
  })

  it("handles nested svg elements as one region", () => {
    const text = `<svg><svg x="1"></svg><rect/></svg> tail`
    const { closed, openStart } = scanSvg(text)
    expect(openStart).toBe(-1)
    expect(closed).toEqual([[0, 35]])
  })

  it("ignores a stray closing tag", () => {
    expect(scanSvg("oops </svg> text")).toEqual({ closed: [], openStart: -1 })
  })

  it("ignores svg mentioned in inline code (backtick parity)", () => {
    expect(scanSvg("use the `<svg>` tag")).toEqual({ closed: [], openStart: -1 })
    expect(scanSvg("open a `<svg viewBox=…")).toEqual({ closed: [], openStart: -1 })
  })

  it("finds multiple sibling regions in order", () => {
    const text = `${CHART}\n\n${CHART}`
    const { closed } = scanSvg(text)
    expect(closed).toHaveLength(2)
    expect(closed[0]![1]).toBeLessThanOrEqual(closed[1]![0])
  })
})

describe("stripPendingGraphic", () => {
  it("withholds an unclosed svg and flags pending", () => {
    const result = stripPendingGraphic(`Here it is:\n\n<svg viewBox="0 0 10 10"><rect`)
    expect(result).toEqual({ text: "Here it is:\n\n", pending: true })
  })

  it("keeps a closed svg untouched", () => {
    const text = `chart: ${CHART} done`
    expect(stripPendingGraphic(text)).toEqual({ text, pending: false })
  })

  it("chops a partial <img …> tail without flagging pending", () => {
    expect(stripPendingGraphic(`see <img src="https://x/y.p`)).toEqual({
      text: "see ",
      pending: false,
    })
  })

  it("chops a '<' run that may still become <svg/<img", () => {
    for (const tail of ["<", "<s", "<sv", "<i", "<im"]) {
      expect(stripPendingGraphic(`text ${tail}`).text).toBe("text ")
    }
  })

  it("leaves ordinary '<' comparisons alone", () => {
    const text = "when a < b and 2<3 hold"
    expect(stripPendingGraphic(text)).toEqual({ text, pending: false })
  })

  it("leaves partial tags inside inline code alone", () => {
    const text = "type `<img"
    expect(stripPendingGraphic(text)).toEqual({ text, pending: false })
  })
})

describe("fastForwardGraphic", () => {
  const text = `intro ${CHART} outro`
  const start = 6
  const stop = 6 + CHART.length

  it("keeps a cursor before or at the region start", () => {
    expect(fastForwardGraphic(text, 3)).toBe(3)
    expect(fastForwardGraphic(text, start)).toBe(start)
  })

  it("jumps a cursor inside a closed region to its end", () => {
    expect(fastForwardGraphic(text, start + 5)).toBe(stop)
    expect(fastForwardGraphic(text, stop - 1)).toBe(stop)
  })

  it("keeps a cursor after the region", () => {
    expect(fastForwardGraphic(text, stop + 2)).toBe(stop + 2)
  })

  it("jumps to the end of everything received while the region is open", () => {
    const open = `intro <svg viewBox="0 0 10 10"><rect x="1"`
    expect(fastForwardGraphic(open, 10)).toBe(open.length)
  })

  it("does not jump through svg mentioned in inline code", () => {
    const code = "use `<svg>` here"
    expect(fastForwardGraphic(code, 8)).toBe(8)
  })
})

describe("scanSpecialFences", () => {
  const fence = "```chart\n{\"type\":\"bar\"}\n```\n"

  it("finds a closed chart fence with exact bounds", () => {
    const text = `before\n\n${fence}after`
    const { closed, openStart } = scanSpecialFences(text)
    expect(openStart).toBe(-1)
    expect(closed).toHaveLength(1)
    expect(text.slice(closed[0]![0], closed[0]![1])).toBe(fence)
  })

  it("reports a still-open fence", () => {
    const text = 'intro\n\n```chart\n{"type":'
    expect(scanSpecialFences(text)).toEqual({ closed: [], openStart: 7 })
  })

  it("ignores fences of unregistered languages", () => {
    expect(scanSpecialFences("```ts\nconst x = 1\n```\n")).toEqual({ closed: [], openStart: -1 })
  })

  it("matches ~~~ fences and longer marks", () => {
    const text = "~~~~chart\n{}\n~~~~\n"
    const { closed } = scanSpecialFences(text)
    expect(closed).toHaveLength(1)
  })

  it("fastForwardGraphic jumps through chart fences", () => {
    const text = `intro\n\n${fence}outro`
    const inside = 12
    expect(fastForwardGraphic(text, inside)).toBe(7 + fence.length)
    const open = 'intro\n\n```chart\n{"x": 1'
    expect(fastForwardGraphic(open, 12)).toBe(open.length)
    expect(fastForwardGraphic(text, 3)).toBe(3)
  })
})

describe("scanSpecialFences (host-registered renderer language)", () => {
  afterEach(() => unregisterFenceRenderer("mermaid"))

  it("treats a REGISTERED language the same as chart once registered", () => {
    const text = "```mermaid\nflowchart LR\n  A --> B\n```\n"
    expect(scanSpecialFences(text)).toEqual({ closed: [], openStart: -1 }) // not registered yet
    registerFenceRenderer("mermaid", () => ({ html: "<svg></svg>" }))
    const { closed, openStart } = scanSpecialFences(text)
    expect(openStart).toBe(-1)
    expect(closed).toEqual([[0, text.length]])
  })

  it("fast-forwards through an open registered-language fence, but not before registration", () => {
    const open = 'text before\n\n```mermaid\nflowchart LR\n  A --> B'
    expect(fastForwardGraphic(open, 15)).toBe(15)
    registerFenceRenderer("mermaid", () => ({ html: "<svg></svg>" }))
    expect(fastForwardGraphic(open, 15)).toBe(open.length)
  })

  it("stops treating the language as special after unregistering", () => {
    const text = "```mermaid\nflowchart LR\n```\n"
    registerFenceRenderer("mermaid", () => ({ html: "<svg></svg>" }))
    expect(scanSpecialFences(text).closed).toHaveLength(1)
    unregisterFenceRenderer("mermaid")
    expect(scanSpecialFences(text)).toEqual({ closed: [], openStart: -1 })
  })
})
