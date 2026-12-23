import type { IssueComment } from '../contract/comments.js'
import type { Repo } from '../contract/review-artifact.js'
import { type CanvasTally, tallyMarkdown } from '../review/self-review.js'
import type { CanvasZip } from './zip.js'

export const CANVAS_COMMENT_MARKER = '<!-- pr-review-canvas:v1\n'

/** The comment that sharing as `login` replaces: that login's own one carrying `marker`. */
export function ownCanvasComment(
  comments: readonly IssueComment[],
  login: string,
  marker: string = CANVAS_COMMENT_MARKER
): IssueComment | undefined {
  return comments.find(c => c.author === login && c.body.includes(marker))
}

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

/**
 * The ZIP stays in the raw comment body; the rendered comment says what the canvas leaves open for
 * the reviewer, what the author settled, and how to open it. `viewerUrl` is the static viewer's page
 * for this pull request, when the project links one (`sharing.viewerLink`).
 */
export function buildCanvasComment(
  zip: CanvasZip,
  tally: CanvasTally,
  limit: number,
  viewerUrl?: string
): string {
  const body = `PR Review Canvas for commit ${zip.headSha}.\n\n${tallyMarkdown(tally)}\n\n${openLine(zip, viewerUrl)}\n\n${CANVAS_COMMENT_MARKER}${zip.name}\n${base64(zip.bytes)}\n-->`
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
