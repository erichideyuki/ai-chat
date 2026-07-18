/**
 * Reveal speed for streamed text — a native feature: the host feeds text at
 * any rate and the component reveals it at the configured speed (a smooth
 * typewriter that also evens out bursty network streams).
 *
 * Accepts the named values `"slow" | "normal" | "fast"` and numbers from 0
 * (slowest) to 100 (fastest). The named values sit strictly inside the range —
 * `slow` is not 0 and `fast` is not 100 — so a host can go slower than "slow"
 * and faster than "fast". 100 is fast enough to be effectively instant.
 */
export type ChatSpeed = number | "slow" | "normal" | "fast"

/** What the component's `speed` property accepts (numeric strings too, e.g. attributes). */
export type ChatSpeedInput = ChatSpeed | (string & {}) | null | undefined

const NAMED: Record<string, number> = { slow: 25, normal: 55, fast: 85 }

/** Normalizes any accepted speed value to the 0..100 scale (default 55 = normal). */
export function resolveSpeed(speed: ChatSpeedInput): number {
  if (typeof speed === "number") return clamp(speed)
  if (speed == null || speed === "") return NAMED.normal!
  if (speed in NAMED) return NAMED[speed]!
  const n = Number(speed)
  return Number.isFinite(n) ? clamp(n) : NAMED.normal!
}

function clamp(n: number): number {
  return Math.max(0, Math.min(100, n))
}

/** Characters per second at the fastest paced speed; anything ≥ this is instant. */
const MAX_CPS = 315
const MIN_CPS = 5.43
/** cps at/above which the reveal is instant (speed near 100). */
export const INSTANT_CPS = MAX_CPS

/**
 * Maps a 0..100 speed to characters per second on an exponential curve, so the
 * slider feels linear to the eye (perception of typing rate is roughly
 * logarithmic). speed 100 hits MAX_CPS → instant.
 */
export function speedToCps(speed: ChatSpeedInput): number {
  const s = resolveSpeed(speed)
  if (s >= 100) return INSTANT_CPS
  return MIN_CPS * Math.pow(MAX_CPS / MIN_CPS, s / 100)
}
