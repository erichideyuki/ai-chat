import { afterEach, describe, expect, it } from "vitest"
import {
  fenceRegistryVersion,
  fenceRendererFor,
  hasFenceRenderer,
  isSpecialFenceLanguage,
  registerFenceRenderer,
  specialFenceLanguagePattern,
  unregisterFenceRenderer,
} from "./renderers.js"

describe("fence renderer registry", () => {
  afterEach(() => {
    unregisterFenceRenderer("mermaid")
    unregisterFenceRenderer("Mermaid")
    unregisterFenceRenderer("dot")
  })

  it("has no renderer for an unregistered language", () => {
    expect(hasFenceRenderer("mermaid")).toBe(false)
    expect(fenceRendererFor("mermaid")).toBeUndefined()
    expect(hasFenceRenderer(undefined)).toBe(false)
  })

  it("registers, finds and unregisters a renderer", () => {
    const renderer = () => ({ html: "<svg></svg>" })
    registerFenceRenderer("mermaid", renderer)
    expect(hasFenceRenderer("mermaid")).toBe(true)
    expect(fenceRendererFor("mermaid")).toBe(renderer)
    unregisterFenceRenderer("mermaid")
    expect(hasFenceRenderer("mermaid")).toBe(false)
  })

  it("is case-insensitive and trims whitespace", () => {
    registerFenceRenderer("  Mermaid  ", () => ({ html: "" }))
    expect(hasFenceRenderer("mermaid")).toBe(true)
    expect(hasFenceRenderer("MERMAID")).toBe(true)
    expect(hasFenceRenderer(" mermaid ")).toBe(true)
  })

  it("registering the same language twice replaces the renderer", () => {
    const first = () => ({ html: "first" })
    const second = () => ({ html: "second" })
    registerFenceRenderer("mermaid", first)
    registerFenceRenderer("mermaid", second)
    expect(fenceRendererFor("mermaid")).toBe(second)
  })

  it("isSpecialFenceLanguage recognizes the built-in chart type without registration", () => {
    expect(isSpecialFenceLanguage("chart")).toBe(true)
    expect(isSpecialFenceLanguage("Chart")).toBe(true)
    expect(isSpecialFenceLanguage("mermaid")).toBe(false)
    registerFenceRenderer("mermaid", () => ({ html: "" }))
    expect(isSpecialFenceLanguage("mermaid")).toBe(true)
  })

  it("bumps the registry version on register/unregister only", () => {
    const before = fenceRegistryVersion()
    registerFenceRenderer("mermaid", () => ({ html: "" }))
    expect(fenceRegistryVersion()).toBeGreaterThan(before)
    const afterRegister = fenceRegistryVersion()
    hasFenceRenderer("mermaid") // read-only calls must not bump the version
    expect(fenceRegistryVersion()).toBe(afterRegister)
    unregisterFenceRenderer("mermaid")
    expect(fenceRegistryVersion()).toBeGreaterThan(afterRegister)
  })

  it("unregistering a language that was never registered is a no-op (no version bump)", () => {
    const before = fenceRegistryVersion()
    unregisterFenceRenderer("never-registered")
    expect(fenceRegistryVersion()).toBe(before)
  })

  it("builds the pattern from chart plus every registered language", () => {
    expect(specialFenceLanguagePattern()).toBe("chart")
    registerFenceRenderer("mermaid", () => ({ html: "" }))
    registerFenceRenderer("dot", () => ({ html: "" }))
    const pattern = specialFenceLanguagePattern()
    expect(pattern).toContain("chart")
    expect(pattern).toContain("mermaid")
    expect(pattern).toContain("dot")
  })
})
