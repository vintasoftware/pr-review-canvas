// The same reviewed rules the page uses, so the body and the header never disagree.
import { layerProgress } from '../../static/js/progress.js'
import { withoutCommands } from '../../static/js/proposed-comment.js'
import type { CommentsPayload } from '../contract/comments.js'
import type { Layer, Pr, ReviewArtifact } from '../contract/review-artifact.js'
import type { CanvasManifest } from '../contract/canvas-manifest.js'
import type { PrState } from '../contract/state.js'
import type { CanvasLookup } from '../store/canvas-store.js'
import type { DiffedCommit } from '../store/derived-store.js'
import { draftsByCommit, marksOn } from '../../static/js/diff-identity.js'

export const REVIEW_BODY_FOOTER = 'Reviewed with the pr-review canvas (localhost).'
/** The hosted viewer's footer: the review came from the browser, with no local app behind it. */
export const VIEWER_REVIEW_BODY_FOOTER = 'Reviewed with the pr-review canvas viewer.'

// A code span: a run of backticks, then its text, then a run of the same length. A backtick with no
// closing run ends nothing, as in `settled-decisions.ts`.
const CODE_SPAN = /(?<!`)(`+)(?!`).*?[^`]\1(?!`)/g

/** Escapes what would open a link, a heading, a table cell, or raw HTML. */
function escapeProse(text: string): string {
  return text.replace(/([\\[\]<>#|])/g, '\\$1')
}

/**
 * A title on one line of a list. Code and emphasis render, as they do on the page. Outside its code
 * spans, the characters that would open a link, a heading, a table cell, or raw HTML in the
 * published review are escaped; inside one, Markdown reads no escapes, so it is copied as written.
 */
export function inlineText(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  let out = ''
  let last = 0
  for (const span of line.matchAll(CODE_SPAN)) {
    out += escapeProse(line.slice(last, span.index)) + span[0]
    last = span.index + span[0].length
  }
  return out + escapeProse(line.slice(last))
}

/**
 * The state as it applies to one canvas diff. Marks made on another canvas or another diff of it,
 * and marks whose canvas is unknown, describe other code, so they count for nothing here.
 */
export function stateForCanvas(state: PrState, canvas: DiffedCommit): PrState {
  return marksOn(state, canvas) ? state : { ...state, reviewed: {} }
}

/**
 * The diff the marks on this page describe: the canvas on the page, whether it is current, carried
 * over, or read as outdated, diffed from the merge base it was generated against, since that diff is
 * what the reviewer looked at. The head's own diff only when there is no canvas. Keyed this way, a
 * carried-over canvas keeps its marks however often the head moves, and a canvas generated again for
 * the same commit on a new base takes only the marks whose code is the same there. The page sends this
 * canvas back with every mark it makes, as `bundle.canvas`.
 */
export function reviewedDiff(found: CanvasLookup, pr: Pr, manifest: CanvasManifest | null): DiffedCommit {
  return found.status === 'missing'
    ? { headSha: pr.headSha, mergeBaseSha: pr.mergeBaseSha }
    : { headSha: found.headSha, mergeBaseSha: manifest?.mergeBaseSha ?? pr.mergeBaseSha }
}

/** The layers a human still has to look at. Empty means approve is allowed. */
export function unreviewedLayers(artifact: ReviewArtifact, state: PrState): Layer[] {
  return artifact.layers.filter(l => l.kind !== 'other' && layerProgress(l, artifact.files, state) !== 'done')
}

function section(title: string, items: string[]): string {
  return items.length === 0 ? '' : `\n\n**${title}**\n${items.map(i => `- ${i}`).join('\n')}`
}

export interface ReviewBodyInput {
  artifact: ReviewArtifact
  state: PrState
  comments: CommentsPayload
  headSha: string
  /** False leaves the body empty, for projects whose PRs must not name the tool: the reviewer writes it. */
  mentionCanvas: boolean
  /** The last line; the local app's by default. */
  footer?: string
}

/**
 * The drafts the reviewer moved into the summary, each under the place and commit it was written
 * on, since that code has changed since.
 */
function summaryDrafts(state: PrState): string {
  return draftsByCommit(state.pending)
    .summary.map(p => {
      const range =
        p.startLine !== undefined && p.startLine !== p.line ? `${p.startLine}-${p.line}` : `${p.line}`
      const where = `${p.path}:${range}${p.side === 'old' ? ' (old)' : ''}`
      return `On \`${withoutCommands(where)}\` at \`${p.headSha.slice(0, 7)}\`:\n\n${p.body}\n\n`
    })
    .join('')
}

/**
 * The body of the review the canvas posts: the drafts moved into it, what was read, what was set
 * aside, and what was said on the diff. The user sees it in the dialog and may edit it before it is
 * sent. With `mentionCanvas` off it holds the moved drafts alone, since every other line of it
 * describes the canvas.
 */
export function buildReviewBody(input: ReviewBodyInput): string {
  const { artifact, state, comments, headSha, mentionCanvas, footer = REVIEW_BODY_FOOTER } = input
  const drafts = summaryDrafts(state)
  if (!mentionCanvas) {
    return drafts.trimEnd()
  }
  const layers = artifact.layers.filter(l => l.kind !== 'other')
  const reviewed = layers.filter(l => layerProgress(l, artifact.files, state) === 'done')
  const dismissed = artifact.points.filter(p => state.dismissed[p.fingerprint] !== undefined)
  const urls = new Map<number, string>()
  for (const c of [...comments.reviewComments, ...comments.issueComments]) {
    urls.set(c.id, c.url)
  }
  const posted = state.posted.map(p => urls.get(p.commentId) ?? `comment ${p.commentId}`)
  const head = `Reviewed ${reviewed.length} of ${layers.length} ${layers.length === 1 ? 'layer' : 'layers'} on \`${headSha.slice(0, 7)}\`.`
  return (
    drafts +
    head +
    section(
      'Layers reviewed',
      reviewed.map(l => inlineText(l.title))
    ) +
    section(
      'Attention points dismissed',
      dismissed.map(p => inlineText(p.title))
    ) +
    section('Comments posted from the canvas', posted) +
    `\n\n${footer}\n`
  )
}
