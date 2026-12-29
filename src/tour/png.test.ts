// @vitest-environment node
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { cropBlankEnd } from './png.js'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** The PNG specification's five filters, as an encoder applies them. */
const FILTERS = [
  () => 0,
  (left: number) => left,
  (_left: number, up: number) => up,
  (left: number, up: number) => Math.floor((left + up) / 2),
  (left: number, up: number, corner: number) => {
    const plane = left + up - corner
    const [a, b, c] = [left, up, corner].map(v => Math.abs(plane - v)) as [number, number, number]
    return a <= b && a <= c ? left : b <= c ? up : corner
  },
]

/** A PNG of these rows of bytes, each stored with the filter `filterOf` names. */
function png(rows: number[][], pixel: number, filterOf: (y: number) => number, type = pixel === 4 ? 6 : 2) {
  const stride = rows[0]!.length
  const header = Buffer.alloc(13)
  header.writeUInt32BE(stride / pixel, 0)
  header.writeUInt32BE(rows.length, 4)
  header.set([8, type, 0, 0, 0], 8)
  const stored = rows.flatMap((row, y) => {
    const above = rows[y - 1] ?? row.map(() => 0)
    const guess = FILTERS[filterOf(y)]!
    return [
      filterOf(y),
      ...row.map((byte, x) => (byte - guess(row[x - pixel] ?? 0, above[x]!, above[x - pixel] ?? 0)) & 255),
    ]
  })
  const data = deflateSync(Buffer.from(stored))
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    // An encoder may split the image over chunks.
    chunk('IDAT', data.subarray(0, 5)),
    chunk('IDAT', data.subarray(5)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Four pixels a row: `drawn` rows of changing colors, then `blank` rows of one. */
function picture(drawn: number, blank: number, pixel: number): number[][] {
  const row = (y: number) => Array.from({ length: 4 * pixel }, (_, x) => (x * 37 + y * 91 + x * y * 13) & 255)
  return [
    ...Array.from({ length: drawn }, (_, y) => row(y)),
    ...Array.from({ length: blank }, () => Array<number>(4 * pixel).fill(246)),
  ]
}

const heightOf = (file: Buffer) => file.readUInt32BE(20)

describe('cropBlankEnd', () => {
  it.each([3, 4])(
    'keeps what is drawn and a margin, whatever filters the rows use (%i bytes a pixel)',
    pixel => {
      const rows = picture(20, 80, pixel)
      const filterOf = (y: number) => y % 5
      // The rows kept are those of the same image drawn without the rest of its blank end.
      const cropped = cropBlankEnd(png(rows, pixel, filterOf))
      const expected = png(rows.slice(0, 32), pixel, filterOf)
      expect(heightOf(cropped)).toBe(32)
      const dataOf = (file: Buffer) => {
        const parts: Buffer[] = []
        for (let at = 8; at < file.length; at += file.readUInt32BE(at) + 12) {
          const body = file.subarray(at + 4, at + 8 + file.readUInt32BE(at))
          expect(file.readUInt32BE(at + 4 + body.length)).toBe(crc32(body))
          if (body.toString('latin1', 0, 4) === 'IDAT') parts.push(body.subarray(4))
        }
        return inflateSync(Buffer.concat(parts))
      }
      expect(dataOf(cropped)).toEqual(dataOf(expected))
    }
  )

  it('leaves alone a picture the window cuts, one with a blank end no longer than the margin, and other formats', () => {
    const up = () => 2
    for (const file of [
      png(picture(100, 0, 3), 3, up),
      // The last rows repeat, as the sides of a box do, but they are not blank.
      png([...picture(20, 0, 3), ...Array.from({ length: 80 }, () => picture(1, 0, 3)[0]!)], 3, up),
      png(picture(20, 12, 3), 3, up),
      png(picture(20, 80, 3), 3, up, 3),
    ]) {
      expect(cropBlankEnd(file)).toBe(file)
    }
  })
})
