// Cuts the blank end off a screenshot. The browser shoots a window of a fixed height, and most pictures
// are far shorter, so the agent that looks at one would load mostly nothing.
import { deflateSync, inflateSync } from 'node:zlib'

/** The rows kept under what is drawn. */
const MARGIN = 12

/** A chunk's checksum. Node has its own only from 22.2, and the package runs on 22.0. */
function crc32(bytes: Buffer): number {
  let crc = -1
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), data.length + 8)
  return out
}

/** The neighbor a Paeth filter predicts from: `left`, `up`, or `corner`, whichever is nearest their plane. */
function paeth(left: number, up: number, corner: number): number {
  const [byLeft, byUp, byCorner] = [
    Math.abs(up - corner),
    Math.abs(left - corner),
    Math.abs(left + up - 2 * corner),
  ]
  if (byLeft <= byUp && byLeft <= byCorner) return left
  return byUp <= byCorner ? up : corner
}

/**
 * The PNG without the rows of one color at its end, but for a margin. Comes back as it is when it ends
 * in something drawn, or is not the 8-bit RGB or RGBA image a browser writes.
 */
export function cropBlankEnd(png: Buffer): Buffer {
  let header = Buffer.alloc(13)
  const parts: Buffer[] = []
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const data = png.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') header = Buffer.from(data)
    if (type === 'IDAT') parts.push(data)
    at += length + 12
  }
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)]
  // Bit depth, color type, compression, filter method, interlacing.
  const pixel = { '8,2,0,0,0': 3, '8,6,0,0,0': 4 }[header.subarray(8).join()]
  if (pixel === undefined) return png

  // Each row is a filter's number and its bytes, stored as differences from the pixel to the left and the
  // row above. Rows depend only on those above them, so the ones kept stay as they are.
  const stride = width * pixel
  const rows = inflateSync(Buffer.concat(parts))
  let above = Buffer.alloc(stride)
  let blankFrom = 0
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    const filter = rows[start]
    const row = Buffer.from(rows.subarray(start + 1, start + 1 + stride))
    for (let x = 0; x < stride; x++) {
      if (filter === 0) break
      const left = x < pixel ? 0 : (row[x - pixel] as number)
      const up = above[x] as number
      const corner = x < pixel ? 0 : (above[x - pixel] as number)
      const guess =
        filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner)
      row[x] = (row[x] as number) + guess
    }
    if (!row.equals(above)) blankFrom = y
    above = row
  }
  const oneColor = above.equals(Buffer.alloc(stride, above.subarray(0, pixel)))
  const kept = Math.min(height, blankFrom + MARGIN)
  if (!oneColor || kept === height) return png
  header.writeUInt32BE(kept, 4)
  return Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows.subarray(0, kept * (stride + 1)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
