/**
 * Chart export: standalone interactive HTML page, PNG and PDF.
 *
 * Every format reflects the CURRENT state of the chart — hidden series are
 * not exported, colors are resolved against the active theme at export time.
 * The HTML page keeps tooltips and legend dimming working offline through a
 * small self-contained runtime (EXPORT_RUNTIME below, vanilla JS, no deps);
 * PNG/PDF rasterize the resolved SVG on a canvas (the PDF is a hand-rolled
 * single-image document — see pdf.ts).
 */
import { jpegToPdf } from "./pdf.js"

export interface ExportTheme {
  background: string
  ink: string
  muted: string
  border: string
}

export interface ExportLegendEntry {
  index: number
  name: string
  color: string
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/** "Receita por trimestre" → "receita-por-trimestre". */
export function chartFilename(title: string | undefined, extension: string): string {
  const slug = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `${slug || "chart"}.${extension}`
}

/**
 * Paint properties inlined on the export clone. The live SVG is styled by the
 * element's shadow stylesheet (classes + tokens), which does NOT travel with a
 * clone — without inlining, hit rects rasterize as solid black (SVG's default
 * fill) and grid/text colors are lost.
 */
const PAINT_PROPS = [
  "fill",
  "stroke",
  "stroke-width",
  "fill-opacity",
  "stroke-opacity",
  "stroke-linejoin",
  "stroke-linecap",
  "opacity",
  "font-size",
  "font-family",
  "font-weight",
] as const

/**
 * Deep-clones the SVG resolving every computed paint style (tokens,
 * currentColor, shadow-stylesheet classes) into literal presentation
 * attributes, so the markup stands alone (exported page, raster).
 */
export function resolveSvgClone(svg: SVGSVGElement): SVGSVGElement {
  const clone = svg.cloneNode(true) as SVGSVGElement
  const originals = Array.from(svg.querySelectorAll<SVGElement>("*"))
  const clones = Array.from(clone.querySelectorAll<SVGElement>("*"))
  for (let i = 0; i < originals.length; i++) {
    const source = originals[i]!
    const target = clones[i]
    if (!target || target.tagName.toLowerCase() === "g") continue
    const computed = getComputedStyle(source)
    for (const prop of PAINT_PROPS) {
      const value = computed.getPropertyValue(prop)
      if (value) target.setAttribute(prop, value.replace(/"/g, "'"))
    }
  }
  const font = getComputedStyle(svg).fontFamily
  if (font) clone.setAttribute("style", `font-family: ${font.replace(/"/g, "'")}`)
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  return clone
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("chart raster failed"))
    img.src = url
  })
}

/**
 * Rasterizes the resolved SVG to a canvas at `scale`× the viewBox size, over
 * an opaque background (JPEG/PDF have no alpha; PNG just looks right on any
 * viewer). When a title is given it is painted above the chart.
 */
export async function rasterizeChart(
  svg: SVGSVGElement,
  theme: ExportTheme,
  title: string | undefined,
  scale = 2,
): Promise<HTMLCanvasElement> {
  const viewBox = svg.viewBox.baseVal
  const width = viewBox?.width || 520
  const height = viewBox?.height || 300
  const clone = resolveSvgClone(svg)
  clone.setAttribute("width", String(width))
  clone.setAttribute("height", String(height))
  const markup = new XMLSerializer().serializeToString(clone)
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }))
  try {
    const img = await loadImage(url)
    const header = title ? 38 : 8
    const canvas = document.createElement("canvas")
    canvas.width = Math.round((width + 16) * scale)
    canvas.height = Math.round((height + header + 8) * scale)
    const context = canvas.getContext("2d")
    if (!context) throw new Error("canvas 2d unavailable")
    context.fillStyle = theme.background
    context.fillRect(0, 0, canvas.width, canvas.height)
    if (title) {
      context.fillStyle = theme.ink
      context.font = `500 ${14 * scale}px system-ui, sans-serif`
      context.fillText(title, 8 * scale, 24 * scale)
    }
    context.drawImage(img, 8 * scale, header * scale, width * scale, height * scale)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("png encode failed"))), "image/png")
  })
}

export function canvasToPdfBlob(canvas: HTMLCanvasElement, scale = 2): Blob {
  const dataUrl = canvas.toDataURL("image/jpeg", 0.92)
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1)
  const binary = atob(base64)
  const jpeg = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) jpeg[i] = binary.charCodeAt(i)
  // canvas px are scale× CSS px; page points = CSS px × 0.75 (96dpi → 72dpi)
  const cssWidth = canvas.width / scale
  const cssHeight = canvas.height / scale
  const pdf = jpegToPdf(jpeg, canvas.width, canvas.height, cssWidth * 0.75, cssHeight * 0.75)
  return new Blob([pdf.buffer as ArrayBuffer], { type: "application/pdf" })
}

/** Triggers a client-side download of the blob. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.rel = "noopener"
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/**
 * Self-contained runtime embedded in the exported page: tooltips from the
 * [data-tip] attributes baked into the SVG, legend buttons dim their
 * [data-entry-g] marks. DOM built via createElement/textContent — model text
 * never reaches innerHTML.
 */
const EXPORT_RUNTIME = `(function(){
var tip=document.getElementById('tip');
function hide(){tip.style.display='none'}
function show(el){
  var d;try{d=JSON.parse(el.getAttribute('data-tip'))}catch(e){return}
  tip.textContent='';
  var t=document.createElement('div');t.style.fontWeight='600';t.textContent=d.t;tip.appendChild(t);
  (d.r||[]).forEach(function(r){
    var row=document.createElement('div');row.className='row';
    var sw=document.createElement('span');sw.style.cssText='flex:none;width:9px;height:9px;border-radius:2px;background:'+r.c;
    var nm=document.createElement('span');nm.className='name';nm.textContent=r.n;
    var vl=document.createElement('span');vl.className='val';vl.textContent=r.v;
    row.appendChild(sw);row.appendChild(nm);row.appendChild(vl);tip.appendChild(row);
  });
  var b=el.getBoundingClientRect();
  tip.style.display='block';
  var x=b.left+b.width/2-tip.offsetWidth/2;
  x=Math.max(8,Math.min(x,window.innerWidth-tip.offsetWidth-8));
  tip.style.left=x+'px';
  tip.style.top=Math.max(8,b.top-tip.offsetHeight-10)+'px';
}
Array.prototype.forEach.call(document.querySelectorAll('[data-tip]'),function(el){
  el.addEventListener('mouseenter',function(){show(el)});
  el.addEventListener('focus',function(){show(el)});
  el.addEventListener('mouseleave',hide);
  el.addEventListener('blur',hide);
});
Array.prototype.forEach.call(document.querySelectorAll('button[data-entry]'),function(btn){
  btn.addEventListener('click',function(){
    var on=btn.getAttribute('aria-pressed')!=='false';
    btn.setAttribute('aria-pressed',on?'false':'true');
    Array.prototype.forEach.call(document.querySelectorAll('[data-entry-g="'+btn.getAttribute('data-entry')+'"]'),function(node){
      node.style.opacity=on?'0.1':'';
    });
  });
});
})();`

export interface ChartPageOptions {
  title?: string
  language?: string
  /** Resolved (standalone) SVG markup with data-tip/data-entry-g baked in. */
  svgMarkup: string
  legend: ExportLegendEntry[]
  theme: ExportTheme
  footerNote: string
}

/** Builds the standalone interactive HTML page (a single self-contained file). */
export function buildChartPage(options: ChartPageOptions): string {
  const { theme } = options
  const title = escapeHtml(options.title ?? "Chart")
  const legend = options.legend
    .map(
      (entry) =>
        `<button type="button" data-entry="${entry.index}" aria-pressed="true">` +
        `<span class="sw" style="background:${escapeHtml(entry.color)}"></span>` +
        `${escapeHtml(entry.name)}</button>`,
    )
    .join("")
  return `<!doctype html>
<html lang="${escapeHtml(options.language ?? "en")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{margin:0;background:${theme.background};color:${theme.ink};font-family:system-ui,sans-serif;display:flex;justify-content:center;padding:32px 16px}
main{width:min(680px,100%)}
h1{font-size:16px;font-weight:600;margin:0 0 12px}
.legend{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 10px}
.legend button{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:${theme.muted};background:none;border:none;cursor:pointer;padding:2px 4px;font-family:inherit}
.legend .sw{width:10px;height:10px;border-radius:2px;display:inline-block}
.legend button[aria-pressed="false"]{opacity:.45}
svg{width:100%;height:auto;display:block}
#tip{position:fixed;display:none;background:${theme.background};border:1px solid ${theme.border};border-radius:8px;padding:8px 10px;font-size:12px;pointer-events:none;box-shadow:0 2px 10px rgb(0 0 0/.18);z-index:9;min-width:96px}
#tip .row{display:flex;align-items:center;gap:6px;margin-top:3px}
#tip .name{color:${theme.muted}}
#tip .val{margin-left:auto;font-weight:600;padding-left:12px}
footer{font-size:11px;color:${theme.muted};margin-top:14px}
</style>
</head>
<body>
<main>
<h1>${title}</h1>
${legend ? `<div class="legend">${legend}</div>` : ""}
${options.svgMarkup}
<div id="tip" role="status"></div>
<footer>${escapeHtml(options.footerNote)}</footer>
<script>${EXPORT_RUNTIME}</script>
</main>
</body>
</html>
`
}
