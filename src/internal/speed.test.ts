import { describe, expect, it } from "vitest"
import { INSTANT_CPS, resolveSpeed, speedToCps } from "./speed.js"

describe("resolveSpeed", () => {
  it("maps named values inside the 0..100 range (slow ≠ 0, fast ≠ 100)", () => {
    expect(resolveSpeed("slow")).toBe(25)
    expect(resolveSpeed("normal")).toBe(55)
    expect(resolveSpeed("fast")).toBe(85)
    expect(resolveSpeed("slow")).toBeGreaterThan(0)
    expect(resolveSpeed("fast")).toBeLessThan(100)
  })

  it("accepts numbers and clamps to 0..100", () => {
    expect(resolveSpeed(0)).toBe(0)
    expect(resolveSpeed(100)).toBe(100)
    expect(resolveSpeed(42)).toBe(42)
    expect(resolveSpeed(-30)).toBe(0)
    expect(resolveSpeed(180)).toBe(100)
  })

  it("accepts numeric strings (from attributes/selects)", () => {
    expect(resolveSpeed("10")).toBe(10)
    expect(resolveSpeed("95")).toBe(95)
  })

  it("defaults to normal for empty/unknown values", () => {
    expect(resolveSpeed(undefined)).toBe(55)
    expect(resolveSpeed(null)).toBe(55)
    expect(resolveSpeed("")).toBe(55)
    expect(resolveSpeed("bogus")).toBe(55)
  })
})

describe("speedToCps", () => {
  it("is monotonic: higher speed → more chars per second", () => {
    expect(speedToCps("slow")).toBeLessThan(speedToCps("normal"))
    expect(speedToCps("normal")).toBeLessThan(speedToCps("fast"))
    expect(speedToCps(10)).toBeLessThan(speedToCps(90))
  })

  it("speed 100 is instant; slow/normal/fast are paced (below instant)", () => {
    expect(speedToCps(100)).toBe(INSTANT_CPS)
    expect(speedToCps("fast")).toBeLessThan(INSTANT_CPS)
    expect(speedToCps("slow")).toBeGreaterThan(0)
  })
})
