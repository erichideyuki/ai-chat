import { describe, expect, it } from "vitest"
import { jpegToPdf } from "./pdf.js"
import { formatValue, niceTicks } from "./scale.js"
import { layoutChart } from "./layout.js"
import { CHART_PALETTE, isChartLanguage, parseChartSpec } from "./spec.js"

const BAR_JSON = JSON.stringify({
  type: "bar",
  title: "Receita",
  x: ["Q1", "Q2", "Q3", "Q4"],
  series: [
    { name: "2024", data: [10, 14, 13, 19] },
    { name: "2025", data: [12, 18, 15, 24] },
  ],
})

describe("parseChartSpec", () => {
  it("normalizes a valid bar spec", () => {
    const spec = parseChartSpec(BAR_JSON)!
    expect(spec.type).toBe("bar")
    expect(spec.title).toBe("Receita")
    expect(spec.x).toEqual(["Q1", "Q2", "Q3", "Q4"])
    expect(spec.series).toHaveLength(2)
    expect(spec.series[1]!.data).toEqual([12, 18, 15, 24])
    expect(spec.stacked).toBe(false)
  })

  it("rejects invalid JSON, unknown types and empty series", () => {
    expect(parseChartSpec("{oops")).toBeNull()
    expect(parseChartSpec(`{"type":"radar","series":[{"data":[1]}]}`)).toBeNull()
    expect(parseChartSpec(`{"type":"bar","series":[]}`)).toBeNull()
    expect(parseChartSpec(`{"type":"bar"}`)).toBeNull()
    expect(parseChartSpec(`[1,2,3]`)).toBeNull()
  })

  it("generates x labels when missing and coerces values", () => {
    const spec = parseChartSpec(`{"type":"line","series":[{"data":[1,"2",null]}]}`)!
    expect(spec.x).toEqual(["1", "2", "3"])
    expect(spec.series[0]!.data).toEqual([1, 2, 0])
    expect(spec.series[0]!.name).toBe("#1")
  })

  it("maps donut to pie + donut flag and clamps negative slices", () => {
    const spec = parseChartSpec(`{"type":"donut","x":["a","b"],"series":[{"data":[5,-3]}]}`)!
    expect(spec.type).toBe("pie")
    expect(spec.donut).toBe(true)
    expect(spec.series[0]!.data).toEqual([5, 0])
  })

  it("rejects a pie with no positive values", () => {
    expect(parseChartSpec(`{"type":"pie","series":[{"data":[0,0]}]}`)).toBeNull()
  })

  it("accepts only #hex colors (never arbitrary CSS)", () => {
    const good = parseChartSpec(`{"type":"bar","series":[{"data":[1],"color":"#ff0000"}]}`)!
    expect(good.series[0]!.color).toBe("#ff0000")
    const bad = parseChartSpec(
      `{"type":"bar","series":[{"data":[1],"color":"url(https://x)"}]}`,
    )!
    expect(bad.series[0]!.color).toBeUndefined()
  })

  it("parses scatter [x, y] pairs and rejects malformed points", () => {
    const spec = parseChartSpec(`{"type":"scatter","series":[{"data":[[1,2],[3,4]]}]}`)!
    expect(spec.series[0]!.xy).toEqual([
      [1, 2],
      [3, 4],
    ])
    expect(parseChartSpec(`{"type":"scatter","series":[{"data":[1,2]}]}`)).toBeNull()
  })

  it("caps the series count at 8", () => {
    const series = Array.from({ length: 12 }, () => ({ data: [1] }))
    const spec = parseChartSpec(JSON.stringify({ type: "bar", series }))!
    expect(spec.series).toHaveLength(8)
  })

  it("isChartLanguage matches only the chart fence dialect", () => {
    expect(isChartLanguage("chart")).toBe(true)
    expect(isChartLanguage("Chart")).toBe(true)
    expect(isChartLanguage("ts")).toBe(false)
    expect(isChartLanguage(undefined)).toBe(false)
  })
})

describe("niceTicks", () => {
  it("produces round steps covering the domain", () => {
    const ticks = niceTicks(0, 24, 5)
    expect(ticks.min).toBe(0)
    expect(ticks.max).toBeGreaterThanOrEqual(24)
    expect(ticks.values[0]).toBe(ticks.min)
    expect(ticks.values.at(-1)).toBe(ticks.max)
    expect(ticks.values.length).toBeGreaterThanOrEqual(4)
  })

  it("extends to zero when includeZero is set", () => {
    expect(niceTicks(10, 24, 5, true).min).toBe(0)
    expect(niceTicks(-24, -10, 5, true).max).toBe(0)
  })

  it("handles a flat domain", () => {
    const ticks = niceTicks(5, 5, 5)
    expect(ticks.max).toBeGreaterThan(ticks.min)
  })

  it("emits no float artifacts", () => {
    for (const v of niceTicks(0, 0.7, 5).values) {
      expect(String(v).length).toBeLessThan(8)
    }
  })
})

describe("formatValue", () => {
  it("caps decimals", () => {
    expect(formatValue(7 * 1.1, "en")).toBe("7.7")
    expect(formatValue(0.1 + 0.2, "en")).toBe("0.3")
  })
})

describe("layoutChart", () => {
  const spec = parseChartSpec(BAR_JSON)!

  it("lays out grouped bars for every visible series", () => {
    const layout = layoutChart(spec, new Set())
    expect(layout.series).toHaveLength(2)
    expect(layout.series[0]!.bars).toHaveLength(4)
    expect(layout.hits).toHaveLength(4)
    expect(layout.hits[0]!.rows).toHaveLength(2)
    expect(layout.legend).toHaveLength(2)
    // bars sit inside the plot area
    for (const s of layout.series)
      for (const bar of s.bars!) {
        expect(bar.x).toBeGreaterThanOrEqual(layout.plot.x)
        expect(bar.x + bar.w).toBeLessThanOrEqual(layout.plot.x + layout.plot.w + 0.01)
      }
  })

  it("recomputes the scale when a series is hidden", () => {
    const all = layoutChart(spec, new Set())
    const hidden = layoutChart(spec, new Set([1]))
    expect(hidden.series).toHaveLength(1)
    expect(hidden.hits[0]!.rows).toHaveLength(1)
    expect(hidden.legend[1]!.hidden).toBe(true)
    // without the 24-max series the top tick shrinks
    const topAll = Number(all.yTicks.at(-1)!.label.replace(",", "."))
    const topHidden = Number(hidden.yTicks.at(-1)!.label.replace(",", "."))
    expect(topHidden).toBeLessThan(topAll)
  })

  it("stacks bars when stacked is set", () => {
    const stackedLayout = layoutChart({ ...spec, stacked: true }, new Set())
    const q1a = stackedLayout.series[0]!.bars![0]!
    const q1b = stackedLayout.series[1]!.bars![0]!
    // same x (single column), second segment sits on top of the first
    expect(q1b.x).toBe(q1a.x)
    expect(q1b.y + q1b.h).toBeCloseTo(q1a.y, 1)
  })

  it("builds line paths and area closes to the baseline", () => {
    const line = parseChartSpec(`{"type":"line","x":["a","b"],"series":[{"data":[1,3]}]}`)!
    const layout = layoutChart(line, new Set())
    expect(layout.series[0]!.linePath).toMatch(/^M [\d.]+ [\d.]+ L/)
    const area = layoutChart({ ...line, type: "area" }, new Set())
    expect(area.series[0]!.areaPath).toMatch(/Z$/)
  })

  it("lays out pie slices summing to 100%", () => {
    const pie = parseChartSpec(`{"type":"pie","x":["a","b","c"],"series":[{"data":[1,2,7]}]}`)!
    const layout = layoutChart(pie, new Set())
    expect(layout.slices).toHaveLength(3)
    const pct = layout.slices.reduce((sum, s) => sum + s.pct, 0)
    expect(pct).toBeCloseTo(100, 5)
    expect(layout.legend).toHaveLength(3)
    expect(layout.hits).toHaveLength(3)
  })

  it("hides pie slices toggled off and renormalizes", () => {
    const pie = parseChartSpec(`{"type":"pie","x":["a","b"],"series":[{"data":[5,5]}]}`)!
    const layout = layoutChart(pie, new Set([0]))
    expect(layout.slices).toHaveLength(1)
    expect(layout.slices[0]!.pct).toBeCloseTo(100, 5)
  })

  it("survives everything hidden", () => {
    const layout = layoutChart(spec, new Set([0, 1]))
    expect(layout.series).toHaveLength(0)
    expect(layout.hits).toHaveLength(0)
  })

  it("assigns palette colors by series index", () => {
    const layout = layoutChart(spec, new Set())
    expect(layout.series[0]!.color).toBe(CHART_PALETTE[0])
    expect(layout.series[1]!.color).toBe(CHART_PALETTE[1])
  })
})

describe("jpegToPdf", () => {
  it("produces a structurally valid single-image PDF", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
    const pdf = jpegToPdf(jpeg, 800, 600, 600, 450)
    const text = Array.from(pdf, (b) => String.fromCharCode(b)).join("")
    expect(text.startsWith("%PDF-1.4")).toBe(true)
    expect(text).toContain("/Subtype /Image")
    expect(text).toContain("/Filter /DCTDecode")
    expect(text).toContain(`/Length ${jpeg.length}`)
    expect(text).toContain("/MediaBox [0 0 600 450]")
    expect(text).toContain("/Im0 Do")
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true)
    // xref offsets point at the right objects
    const startxref = Number(text.match(/startxref\n(\d+)/)![1])
    expect(text.slice(startxref, startxref + 4)).toBe("xref")
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]))
    expect(offsets).toHaveLength(5)
    offsets.forEach((at, i) => {
      expect(text.slice(at, at + 8)).toBe(`${i + 1} 0 obj\n`.slice(0, 8))
    })
  })
})
