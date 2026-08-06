/**
 * Minimal hand-rolled PDF writer: one page, one embedded JPEG (DCTDecode).
 * ~1KB of overhead instead of a PDF library dependency — all we need for
 * "download the chart as PDF". Pure function over bytes (unit-tested).
 */

function bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}

function offsetOf(parts: Uint8Array[]): number {
  return parts.reduce((sum, p) => sum + p.length, 0)
}

/**
 * Wraps a JPEG into a single-page PDF. `widthPt`/`heightPt` are page points
 * (CSS px × 0.75); the image fills the page.
 */
export function jpegToPdf(
  jpeg: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
  widthPt: number,
  heightPt: number,
): Uint8Array {
  const w = Math.max(1, Math.round(widthPt * 100) / 100)
  const h = Math.max(1, Math.round(heightPt * 100) / 100)
  const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`

  const parts: Uint8Array[] = []
  const offsets: number[] = []
  const push = (part: Uint8Array) => parts.push(part)
  const object = (body: string) => {
    offsets.push(offsetOf(parts))
    push(bytes(body))
  }

  push(bytes("%PDF-1.4\n"))
  object("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
  object("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n")
  object(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
  )
  offsets.push(offsetOf(parts))
  push(
    bytes(
      `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(pixelWidth)} ` +
        `/Height ${Math.round(pixelHeight)} /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
        `/Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    ),
  )
  push(jpeg)
  push(bytes("\nendstream\nendobj\n"))
  object(`5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`)

  const xrefAt = offsetOf(parts)
  let xref = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`
  for (const at of offsets) xref += `${String(at).padStart(10, "0")} 00000 n \n`
  xref += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`
  push(bytes(xref))

  const total = offsetOf(parts)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const part of parts) {
    out.set(part, cursor)
    cursor += part.length
  }
  return out
}
