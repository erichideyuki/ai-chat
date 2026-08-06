/**
 * Inline SVGs, stroke/fill currentColor — no sprite dependency.
 *
 * IMPORTANT: fragments interpolated inside <svg> MUST use Lit's `svg` template
 * tag (not `html`) — otherwise the <path> elements are created in the HTML
 * namespace and render nothing.
 */
import { html, svg, type SVGTemplateResult, type TemplateResult } from "lit"

/** Stroke icons, 16px, outline style. */
const stroked = (paths: SVGTemplateResult): TemplateResult => html`
  <svg
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    ${paths}
  </svg>
`

/** Material Icons (fill, viewBox 24). */
const material = (paths: SVGTemplateResult): TemplateResult => html`
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    ${paths}
  </svg>
`

export const iconSend = stroked(svg`<path d="M12 19V5" /><path d="m5 12 7-7 7 7" />`)

export const iconCopy = stroked(
  svg`<rect x="9" y="9" width="13" height="13" rx="2" /><path
      d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
    />`,
)

export const iconCheck = stroked(svg`<path d="M20 6 9 17l-5-5" />`)

export const iconRewind = stroked(svg`<path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v4h4" />`)

export const iconDown = stroked(svg`<path d="M12 5v14" /><path d="m19 12-7 7-7-7" />`)

/** Material "keyboard_return" — send. */
export const iconEnter = material(
  svg`<path d="M19 7v4H5.83l3.58-3.59L8 6l-6 6 6 6 1.41-1.41L5.83 13H21V7z" />`,
)

/** Material "stop" — stop generating. */
export const iconStop = material(svg`<path d="M6 6h12v12H6z" />`)

export const iconDownload = stroked(
  svg`<path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M5 21h14" />`,
)
