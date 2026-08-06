/**
 * <assistant-chat-chart> — interactive chart rendered from a declarative
 * ```chart spec. INTERNAL element (mounted by <assistant-chat-markdown> when a
 * chart fence completes).
 *
 * All interactivity is trusted component code (the model only supplies data):
 * hover/focus tooltips, keyboard navigation between data points, legend with
 * per-entry toggling (scales recompute over the remaining visible data), and
 * a download menu — standalone interactive HTML page, PNG and PDF — that
 * exports the CURRENT state (hidden entries stay out, theme resolved now).
 * The host can intercept the cancelable `chat-chart-download` event.
 */
import { css, html, LitElement, nothing, svg, type PropertyValues, type TemplateResult } from "lit"
import { resolveChatTranslation } from "../i18n.js"
import { iconDownload } from "../internal/icons.js"
import { layoutChart, type ChartLayout, type HitLayout } from "../internal/chart/layout.js"
import type { ChartSpec } from "../internal/chart/spec.js"
import {
  buildChartPage,
  canvasToPdfBlob,
  canvasToPngBlob,
  chartFilename,
  rasterizeChart,
  resolveSvgClone,
  saveBlob,
  type ExportTheme,
} from "../internal/chart/export.js"
import type { ChatChartDownloadDetail, ChartDownloadFormat } from "../types.js"

function tipData(hit: HitLayout): string {
  return JSON.stringify({
    t: hit.label,
    r: hit.rows.map((row) => ({ n: row.name, c: row.color, v: row.value })),
  })
}

function hitAria(hit: HitLayout): string {
  return `${hit.label}: ${hit.rows.map((row) => `${row.name} ${row.value}`).join(", ")}`
}

export class AssistantChatChart extends LitElement {
  static override properties = {
    spec: { attribute: false },
    language: { attribute: false },
    messageId: { attribute: false },
    partId: { attribute: false },
  }

  declare spec: ChartSpec | undefined
  declare language: string | undefined
  declare messageId: string | undefined
  declare partId: string | undefined

  /** Legend entries toggled off (series indexes; slice indexes for pie). */
  #hidden = new Set<number>()
  #hover: number | null = null
  #menuOpen = false

  constructor() {
    super()
    this.spec = undefined
    this.language = undefined
    this.messageId = undefined
    this.partId = undefined
  }

  protected override willUpdate(changed: PropertyValues) {
    if (changed.has("spec")) {
      this.#hidden = new Set()
      this.#hover = null
      this.#menuOpen = false
    }
  }

  #onDocumentPointerDown = (event: Event) => {
    if (!this.#menuOpen) return
    if (event.composedPath().includes(this)) return
    this.#menuOpen = false
    this.requestUpdate()
  }

  override connectedCallback() {
    super.connectedCallback()
    document.addEventListener("pointerdown", this.#onDocumentPointerDown)
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    document.removeEventListener("pointerdown", this.#onDocumentPointerDown)
  }

  // ---- interactivity ----

  #toggleEntry(index: number) {
    const next = new Set(this.#hidden)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    this.#hidden = next
    this.#hover = null
    this.requestUpdate()
  }

  #setHover(index: number | null) {
    if (this.#hover === index) return
    this.#hover = index
    this.requestUpdate()
  }

  #onHitKeydown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return
    const hits = Array.from(this.renderRoot.querySelectorAll<SVGElement>("[data-hit]"))
    const current = hits.findIndex((el) => el === event.currentTarget)
    if (current < 0) return
    const next = hits[current + (event.key === "ArrowRight" ? 1 : -1)]
    if (!next) return
    event.preventDefault()
    ;(next as SVGElement & { focus(): void }).focus()
  }

  // ---- export ----

  #exportTheme(): ExportTheme {
    const card = this.renderRoot.querySelector<HTMLElement>(".chart")
    const grid = this.renderRoot.querySelector<SVGElement>("line.grid")
    const tick = this.renderRoot.querySelector<SVGElement>("text.tick")
    const dark =
      typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches
    const background = card ? getComputedStyle(card).backgroundColor : ""
    const opaque = background && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)|transparent/.test(background)
    return {
      background: opaque ? background : dark ? "#1e2126" : "#ffffff",
      ink: card ? getComputedStyle(card).color : dark ? "#e6e6e6" : "#1f2328",
      muted: tick ? getComputedStyle(tick).fill : "#898781",
      border: grid ? getComputedStyle(grid).stroke : dark ? "#33373e" : "#e5e7eb",
    }
  }

  async #export(format: ChartDownloadFormat) {
    const spec = this.spec
    // the PLOT svg — a bare "svg" query would match the download-button icon
    const svgEl = this.renderRoot.querySelector<SVGSVGElement>(".plot svg")
    if (!spec || !svgEl) return
    this.#menuOpen = false
    this.requestUpdate()

    const extension = format
    const filename = chartFilename(spec.title, extension)
    const detail: ChatChartDownloadDetail = {
      messageId: this.messageId,
      partId: this.partId,
      format,
      spec,
      hiddenEntries: Array.from(this.#hidden).sort((a, b) => a - b),
      filename,
    }
    const proceed = this.dispatchEvent(
      new CustomEvent<ChatChartDownloadDetail>("chat-chart-download", {
        detail,
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    )
    if (!proceed) return

    const labels = resolveChatTranslation(this.language)
    const theme = this.#exportTheme()
    try {
      if (format === "html") {
        const layout = layoutChart(spec, this.#hidden, this.language)
        const clone = resolveSvgClone(svgEl)
        const markup = new XMLSerializer().serializeToString(clone)
        const page = buildChartPage({
          title: spec.title,
          language: this.language,
          svgMarkup: markup,
          legend: layout.legend
            .filter((entry) => !entry.hidden)
            .map((entry) => ({ index: entry.index, name: entry.name, color: entry.color })),
          theme,
          footerNote: labels.chartFooter,
        })
        saveBlob(new Blob([page], { type: "text/html" }), filename)
        return
      }
      const canvas = await rasterizeChart(svgEl, theme, spec.title)
      if (format === "png") saveBlob(await canvasToPngBlob(canvas), filename)
      else saveBlob(canvasToPdfBlob(canvas), filename)
    } catch {
      // export is best-effort UI sugar; the host can own it via the event
    }
  }

  // ---- templates ----

  #renderSvg(layout: ChartLayout, chartLabel: string): TemplateResult {
    const spec = this.spec!
    const hoverHit = this.#hover !== null ? layout.hits[this.#hover] : undefined
    return html`
      <svg
        viewBox="0 0 ${layout.width} ${layout.height}"
        role="img"
        aria-label=${spec.title ? `${chartLabel}: ${spec.title}` : chartLabel}
      >
        ${layout.yTicks.map(
          (tick) => svg`
            <line
              class="grid"
              x1=${layout.plot.x}
              x2=${layout.plot.x + layout.plot.w}
              y1=${tick.y}
              y2=${tick.y}
            ></line>
            <text class="tick" x=${layout.plot.x - 6} y=${tick.y + 3.5} text-anchor="end">
              ${tick.label}
            </text>
          `,
        )}
        ${layout.baselineY !== undefined
          ? svg`<line class="baseline" x1=${layout.plot.x} x2=${layout.plot.x + layout.plot.w} y1=${layout.baselineY} y2=${layout.baselineY}></line>`
          : nothing}
        ${layout.xTicks.map(
          (tick) => svg`
            <text class="tick" x=${tick.x} y=${layout.plot.y + layout.plot.h + 16} text-anchor="middle">
              ${tick.label}
            </text>
          `,
        )}
        ${layout.xLabel
          ? svg`<text class="axis" x=${layout.plot.x + layout.plot.w / 2} y=${layout.height - 4} text-anchor="middle">${layout.xLabel}</text>`
          : nothing}
        ${layout.yLabel
          ? svg`<text class="axis" transform="rotate(-90)" x=${-(layout.plot.y + layout.plot.h / 2)} y="12" text-anchor="middle">${layout.yLabel}</text>`
          : nothing}
        ${spec.type !== "pie" && hoverHit && hoverHit.w > 0
          ? svg`<rect class="band" x=${hoverHit.x} y=${hoverHit.y} width=${hoverHit.w} height=${hoverHit.h} rx="4"></rect>`
          : nothing}
        ${layout.series.map(
          (series) => svg`
            <g data-entry-g=${series.index}>
              ${series.areaPath ? svg`<path class="area" d=${series.areaPath} fill=${series.color}></path>` : nothing}
              ${series.bars?.map(
                (bar) => svg`<rect class="bar" x=${bar.x} y=${bar.y} width=${bar.w} height=${bar.h} rx="2" fill=${series.color}></rect>`,
              )}
              ${series.linePath ? svg`<path class="line" d=${series.linePath} stroke=${series.color}></path>` : nothing}
              ${spec.type !== "bar"
                ? series.dots?.map(
                    (dot) => svg`<circle class="dot" cx=${dot.x} cy=${dot.y} r=${spec.type === "scatter" ? 4 : 3} fill=${series.color}></circle>`,
                  )
                : nothing}
            </g>
          `,
        )}
        ${layout.slices.map(
          (slice, index) => svg`
            <path
              class="slice"
              d=${slice.path}
              fill=${slice.color}
              data-entry-g=${slice.index}
              data-hit=${index}
              data-tip=${tipData(layout.hits[index]!)}
              data-active=${this.#hover === index ? "true" : "false"}
              tabindex="0"
              aria-label=${hitAria(layout.hits[index]!)}
              @pointerenter=${() => this.#setHover(index)}
              @pointerleave=${() => this.#setHover(null)}
              @focus=${() => this.#setHover(index)}
              @blur=${() => this.#setHover(null)}
              @keydown=${this.#onHitKeydown}
            ></path>
          `,
        )}
        ${spec.type !== "pie"
          ? layout.hits.map(
              (hit, index) => svg`
                <rect
                  class="hit"
                  x=${hit.x}
                  y=${hit.y}
                  width=${hit.w}
                  height=${hit.h}
                  data-hit=${index}
                  data-tip=${tipData(hit)}
                  tabindex="0"
                  aria-label=${hitAria(hit)}
                  @pointerenter=${() => this.#setHover(index)}
                  @pointerleave=${() => this.#setHover(null)}
                  @focus=${() => this.#setHover(index)}
                  @blur=${() => this.#setHover(null)}
                  @keydown=${this.#onHitKeydown}
                ></rect>
              `,
            )
          : nothing}
      </svg>
    `
  }

  #renderTooltip(layout: ChartLayout): TemplateResult | typeof nothing {
    if (this.#hover === null) return nothing
    const hit = layout.hits[this.#hover]
    if (!hit) return nothing
    const fx = hit.anchorX / layout.width
    const edge = fx < 0.16 ? "start" : fx > 0.84 ? "end" : "center"
    return html`
      <div
        class="tooltip"
        data-edge=${edge}
        style="left: ${(fx * 100).toFixed(2)}%; top: ${((hit.anchorY / layout.height) * 100).toFixed(2)}%"
      >
        <div class="tooltip-title">${hit.label}</div>
        ${hit.rows.map(
          (row) => html`
            <div class="tooltip-row">
              <span class="swatch" style="background: ${row.color}"></span>
              <span class="tooltip-name">${row.name}</span>
              <span class="tooltip-value">${row.value}</span>
            </div>
          `,
        )}
      </div>
    `
  }

  protected override render() {
    const spec = this.spec
    if (!spec) return nothing
    const labels = resolveChatTranslation(this.language)
    const layout = layoutChart(spec, this.#hidden, this.language)
    const showLegend = layout.legend.length > 1
    return html`
      <div class="chart" part="chart">
        <div class="head">
          ${spec.title ? html`<span class="title">${spec.title}</span>` : html`<span></span>`}
          <div class="menu-wrap">
            <button
              class="download"
              type="button"
              aria-label=${labels.downloadChart}
              title=${labels.downloadChart}
              aria-haspopup="menu"
              aria-expanded=${this.#menuOpen ? "true" : "false"}
              @click=${() => {
                this.#menuOpen = !this.#menuOpen
                this.requestUpdate()
              }}
              @keydown=${(event: KeyboardEvent) => {
                if (event.key === "Escape" && this.#menuOpen) {
                  this.#menuOpen = false
                  this.requestUpdate()
                }
              }}
            >
              ${iconDownload}
            </button>
            ${this.#menuOpen
              ? html`
                  <div
                    class="menu"
                    role="menu"
                    aria-label=${labels.downloadChart}
                    @keydown=${(event: KeyboardEvent) => {
                      if (event.key === "Escape") {
                        this.#menuOpen = false
                        this.requestUpdate()
                      }
                    }}
                  >
                    <button type="button" role="menuitem" @click=${() => this.#export("html")}>
                      ${labels.downloadHtml}
                    </button>
                    <button type="button" role="menuitem" @click=${() => this.#export("png")}>
                      ${labels.downloadPng}
                    </button>
                    <button type="button" role="menuitem" @click=${() => this.#export("pdf")}>
                      ${labels.downloadPdf}
                    </button>
                  </div>
                `
              : nothing}
          </div>
        </div>
        ${showLegend
          ? html`
              <div class="legend">
                ${layout.legend.map(
                  (entry) => html`
                    <button
                      type="button"
                      class="legend-item"
                      aria-pressed=${entry.hidden ? "false" : "true"}
                      @click=${() => this.#toggleEntry(entry.index)}
                    >
                      <span class="swatch" style="background: ${entry.color}"></span>
                      ${entry.name}
                    </button>
                  `,
                )}
              </div>
            `
          : nothing}
        <div class="plot">${this.#renderSvg(layout, labels.chart)} ${this.#renderTooltip(layout)}</div>
      </div>
    `
  }

  static override styles = css`
    :host {
      display: block;
    }
    .chart {
      background: var(--_surface, light-dark(#f8f9fa, #1e2126));
      border: 1px solid var(--_border, light-dark(#e5e7eb, #33373e));
      border-radius: var(--_radius, 10px);
      padding: 12px 14px;
      max-width: 560px;
      box-sizing: border-box;
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 28px;
    }
    .title {
      font-size: 0.95em;
      font-weight: 600;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .menu-wrap {
      position: relative;
      flex: none;
    }
    .download {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--_text-muted, light-dark(#6b7280, #9aa0a6));
      cursor: pointer;
    }
    .download:hover,
    .download[aria-expanded="true"] {
      background: color-mix(in srgb, currentColor 10%, transparent);
      color: var(--_text, currentColor);
    }
    .download:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent, currentColor) 50%, transparent);
      outline-offset: 1px;
    }
    .menu {
      position: absolute;
      inset-inline-end: 0;
      top: calc(100% + 4px);
      display: flex;
      flex-direction: column;
      min-width: 190px;
      padding: 4px;
      background: var(--_surface, light-dark(#f8f9fa, #1e2126));
      border: 1px solid var(--_border, light-dark(#e5e7eb, #33373e));
      border-radius: 8px;
      box-shadow: 0 4px 16px rgb(0 0 0 / 0.14);
      z-index: 4;
    }
    .menu button {
      border: none;
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 0.88em;
      text-align: start;
      padding: 7px 10px;
      border-radius: 5px;
      cursor: pointer;
    }
    .menu button:hover,
    .menu button:focus-visible {
      background: color-mix(in srgb, currentColor 9%, transparent);
      outline: none;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 12px;
      margin: 4px 0 6px;
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: none;
      background: transparent;
      color: var(--_text-muted, light-dark(#6b7280, #9aa0a6));
      font: inherit;
      font-size: 0.82em;
      padding: 2px 4px;
      border-radius: 5px;
      cursor: pointer;
    }
    .legend-item[aria-pressed="false"] {
      opacity: 0.45;
    }
    .legend-item:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent, currentColor) 50%, transparent);
      outline-offset: 1px;
    }
    .swatch {
      flex: none;
      width: 10px;
      height: 10px;
      border-radius: 2px;
    }
    .plot {
      position: relative;
      margin-top: 4px;
    }
    svg {
      display: block;
      width: 100%;
      height: auto;
    }
    line.grid {
      stroke: var(--_border, light-dark(#e5e7eb, #33373e));
      stroke-width: 1;
    }
    line.baseline {
      stroke: var(--_text-muted, light-dark(#6b7280, #9aa0a6));
      stroke-opacity: 0.6;
      stroke-width: 1;
    }
    text.tick,
    text.axis {
      fill: var(--_text-muted, light-dark(#6b7280, #9aa0a6));
      font-size: 11px;
    }
    text.axis {
      font-size: 11.5px;
    }
    .band {
      fill: color-mix(in srgb, currentColor 6%, transparent);
    }
    path.line {
      fill: none;
      stroke-width: 2;
      stroke-linejoin: round;
      stroke-linecap: round;
    }
    path.area {
      fill-opacity: 0.12;
      stroke: none;
    }
    circle.dot {
      stroke: var(--_surface, light-dark(#f8f9fa, #1e2126));
      stroke-width: 1.5;
    }
    path.slice {
      stroke: var(--_surface, light-dark(#f8f9fa, #1e2126));
      stroke-width: 1.5;
      cursor: pointer;
      transition: opacity 0.15s ease;
    }
    path.slice[data-active="false"]:hover {
      opacity: 0.85;
    }
    path.slice:focus-visible,
    rect.hit:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent, currentColor) 50%, transparent);
      outline-offset: 1px;
    }
    rect.hit {
      fill: transparent;
      outline: none;
    }
    .tooltip {
      position: absolute;
      transform: translate(-50%, calc(-100% - 10px));
      background: var(--_surface, light-dark(#f8f9fa, #1e2126));
      border: 1px solid var(--_border, light-dark(#e5e7eb, #33373e));
      border-radius: 8px;
      box-shadow: 0 3px 12px rgb(0 0 0 / 0.14);
      padding: 7px 10px;
      font-size: 12px;
      line-height: 1.4;
      pointer-events: none;
      min-width: 96px;
      max-width: 240px;
      z-index: 3;
    }
    .tooltip[data-edge="start"] {
      transform: translate(-12%, calc(-100% - 10px));
    }
    .tooltip[data-edge="end"] {
      transform: translate(-88%, calc(-100% - 10px));
    }
    .tooltip-title {
      font-weight: 600;
      margin-bottom: 2px;
    }
    .tooltip-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 2px;
    }
    .tooltip-name {
      color: var(--_text-muted, light-dark(#6b7280, #9aa0a6));
    }
    .tooltip-value {
      margin-inline-start: auto;
      padding-inline-start: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    @media (prefers-reduced-motion: reduce) {
      path.slice {
        transition: none;
      }
    }
  `
}
