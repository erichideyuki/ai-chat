/**
 * Declarative chart spec — the wire format for interactive charts.
 *
 * The model emits DATA (a ```chart fenced JSON block), never code: all
 * interactivity is trusted component code. Anything that fails validation
 * makes parseChartSpec return null and the fence falls back to a regular
 * highlighted code block — a model that does not know the dialect (or emits
 * broken JSON) degrades gracefully.
 */

export type ChartType = "bar" | "line" | "area" | "pie" | "scatter"

export interface ChartSeriesSpec {
  /** Legend/tooltip label. Defaults to "#n". */
  name: string
  /** #hex only (validated — arbitrary CSS values never reach an attribute). */
  color?: string
  /** y value per category (cartesian) / slice values (pie). */
  data: number[]
  /** scatter only: [x, y] pairs. */
  xy?: Array<[number, number]>
}

export interface ChartSpec {
  type: ChartType
  /** type:"donut" in the wire format becomes pie + donut:true. */
  donut: boolean
  title?: string
  /** Category labels (cartesian) / slice labels (pie). Generated when absent. */
  x: string[]
  series: ChartSeriesSpec[]
  stacked: boolean
  xLabel?: string
  yLabel?: string
  yMin?: number
  yMax?: number
}

const TYPES = new Set(["bar", "line", "area", "pie", "donut", "scatter"])
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

const MAX_SERIES = 8
const MAX_CATEGORIES = 120
const MAX_POINTS = 1000

function num(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : (value as number)
  return typeof n === "number" && Number.isFinite(n) ? n : 0
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed === "" ? undefined : trimmed.slice(0, 200)
}

function color(value: unknown): string | undefined {
  return typeof value === "string" && HEX_COLOR.test(value.trim()) ? value.trim() : undefined
}

function finiteOrUndefined(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : (value as number)
  return typeof n === "number" && Number.isFinite(n) ? n : undefined
}

/**
 * Parses and normalizes the JSON body of a ```chart fence.
 * Returns null when the input is not a usable spec (fallback: code block).
 */
export function parseChartSpec(source: string): ChartSpec | null {
  let raw: unknown
  try {
    raw = JSON.parse(source)
  } catch {
    return null
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>

  const rawType = typeof input.type === "string" ? input.type.trim().toLowerCase() : ""
  if (!TYPES.has(rawType)) return null
  const donut = rawType === "donut" || input.donut === true
  const type = (rawType === "donut" ? "pie" : rawType) as ChartType

  if (!Array.isArray(input.series) || input.series.length === 0) return null

  const series: ChartSeriesSpec[] = []
  for (const [index, entry] of input.series.slice(0, MAX_SERIES).entries()) {
    if (typeof entry !== "object" || entry === null) return null
    const s = entry as Record<string, unknown>
    const rawData = s.data
    if (!Array.isArray(rawData) || rawData.length === 0) return null
    const parsed: ChartSeriesSpec = {
      name: text(s.name) ?? `#${index + 1}`,
      color: color(s.color),
      data: [],
    }
    if (type === "scatter") {
      const xy: Array<[number, number]> = []
      for (const point of rawData.slice(0, MAX_POINTS)) {
        if (!Array.isArray(point) || point.length < 2) return null
        xy.push([num(point[0]), num(point[1])])
      }
      parsed.xy = xy
      parsed.data = xy.map((p) => p[1])
    } else {
      parsed.data = rawData.slice(0, MAX_CATEGORIES).map(num)
      if (type === "pie") parsed.data = parsed.data.map((v) => Math.max(0, v))
    }
    series.push(parsed)
  }
  if (type === "pie" && series.length > 1) series.length = 1
  const first = series[0]
  if (!first) return null

  const count =
    type === "scatter" ? 0 : Math.max(...series.map((s) => s.data.length))
  const xRaw = Array.isArray(input.x) ? input.x : []
  const x: string[] = []
  for (let i = 0; i < count; i++) {
    const label = xRaw[i]
    x.push(
      typeof label === "string" || typeof label === "number"
        ? String(label).slice(0, 80)
        : String(i + 1),
    )
  }
  // pie without positive values has nothing to draw
  if (type === "pie" && !first.data.some((v) => v > 0)) return null

  return {
    type,
    donut,
    title: text(input.title),
    x,
    series,
    stacked: input.stacked === true,
    xLabel: text(input.xLabel),
    yLabel: text(input.yLabel),
    yMin: finiteOrUndefined(input.yMin),
    yMax: finiteOrUndefined(input.yMax),
  }
}

/** Is this fence language the chart dialect? (```chart) */
export function isChartLanguage(language: string | undefined): boolean {
  return language?.toLowerCase() === "chart"
}

/** Default series palette — mid-value hues that read on light and dark. */
export const CHART_PALETTE = [
  "#3579c8",
  "#e8683a",
  "#18a179",
  "#d99a1f",
  "#d16a9f",
  "#7a63d2",
  "#1ba8c2",
  "#d4504f",
]

export function seriesColor(spec: ChartSpec, index: number): string {
  return spec.series[index]?.color ?? CHART_PALETTE[index % CHART_PALETTE.length]!
}

/** Pie slices get per-slice colors (single series). */
export function sliceColor(spec: ChartSpec, index: number): string {
  return spec.series[0]?.color && index === 0
    ? spec.series[0].color
    : CHART_PALETTE[index % CHART_PALETTE.length]!
}
