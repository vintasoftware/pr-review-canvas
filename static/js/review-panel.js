// @ts-check
// The review tab: every comment waiting in the pending review, in one list, before any of it is
// submitted. Each draft says where it sits and where it came from, links to its line, and carries
// the same edit and delete it has on the diff.
/** @typedef {import('./contract-types.js').PendingComment} PendingComment */
/** @typedef {import('./contract-types.js').Point} Point */
/** @typedef {import('./contract-types.js').PrState} PrState */
import { esc } from './dom.js'
import { hostLabel, isViewer } from './host.js'
import { draftsByCommit } from './diff-identity.js'
import { pendingCommentHtml, pendingComments, pendingLabel, pendingRange } from './pending.js'
import { renderMarkdown, titleHtml } from './markdown.js'

export const REVIEW_PANEL_ID = 'review-panel'

/**
 * The `#line:` link to the lines a draft comments on.
 * @param {PendingComment} p
 */
function draftLink(p) {
  const range = p.startLine !== undefined && p.startLine !== p.line ? `${p.startLine}-${p.line}` : `${p.line}`
  return `#line:${p.path}:${range}${p.side === 'old' ? ':old' : ''}`
}

/**
 * What keys a draft's row, and what it shows that can change: its text, its commit, and whether
 * it is in the summary.
 * @param {PendingComment} p
 */
function draftAttrs(p) {
  return `data-pending-id="${esc(p.id)}" data-sig="${esc(JSON.stringify([p.body, p.headSha, p.mergeBaseSha, p.inSummary]))}"`
}

/**
 * Where a draft came from: an attention point, a comment AI Chat proposed, or the reader's own.
 * @param {PendingComment} p
 * @param {ReadonlyArray<Point>} points
 */
function draftOrigin(p, points) {
  const chat = p.proposalFingerprint !== undefined
  if (p.pointFingerprint !== undefined) {
    const point = points.find(q => q.fingerprint === p.pointFingerprint)
    const about = point === undefined ? 'an attention point' : `the point “${titleHtml(point.title)}”`
    return chat ? `proposed by AI Chat about ${about}` : `from ${about}`
  }
  return chat ? 'proposed by AI Chat' : 'your comment'
}

/**
 * Everything the review tab holds, drawn from the state.
 * @param {PrState | null | undefined} state
 * @param {{ on?: import('./pending.js').DiffOnScreen | undefined, points: ReadonlyArray<Point>, now: Date }} ctx
 */
export function reviewPanelHtml(state, ctx) {
  const all = pendingComments(state)
  const { current, earlier, summary } = draftsByCommit(all, ctx.on)
  if (all.length === 0) {
    return (
      '<p class="muted review-empty">Nothing waits in your review. Use <b>add to review</b> on an attention ' +
      'point, or comment on a line, to start one.</p>'
    )
  }
  const host = esc(hostLabel())
  const byPath = new Map(/** @type {Array<[string, PendingComment[]]>} */ ([]))
  for (const draft of current) {
    byPath.set(draft.path, [...(byPath.get(draft.path) ?? []), draft])
  }
  const files = [...byPath]
    .map(
      ([path, drafts]) =>
        `<h3 class="lbl review-path">${esc(path)}</h3><ol class="review-drafts">` +
        drafts
          .map(
            p =>
              `<li class="review-draft" ${draftAttrs(p)}>` +
              `<p class="review-where"><a class="loc" data-item-link href="${esc(draftLink(p))}">${esc(pendingRange(p))}</a>` +
              ` <span class="muted">· ${draftOrigin(p, ctx.points)}</span></p>` +
              pendingCommentHtml(p, ctx.now) +
              '</li>'
          )
          .join('') +
        '</ol>'
    )
    .join('')
  /**
   * A draft listed away from its line, with what can still be done with it.
   * @param {PendingComment} p
   * @param {string} moves the commands that move it, before copy and delete
   */
  const detached = (p, moves) =>
    `<li class="review-draft earlier" ${draftAttrs(p)}>` +
    `<p class="review-where">${esc(pendingRange(p))} <span class="muted">· commit ${esc(p.headSha.slice(0, 7))}${p.mergeBaseSha ? ` from ${esc(p.mergeBaseSha.slice(0, 7))}` : ''} · ${draftOrigin(p, ctx.points)}</span></p>` +
    `<div class="prose">${renderMarkdown(p.body, { github: true })}</div>` +
    `<span class="tbtns">${moves}` +
    `<button class="cmd" type="button" data-copy="${esc(p.body)}" title="Copy">copy</button>` +
    `<button class="cmd" type="button" data-act="pending-delete" data-pending-id="${esc(p.id)}">delete</button></span></li>`
  /**
   * Where an earlier draft can go: to its attention point's line on this diff when the point is
   * still in the canvas, otherwise into the review's summary as text. In the viewer the drafts are
   * GitHub's pending review, which has no summary to hold one: GitHub posts it as it is.
   * @param {PendingComment} p
   */
  const moves = p =>
    ctx.points.some(q => q.fingerprint === p.pointFingerprint)
      ? `<button class="cmd" type="button" data-act="pending-to-point" data-pending-id="${esc(p.id)}" data-needs-post>move to the point</button>`
      : isViewer()
        ? ''
        : `<button class="cmd" type="button" data-act="pending-to-summary" data-pending-id="${esc(p.id)}">move to the summary</button>`
  const old =
    earlier.length === 0
      ? ''
      : '<h3 class="lbl review-path">Written on an earlier diff</h3>' +
        (isViewer()
          ? '<p class="muted small">Their lines may name other code now. GitHub posts them as outdated comments on the code they were written on. Move each to its point, or delete it.</p>'
          : '<p class="muted small">Their lines may name other code now. Move each to its point or into the review summary, or delete it.</p>') +
        `<ol class="review-drafts">${earlier.map(p => detached(p, moves(p))).join('')}</ol>`
  const inSummary =
    summary.length === 0
      ? ''
      : '<h3 class="lbl review-path">In the review summary</h3>' +
        '<p class="muted small">These go out as text at the top of the review body, each under the line it was written on.</p>' +
        `<ol class="review-drafts">${summary.map(p => detached(p, '')).join('')}</ol>`
  // The hosted viewer's drafts are the reader's pending review on GitHub, which only they see.
  const kept = isViewer()
    ? `On ${host}, only you see them until you submit.`
    : `Nothing is on ${host} until you submit.`
  return (
    `<div class="review-head"><p><b>${esc(pendingLabel(all.length))}</b>. ${kept}</p>` +
    '<span class="tbtns">' +
    '<button class="cmd fill" type="button" data-act="pending-finish" data-needs-post>finish your review</button>' +
    '<button class="cmd" type="button" data-act="pending-discard">discard</button></span></div>' +
    files +
    old +
    inSummary
  )
}

/**
 * Draws the review tab again when the drafts changed, and the counts on its tab and launcher. A
 * draft whose text and commit did not change keeps its row, so an edit being written in it
 * survives a change to any other draft.
 * @param {ParentNode} root
 * @param {PrState} state
 * @param {{ on: import('./pending.js').DiffOnScreen, points: ReadonlyArray<Point> }} ctx
 */
export function refreshReviewPanel(root, state, ctx) {
  const drafts = pendingComments(state)
  for (const count of Array.from(root.querySelectorAll('.review-count'))) {
    count.textContent = String(drafts.length)
    count.toggleAttribute('data-empty', drafts.length === 0)
  }
  const launcher = root.querySelector('.review-launcher')
  if (launcher !== null) {
    launcher.textContent = drafts.length === 0 ? 'Your review' : `Your review · ${drafts.length}`
    // With AI Chat off, the launcher stands in for the review only while there is one.
    launcher.toggleAttribute('data-empty', drafts.length === 0)
  }
  const panel = root.querySelector(`#${REVIEW_PANEL_ID}`)
  if (panel === null) {
    return
  }
  const signature = JSON.stringify([
    [ctx.on.headSha, ctx.on.mergeBaseSha],
    drafts.map(d => [d.id, d.body, d.headSha, d.mergeBaseSha, d.inSummary]),
  ])
  if (panel.getAttribute('data-drafts') === signature) {
    return
  }
  // Moving a kept row out of the page and back drops the focus, so the box being typed in takes
  // it back, with the caret and the selection where they were.
  const focused = panel.contains(document.activeElement) ? document.activeElement : null
  const caret =
    focused instanceof HTMLTextAreaElement
      ? { start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection }
      : null
  const template = document.createElement('template')
  template.innerHTML = reviewPanelHtml(state, { ...ctx, now: new Date() })
  const drawn = new Map(
    Array.from(panel.querySelectorAll('li.review-draft')).map(li => [li.getAttribute('data-pending-id'), li])
  )
  for (const row of Array.from(template.content.querySelectorAll('li.review-draft'))) {
    const old = drawn.get(row.getAttribute('data-pending-id'))
    if (old !== undefined && old.getAttribute('data-sig') === row.getAttribute('data-sig')) {
      row.replaceWith(old)
    }
  }
  panel.replaceChildren(template.content)
  panel.setAttribute('data-drafts', signature)
  if (focused instanceof HTMLElement && focused !== document.activeElement && panel.contains(focused)) {
    focused.focus({ preventScroll: true })
    if (caret !== null && focused instanceof HTMLTextAreaElement) {
      focused.setSelectionRange(caret.start, caret.end, caret.direction)
    }
  }
}
