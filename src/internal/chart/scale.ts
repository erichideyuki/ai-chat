/**
 * Linear "nice ticks" scale for the chart axes (pure, unit-tested).
 * Classic nice-numbers: step = {1, 2, 5} × 10^k closest to range/count,
 * bounds snapped outward to step multiples.
 */

export interface Ticks {
  min: number
  max: number
  step: number
  values: number[]
}

function niceStep(rough: number): number {
  const power = Math.pow(10, Math.floor(Math.log10(rough)))
  const fraction = rough / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10
  return nice * power
}

export function niceTicks(rawMin: number, rawMax: number, count = 5, includeZero = false): Ticks {
  let min = Math.min(rawMin, rawMax)
  let max = Math.max(rawMin, rawMax)
  if (includeZero) {
    min = Math.min(min, 0)
    max = Math.max(max, 0)
  }
  if (min === max) {
    if (min === 0) max = 1
    else if (min > 0) {
      max = min * 1.1
      min = includeZero ? 0 : min * 0.9
    } else {
      min = min * 1.1
      max = includeZero ? 0 : max * 0.9
    }
  }
  const step = niceStep((max - min) / Math.max(1, count))
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const values: number[] = []
  // epsilon guards float drift (0.30000000000000004 must still hit hi)
  for (let v = lo; v <= hi + step / 1e6; v += step) {
    values.push(Math.abs(v) < step / 1e6 ? 0 : Number(v.toPrecision(12)))
  }
  return { min: lo, max: hi, step, values }
}

/** Formats a value for display: locale-aware, capped decimals, no artifacts. */
export function formatValue(value: number, language?: string): string {
  const abs = Math.abs(value)
  const decimals = abs !== 0 && abs < 1 ? 3 : 2
  try {
    return new Intl.NumberFormat(language || undefined, {
      maximumFractionDigits: decimals,
    }).format(value)
  } catch {
    return String(Number(value.toFixed(decimals)))
  }
}
