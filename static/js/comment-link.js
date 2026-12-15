// @ts-check
import { esc } from './dom.js'
import { currentHost, hostLabel, isPendingOnHost, postToLabel } from './host.js'
import { normalizedCommentBody } from './proposed-comment.js'

/**
 * The command that opens a comment on the forge, or nothing for an address elsewhere: a resolved
 * point's address comes from the canvas, which the pull request's author writes.
 * @param {string} url
 */
export function viewCommentHtml(url) {
  if (!url.startsWith(`${currentHost().webBase}/`)) return ''
  return `<a class="cmd" href="${esc(url)}" target="_blank" rel="noopener noreferrer">view comment</a>`
}

/**
 * Whether two comments sit on the same lines of the same side and say the same thing.
 * @param {{ path: string, line: number | null, side: string, startLine?: number | undefined, body: string }} a
 * @param {{ path: string, line: number, side: string, startLine?: number | undefined, body: string }} b
 */
export function sameAnchoredComment(a, b) {
  return (
    a.path === b.path &&
    a.line === b.line &&
    a.side === b.side &&
    (a.startLine ?? a.line) === (b.startLine ?? b.line) &&
    normalizedCommentBody(a.body) === normalizedCommentBody(b.body)
  )
}

/**
 * The lines a posted comment was written on: its original range when the host gives the range's
 * start, as GitHub does, because that range stays on the submitted text when later commits move
 * the current one. Otherwise its current lines: GitLab gives no start, and its original line can
 * be on the other side.
 * @param {{ line: number | null, startLine?: number | undefined, originalLine?: number | null | undefined, originalStartLine?: number | null | undefined }} posted
 * @returns {{ line: number | null, startLine: number | undefined }}
 */
export function postedAnchor(posted) {
  return typeof posted.originalLine === 'number' && posted.originalStartLine !== undefined
    ? { line: posted.originalLine, startLine: posted.originalStartLine ?? undefined }
    : { line: posted.line, startLine: posted.startLine }
}

/**
 * Whether a posted comment is this draft, on the lines it was written on. Callers must scope
 * comments to known posts or one review receipt.
 * @param {{ path: string, line: number | null, side: string, startLine?: number | undefined, body: string, originalLine?: number | null | undefined, originalStartLine?: number | null | undefined }} posted
 * @param {{ path: string, line: number, side: string, startLine?: number | undefined, body: string }} draft
 */
export function samePostedComment(posted, draft) {
  return sameAnchoredComment({ ...posted, ...postedAnchor(posted) }, draft)
}

/**
 * @param {import('./proposed-comment.js').ProposedComment} proposed
 * @param {ReadonlyArray<import('./contract-types.js').ReviewComment & { proposalFingerprint?: string | undefined }>} posted
 */
export function postedCommentUrl(proposed, posted) {
  const known = posted.find(
    c => c.proposalFingerprint !== undefined && c.proposalFingerprint === proposed.proposalFingerprint
  )
  return known?.url ?? posted.find(c => c.inReplyToId === undefined && samePostedComment(c, proposed))?.url
}

/**
 * Whether the proposed comment already waits in the pending review, drafted from this card.
 * @param {import('./proposed-comment.js').ProposedComment} proposed
 * @param {ReadonlyArray<import('./contract-types.js').PendingComment>} pending
 */
export function isQueuedComment(proposed, pending) {
  return pending.some(
    p =>
      (p.proposalFingerprint !== undefined && p.proposalFingerprint === proposed.proposalFingerprint) ||
      sameAnchoredComment(p, proposed)
  )
}

/**
 * What a comment written in advance (an attention point, a comment the AI Chat proposes) offers
 * for getting onto the forge: the link to the comment it was posted as, the note that it is
 * waiting in the review, or the two ways to send it. It keeps both ways while a review is open:
 * its text is written in advance, so firing one off on its own is a use of its own, not a comment
 * jumping the queue. While the review is pending on GitHub, it can only join it.
 * @param {{
 *   kind: 'point' | 'proposed',
 *   id: string,
 *   postedUrl?: string | undefined,
 *   queued?: boolean | undefined,
 *   submitted?: boolean | undefined,
 *   leadWithQueue?: boolean,
 *   blocked?: string | null,
 * }} opts `kind` names the commands (`point-post`) and the attribute that carries `id`; `blocked`
 *   disables both ways of sending and is their title
 */
export function sendCommandsHtml(opts) {
  if (opts.postedUrl !== undefined) {
    return viewCommentHtml(opts.postedUrl)
  }
  if (opts.submitted === true) {
    return '<span class="pill">submitted</span>'
  }
  if (opts.queued === true) {
    return '<span class="pill pending queued">in your review</span>'
  }
  const target = `data-${opts.kind}="${esc(opts.id)}"`
  // The tooltip is cased like its neighbours' (Edit, Copy); the word stays the command's.
  const tip = esc(`Post to ${hostLabel()}`)
  // `data-disabled-reason` keeps the capability gate from enabling it again.
  const blocked =
    opts.blocked === undefined || opts.blocked === null
      ? ''
      : ` disabled data-disabled-reason="${esc(opts.blocked)}" title="${esc(opts.blocked)}"`
  const postTitle = blocked === '' ? ` title="${tip}"` : blocked
  const post = `<button class="cmd" type="button" data-act="${opts.kind}-post" ${target} data-needs-post data-tooltip="${tip}"${postTitle}>${postToLabel()}</button>`
  const queue = `<button class="cmd${opts.leadWithQueue === true ? ' fill' : ''}" type="button" data-act="${opts.kind}-queue" ${target}${blocked}>add to review</button>`
  if (isPendingOnHost()) {
    return queue
  }
  return opts.leadWithQueue === true ? queue + post : post + queue
}
