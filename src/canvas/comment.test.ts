import { tallyCanvas } from '../review/self-review.js'
import { syntheticArtifact } from '../testing/synthetic.js'
import {
  buildCanvasComment,
  CANVAS_COMMENT_MARKER,
  readCanvasComment,
  sharedCoverageOf,
  viewerPrUrl,
} from './comment.js'

const zip = {
  name: 'pr-42-canvas.zip',
  headSha: 'a'.repeat(40),
  prNumber: 42,
  bytes: Uint8Array.from([0, 1, 255]),
}
const tally = tallyCanvas(syntheticArtifact())

it('round-trips binary bytes in one hidden comment and measures the complete body', () => {
  const body = buildCanvasComment(zip, tally, 65_536)
  expect(body).toContain('Run `pr-review serve`')
  expect(readCanvasComment(body)).toEqual({ name: zip.name, bytes: new Uint8Array(zip.bytes) })
  expect(buildCanvasComment(zip, tally, body.length)).toBe(body)
  expect(() => buildCanvasComment(zip, tally, body.length - 1)).toThrow(/host limit/)
})

it('says what the canvas leaves for the reviewer and what the author settled', () => {
  expect(buildCanvasComment(zip, tally, 65_536)).toContain(
    '**For the reviewer:** 1 attention point to judge (1 decide).\n**Not yet resolved by the author:** 2.'
  )
  const settled = tallyCanvas({
    ...syntheticArtifact(),
    settled: { 'fp-2': { reason: 'Covered by the e2e suite.', at: 'now' } },
  })
  expect(buildCanvasComment(zip, settled, 65_536)).toContain(
    '**Resolved by the author:** 1, each with its reason in the canvas.\n**Not yet resolved by the author:** 1.'
  )
})

it.each([
  'ordinary comment',
  '<!-- pr-review-canvas:v2\npr-42-canvas.zip\nAAH/\n-->',
  `${CANVAS_COMMENT_MARKER}pr-42-canvas.zip\n$bad\n-->`,
  `${CANVAS_COMMENT_MARKER}pr-42-canvas.zip\nAAA\n-->`,
  `${CANVAS_COMMENT_MARKER}pr-42-canvas.zip\n${'A'.repeat(1_000_004)}\n-->`,
])('ignores unsupported or malformed envelopes %#', body => {
  expect(readCanvasComment(body)).toBeNull()
})

it("links the viewer's page for the pull request first, and keeps the local app as the other way", () => {
  const url = viewerPrUrl('https://example.com/tools/viewer/', { owner: 'acme', name: 'widgets' }, 42)
  expect(url).toBe('https://example.com/tools/viewer/?pr=acme/widgets/42')
  const body = buildCanvasComment(zip, tally, 65_536, url)
  expect(body).toContain(
    '[Open the canvas in the viewer](https://example.com/tools/viewer/?pr=acme/widgets/42), nothing to install. Or run `pr-review serve` and open #42.'
  )
  expect(readCanvasComment(body)).toEqual({ name: zip.name, bytes: new Uint8Array(zip.bytes) })
  expect(buildCanvasComment(zip, tally, 65_536)).not.toContain('in the viewer')
})

it('adds a line after the zip block when the comment carries less coverage, and still reads it', () => {
  const plain = buildCanvasComment(zip, tally, 65_536)
  expect(buildCanvasComment(zip, tally, 65_536, undefined, 'full')).toBe(plain)
  expect(sharedCoverageOf(plain)).toBeUndefined()
  const notes = {
    trimmed:
      "Test names were left out of this canvas's coverage because they didn't fit the comment size limit.",
    dropped: "Test coverage was left out of this canvas because it didn't fit the comment size limit.",
  }
  for (const [shared, note] of Object.entries(notes)) {
    const body = buildCanvasComment(zip, tally, 65_536, undefined, shared as 'trimmed' | 'dropped')
    expect(body).toBe(`${plain}\n\n${note}`)
    expect(readCanvasComment(body)).toEqual({ name: zip.name, bytes: new Uint8Array(zip.bytes) })
    expect(sharedCoverageOf(body)).toBe(shared)
    // The line counts toward the limit.
    expect(() => buildCanvasComment(zip, tally, body.length - 1, undefined, shared as 'dropped')).toThrow(
      /host limit/
    )
  }
})
