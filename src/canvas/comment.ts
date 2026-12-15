import type { Repo } from '../contract/review-artifact.js'
import type { SharedCoverage } from '../contract/self-review.js'
import { type CanvasTally, tallyMarkdown } from '../review/self-review.js'
import type { CanvasZip } from './zip.js'

export const CANVAS_COMMENT_MARKER = '<!-- pr-review-canvas:v1\n'

/**
 * The static viewer's page for one pull request: the project's viewer address, `?pr=` added. The
 * address has no query of its own (`isViewerAddress`), and the names need no escaping.
 */
export function viewerPrUrl(viewer: string, repo: Repo, number: number): string {
  return `${new URL(viewer).href}?pr=${repo.owner}/${repo.name}/${number}`
}

/** The viewer page a canvas comment links, so a revision of the canvas keeps the same link. */
export function viewerUrlOf(body: string): string | undefined {
  return /^\[Open the canvas in the viewer\]\((\S+)\)/m.exec(body)?.[1]
}

/** Base64, built the same way in Node and in the browser. */
function base64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

/** How the comment says to open the canvas: the viewer first when the project has one. */
function openLine(zip: CanvasZip, viewerUrl: string | undefined): string {
  const local = `\`pr-review serve\` and open #${zip.prNumber}. If already reviewing, click **refresh**.`
  return viewerUrl === undefined
    ? `Run ${local}`
    : `[Open the canvas in the viewer](${viewerUrl}), nothing to install. Or run ${local}`
}

/** The line after the zip block when the comment carries less coverage than the canvas has. */
const COVERAGE_NOTES: Record<SharedCoverage, string> = {
  full: '',
  trimmed:
    "\n\nTest names were left out of this canvas's coverage because they didn't fit the comment size limit.",
  dropped: "\n\nTest coverage was left out of this canvas because it didn't fit the comment size limit.",
}

/** What a canvas comment says it left out of the canvas's coverage, if anything. */
export function sharedCoverageOf(body: string): SharedCoverage | undefined {
  return (['trimmed', 'dropped'] as const).find(kind => body.endsWith(`-->${COVERAGE_NOTES[kind]}`))
}

/**
 * The ZIP stays in the raw comment body; the rendered comment says what the canvas leaves open for
 * the reviewer, what the author settled, and how to open it. `viewerUrl` is the static viewer's page
 * for this pull request, when the project links one (`sharing.viewerLink`). `coverage` adds a line
 * after the zip block when the zip carries less coverage than the canvas has.
 */
export function buildCanvasComment(
  zip: CanvasZip,
  tally: CanvasTally,
  limit: number,
  viewerUrl?: string,
  coverage?: SharedCoverage
): string {
  const note = coverage === undefined ? '' : COVERAGE_NOTES[coverage]
  const body = `PR Review Canvas for commit ${zip.headSha}.\n\n${tallyMarkdown(tally)}\n\n${openLine(zip, viewerUrl)}\n\n${CANVAS_COMMENT_MARKER}${zip.name}\n${base64(zip.bytes)}\n-->${note}`
  if (body.length > limit) {
    throw new Error(
      `the compressed canvas comment needs ${body.length} characters; the host limit is ${limit}`
    )
  }
  return body
}

/** Only the versioned envelope is decoded. ZIP contents are checked by the normal importer. */
export function readCanvasComment(body: string): { name: string; bytes: Uint8Array } | null {
  const match = /<!-- pr-review-canvas:v1\n([A-Za-z0-9._-]+\.zip)\n([A-Za-z0-9+/]+={0,2})\n-->/.exec(body)
  if (match === null) return null
  const name = match[1]!
  const encoded = match[2]!
  if (encoded.length > 1_000_000 || encoded.length % 4 !== 0) return null
  return { name, bytes: Uint8Array.from(atob(encoded), c => c.charCodeAt(0)) }
}
