/**
 * Chart layout — pure view-model computation (spec + hidden entries → marks).
 *
 * Everything the SVG template needs is computed here in viewBox coordinates,
 * so the renderer is a dumb template and this file is unit-testable without a
 * DOM. Legend toggling re-runs the layout with the hidden set, so scales
 * recompute against the remaining visible data.
 */
import { formatValue, niceTicks } from "./scale.js"
import { seriesColor, sliceColor, type ChartSpec } from "./spec.js"

export const CHART_WIDTH = 520

export interface BarMark {
  x: number
  y: number
  w: number
  h: number
}

export interface DotMark {
  x: number
  y: number
}

export interface SeriesLayout {
  /** Index into spec.series (stable — colors follow the entity). */
  index: number
  color: string
  bars?: BarMark[]
  linePath?: string
  areaPath?: string
  dots?: DotMark[]
}

export interface SliceLayout {
  index: number
  color: string
  path: string
  value: number
  pct: number
}

export interface TooltipRow {
  name: string
  color: string
  value: string
}

/** One hover/focus target (a category, a scatter point or a pie slice). */
export interface HitLayout {
  x: number
  y: number
  w: number
  h: number
  label: string
  rows: TooltipRow[]
  anchorX: number
  anchorY: number
}

export interface LegendEntry {
  /** Series index (cartesian) or slice index (pie). */
  index: number
  name: string
  color: string
  hidden: boolean
}

export interface ChartLayout {
  width: number
  height: number
  plot: { x: number; y: number; w: number; h: number }
  yTicks: Array<{ y: number; label: string }>
  xTicks: Array<{ x: number; label: string }>
  baselineY?: number
  series: SeriesLayout[]
  slices: SliceLayout[]
  hits: HitLayout[]
  legend: LegendEntry[]
  xLabel?: string
  yLabel?: string
}

function polar(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)]
}

function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0
  const [x0, y0] = polar(cx, cy, r1, a0)
  const [x1, y1] = polar(cx, cy, r1, a1)
  if (r0 <= 0) {
    return `M ${cx} ${cy} L ${x0} ${y0} A ${r1} ${r1} 0 ${large} 1 ${x1} ${y1} Z`
  }
  const [x2, y2] = polar(cx, cy, r0, a1)
  const [x3, y3] = polar(cx, cy, r0, a0)
  return `M ${x0} ${y0} A ${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${r0} ${r0} 0 ${large} 0 ${x3} ${y3} Z`
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function pieLayout(spec: ChartSpec, hidden: Set<number>, language?: string): ChartLayout {
  const width = CHART_WIDTH
  const height = 260
  const values = spec.series[0]?.data ?? []
  const visible = values
    .map((value, index) => ({ value, index }))
    .filter((s) => !hidden.has(s.index) && s.value > 0)
  const total = visible.reduce((sum, s) => sum + s.value, 0)
  const cx = width / 2
  const cy = height / 2
  const r = Math.min(height / 2 - 16, 104)
  const r0 = spec.donut ? r * 0.55 : 0

  const slices: SliceLayout[] = []
  const hits: HitLayout[] = []
  let angle = -Math.PI / 2
  for (const { value, index } of visible) {
    const span = total > 0 ? (value / total) * Math.PI * 2 : 0
    const end = angle + span
    const pct = total > 0 ? (value / total) * 100 : 0
    slices.push({
      index,
      color: sliceColor(spec, index),
      path: arcPath(cx, cy, r0, r, angle, Math.max(end - 0.004, angle)),
      value,
      pct,
    })
    const mid = (angle + end) / 2
    const [ax, ay] = polar(cx, cy, (r0 + r) / 2, mid)
    hits.push({
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      label: spec.x[index] ?? String(index + 1),
      rows: [
        {
          name: spec.x[index] ?? String(index + 1),
          color: sliceColor(spec, index),
          value: `${formatValue(value, language)} (${formatValue(round2(pct), language)}%)`,
        },
      ],
      anchorX: round2(ax),
      anchorY: round2(ay),
    })
    angle = end
  }

  const legend: LegendEntry[] = values.map((_, index) => ({
    index,
    name: spec.x[index] ?? String(index + 1),
    color: sliceColor(spec, index),
    hidden: hidden.has(index),
  }))

  return {
    width,
    height,
    plot: { x: 0, y: 0, w: width, h: height },
    yTicks: [],
    xTicks: [],
    series: [],
    slices,
    hits,
    legend,
  }
}

export function layoutChart(spec: ChartSpec, hidden: Set<number>, language?: string): ChartLayout {
  if (spec.type === "pie") return pieLayout(spec, hidden, language)

  const width = CHART_WIDTH
  const height = 300
  const visibleSeries = spec.series
    .map((series, index) => ({ series, index }))
    .filter((s) => !hidden.has(s.index))

  // ---- y domain over the VISIBLE data ----
  let lo = Infinity
  let hi = -Infinity
  if (spec.type === "scatter") {
    for (const { series } of visibleSeries)
      for (const [, y] of series.xy ?? []) {
        lo = Math.min(lo, y)
        hi = Math.max(hi, y)
      }
  } else if (spec.stacked && spec.type === "bar") {
    for (let ci = 0; ci < spec.x.length; ci++) {
      let up = 0
      let down = 0
      for (const { series } of visibleSeries) {
        const v = series.data[ci] ?? 0
        if (v >= 0) up += v
        else down += v
      }
      lo = Math.min(lo, down)
      hi = Math.max(hi, up)
    }
  } else {
    for (const { series } of visibleSeries)
      for (const v of series.data) {
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0
    hi = 1
  }
  if (spec.yMin !== undefined) lo = Math.min(spec.yMin, lo)
  if (spec.yMax !== undefined) hi = Math.max(spec.yMax, hi)
  const includeZero = spec.type === "bar" || spec.type === "area"
  const ticks = niceTicks(lo, hi, 5, includeZero)

  // ---- frame (left margin sized by the widest tick label) ----
  const tickLabels = ticks.values.map((v) => formatValue(v, language))
  const maxTickChars = Math.max(1, ...tickLabels.map((l) => l.length))
  const left = Math.min(90, Math.max(34, maxTickChars * 7 + 12)) + (spec.yLabel ? 18 : 0)
  const bottom = 30 + (spec.xLabel ? 18 : 0)
  const plot = { x: left, y: 14, w: width - left - 14, h: height - 14 - bottom }

  const yOf = (v: number) => plot.y + plot.h - ((v - ticks.min) / (ticks.max - ticks.min)) * plot.h
  const yTicks = ticks.values.map((v, i) => ({ y: round2(yOf(v)), label: tickLabels[i]! }))
  const baselineY = ticks.min <= 0 && ticks.max >= 0 ? round2(yOf(0)) : undefined

  const series: SeriesLayout[] = []
  const hits: HitLayout[] = []
  const xTicks: Array<{ x: number; label: string }> = []

  if (spec.type === "scatter") {
    let xLo = Infinity
    let xHi = -Infinity
    for (const { series: s } of visibleSeries)
      for (const [x] of s.xy ?? []) {
        xLo = Math.min(xLo, x)
        xHi = Math.max(xHi, x)
      }
    if (!Number.isFinite(xLo) || !Number.isFinite(xHi)) {
      xLo = 0
      xHi = 1
    }
    const xScale = niceTicks(xLo, xHi, 6)
    const xOf = (v: number) => plot.x + ((v - xScale.min) / (xScale.max - xScale.min)) * plot.w
    for (const v of xScale.values) xTicks.push({ x: round2(xOf(v)), label: formatValue(v, language) })
    for (const { series: s, index } of visibleSeries) {
      const color = seriesColor(spec, index)
      const dots: DotMark[] = []
      for (const [px, py] of s.xy ?? []) {
        const x = round2(xOf(px))
        const y = round2(yOf(py))
        dots.push({ x, y })
        hits.push({
          x: x - 9,
          y: y - 9,
          w: 18,
          h: 18,
          label: s.name,
          rows: [
            {
              name: s.name,
              color,
              value: `${formatValue(px, language)} · ${formatValue(py, language)}`,
            },
          ],
          anchorX: x,
          anchorY: y,
        })
      }
      series.push({ index, color, dots })
    }
  } else {
    const n = Math.max(1, spec.x.length)
    const band = plot.w / n
    const centers = spec.x.map((_, i) => plot.x + band * i + band / 2)
    const step = Math.max(1, Math.ceil((spec.x.length * 60) / plot.w))
    spec.x.forEach((label, i) => {
      if (i % step === 0) xTicks.push({ x: round2(centers[i]!), label })
    })

    if (spec.type === "bar") {
      const inner = Math.min(band * 0.72, spec.stacked ? 44 : 44 * visibleSeries.length)
      const barW = spec.stacked ? inner : inner / Math.max(1, visibleSeries.length)
      const zeroY = yOf(Math.max(ticks.min, Math.min(ticks.max, 0)))
      const stackUp = new Array<number>(n).fill(0)
      const stackDown = new Array<number>(n).fill(0)
      visibleSeries.forEach(({ series: s, index }, vi) => {
        const bars: BarMark[] = []
        for (let ci = 0; ci < n; ci++) {
          const v = s.data[ci] ?? 0
          let y0: number
          let y1: number
          if (spec.stacked) {
            const base = v >= 0 ? stackUp[ci]! : stackDown[ci]!
            y0 = yOf(base)
            y1 = yOf(base + v)
            if (v >= 0) stackUp[ci] = base + v
            else stackDown[ci] = base + v
          } else {
            y0 = zeroY
            y1 = yOf(v)
          }
          const x = spec.stacked
            ? centers[ci]! - inner / 2
            : centers[ci]! - inner / 2 + vi * barW
          bars.push({
            x: round2(x),
            y: round2(Math.min(y0, y1)),
            w: round2(spec.stacked ? inner : Math.max(1, barW - 2)),
            h: round2(Math.max(0.5, Math.abs(y1 - y0))),
          })
        }
        series.push({ index, color: seriesColor(spec, index), bars })
      })
    } else {
      // line / area
      for (const { series: s, index } of visibleSeries) {
        const color = seriesColor(spec, index)
        const dots: DotMark[] = []
        let d = ""
        for (let ci = 0; ci < n; ci++) {
          const x = round2(centers[ci]!)
          const y = round2(yOf(s.data[ci] ?? 0))
          dots.push({ x, y })
          d += `${d === "" ? "M" : " L"} ${x} ${y}`
        }
        const layout: SeriesLayout = { index, color, linePath: d, dots }
        if (spec.type === "area" && dots.length > 0) {
          const floor = round2(yOf(Math.max(ticks.min, Math.min(ticks.max, 0))))
          layout.areaPath = `${d} L ${dots.at(-1)!.x} ${floor} L ${dots[0]!.x} ${floor} Z`
        }
        series.push(layout)
      }
    }

    // one hit per category, aggregating every visible series
    for (let ci = 0; ci < n; ci++) {
      const rows: TooltipRow[] = visibleSeries.map(({ series: s, index }) => ({
        name: s.name,
        color: seriesColor(spec, index),
        value: formatValue(s.data[ci] ?? 0, language),
      }))
      if (rows.length === 0) continue
      let top = plot.y + plot.h
      for (const sl of series) {
        const mark = sl.bars?.[ci] ?? sl.dots?.[ci]
        if (mark) top = Math.min(top, mark.y)
      }
      hits.push({
        x: round2(plot.x + band * ci),
        y: plot.y,
        w: round2(band),
        h: plot.h,
        label: spec.x[ci]!,
        rows,
        anchorX: round2(centers[ci]!),
        anchorY: round2(Math.max(plot.y, top)),
      })
    }
  }

  const legend: LegendEntry[] = spec.series.map((s, index) => ({
    index,
    name: s.name,
    color: seriesColor(spec, index),
    hidden: hidden.has(index),
  }))

  return {
    width,
    height,
    plot,
    yTicks,
    xTicks,
    baselineY,
    series,
    slices: [],
    hits,
    legend,
    xLabel: spec.xLabel,
    yLabel: spec.yLabel,
  }
}
