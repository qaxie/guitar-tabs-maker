// Direct PDF export: each page's SVG is drawn to a high-resolution image and
// the images are wrapped in a minimal PDF, with no extra libraries.
// The music font is embedded in each SVG first: an SVG drawn as an image can't
// see fonts loaded by the page, so without it the noteheads and clefs would be missing.
import { Bravura } from '../node_modules/vexflow/build/esm/src/fonts/bravura.js'

const DPI_SCALE = 3 // 816px page × 3 ≈ 290 dpi: sharp on paper
const JPEG_QUALITY = 0.92

/** Draw one page's SVG onto a canvas and return it as JPEG bytes. */
async function pageToJpeg(svg: SVGSVGElement, width: number, height: number): Promise<Uint8Array> {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = `@font-face { font-family: 'Bravura'; src: url(${Bravura}); }`
  clone.insertBefore(style, clone.firstChild)

  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width * DPI_SCALE
    canvas.height = height * DPI_SCALE
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff' // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not draw the page'))), 'image/jpeg', JPEG_QUALITY))
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** A minimal PDF: one page per JPEG, each filling a US Letter page. */
export function buildPdf(pages: Uint8Array[], pxWidth: number, pxHeight: number, title: string): Blob {
  const ptW = (pxWidth * 72) / 96
  const ptH = (pxHeight * 72) / 96
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk
    parts.push(bytes)
    length += bytes.length
  }
  const object = (n: number, body: () => void) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    body()
    push('\nendobj\n')
  }
  // Objects: 1 catalog, 2 page tree, 3 info, then per page: page, content, image.
  const pageObj = (i: number) => 4 + i * 3
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'))
  object(2, () => push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`))
  const safeTitle = title.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7E]/g, '?')
  object(3, () => push(`<< /Title (${safeTitle}) /Producer (Guitar Tabs Maker) >>`))
  pages.forEach((jpeg, i) => {
    const n = pageObj(i)
    const content = `q ${ptW} 0 0 ${ptH} 0 0 cm /Im0 Do Q`
    object(n, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] ` +
      `/Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`))
    object(n + 1, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`))
    object(n + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${pxWidth * DPI_SCALE} /Height ${pxHeight * DPI_SCALE} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
      push(jpeg)
      push('\nendstream')
    })
  })
  const count = 4 + pages.length * 3
  const xref = length
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}

/** Turn the rendered pages into a PDF. */
export async function pagesToPdf(pageElements: HTMLElement[], width: number, height: number, title: string): Promise<Blob> {
  const jpegs: Uint8Array[] = []
  for (const page of pageElements) {
    const svg = page.querySelector('svg')
    if (svg) jpegs.push(await pageToJpeg(svg, width, height))
  }
  return buildPdf(jpegs, width, height, title)
}
