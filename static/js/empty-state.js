// @ts-check
/** @typedef {import('./contract-types.js').PrBundle} PrBundle */
import { DISMISS_BAR_HTML } from './bar-dismissal.js'
import { esc } from './dom.js'
import { isViewer } from './host.js'
import { pendingCount, pendingLabel } from './pending.js'

export const DROP_ZONE_ID = 'zip'

/**
 * What the drop zone shows. `over` is a file dragged across it, `busy` an upload in flight, and
 * `error` the last failure, which stays until the next attempt.
 * @typedef {{ phase: 'idle' | 'over' | 'busy', progress: number, error: string | null }} DropState
 */

/** @type {DropState} */
export const INITIAL_DROP_STATE = { phase: 'idle', progress: 0, error: null }

/**
 * @typedef {{ type: 'enter' } | { type: 'leave' } | { type: 'start' } | { type: 'progress', fraction: number }
 *   | { type: 'done' } | { type: 'fail', message: string }} DropEvent
 */

/**
 * @param {DropState} state
 * @param {DropEvent} event
 * @returns {DropState}
 */
export function dropReducer(state, event) {
  switch (event.type) {
    case 'enter':
      return state.phase === 'busy' ? state : { ...state, phase: 'over' }
    case 'leave':
      return state.phase === 'busy' ? state : { ...state, phase: 'idle' }
    case 'start':
      return { phase: 'busy', progress: 0, error: null }
    case 'progress':
      return state.phase === 'busy' ? { ...state, progress: Math.min(Math.max(event.fraction, 0), 1) } : state
    case 'done':
      return { phase: 'idle', progress: 1, error: null }
    case 'fail':
      return { phase: 'idle', progress: 0, error: event.message }
  }
}

/**
 * A looser form of the export name grammar `parseCanvasZipName` (src/canvas/name.ts) holds for the
 * server: enough to catch the wrong file before it is uploaded, never a second copy of the check.
 */
const CANVAS_NAME_RE = /^(?:pr-([1-9]\d*)|ref)-.+-canvas\.zip$/i

/**
 * The file the user picked has to be a canvas zip for this pull request. The name is only a first
 * check; the server reads the zip itself and answers CANVAS_INVALID or CANVAS_PR_MISMATCH when it
 * is not one. A canvas exported before the PR existed is named `ref-` and names no PR.
 * @param {string} filename
 * @param {number} prNumber the PR the page is on
 * @returns {string | null} the problem, or null when the name is fine
 */
export function validateCanvasFilename(filename, prNumber) {
  if (!filename.toLowerCase().endsWith('.zip')) {
    return 'that is not a zip file'
  }
  const match = CANVAS_NAME_RE.exec(filename)
  if (!match) {
    return 'that zip is not a review canvas export'
  }
  const named = match[1] === undefined ? undefined : Number(match[1])
  if (named !== undefined && named !== prNumber) {
    return `that canvas was exported for PR #${named}, not #${prNumber}`
  }
  return null
}

/**
 * The refusals no retry can clear, each with what to do next: the zip is a canvas of the wrong
 * thing, or its commit already has another pull request's canvas. Anything else the discovery
 * reports is a download that failed, which the link and the drop zone can still rescue.
 * @type {Record<string, [problem: string, next: string]>}
 */
const SHARED_CANVAS_REFUSALS = {
  'pr-mismatch': [
    'it was exported for another pull request',
    'Ask its author for a canvas of this pull request, or generate one. ',
  ],
  'name-mismatch': [
    'it was exported from another repository',
    'Ask its author for a canvas of this pull request, or generate one. ',
  ],
  'commit-taken': [
    'the canvas stored for its commit is another pull request&rsquo;s',
    'Generate one for this pull request, or drop its ZIP here, to replace the stored one. ',
  ],
}

/**
 * Why the canvas attached to the PR did not load. The server imports it while it builds the bundle,
 * so one it could import is already the canvas this screen describes, and needs no callout.
 * @param {PrBundle} bundle
 * @returns {string}
 */
export function sharedCanvasCalloutHtml(bundle) {
  const shared = bundle.sharedCanvas
  if (!shared || shared.downloadable) {
    return ''
  }
  const name = `<span class="path">${esc(shared.name)}</span>`
  const [problem, next] = SHARED_CANVAS_REFUSALS[shared.reason ?? ''] ?? [
    `could not be downloaded (${esc(shared.reason ?? 'unknown')})`,
    `<a href="${esc(shared.url)}" target="_blank" rel="noopener noreferrer">Download it</a> and drop it here. `,
  ]
  return (
    `<div class="callout warn" role="status">A canvas is attached to this PR (${name}) but ${problem}. ` +
    next +
    '<button class="cmd" type="button" id="fetch-shared">fetch again</button></div>'
  )
}

/**
 * @param {PrBundle} bundle
 * @returns {string}
 */
function skillCommandHtml(bundle) {
  const run = bundle.chat.enabled ? 'Or run this' : 'Run this'
  // The hosted viewer is read by reviewers, who generate nothing: the command is the author's.
  const where = isViewer()
    ? 'The author generates one by running this in Claude Code or Codex in their clone of the repository. Refresh once it is shared on the pull request.'
    : `${run} in Claude Code or Codex from this repo. The page updates when the canvas is ready.`
  return (
    `<p class="hint">${where}</p>` +
    `<div class="cmdbox"><code>${esc(bundle.skillCommand)}</code><button class="cmd${bundle.chat.enabled ? '' : ' fill'}" type="button" data-copy="${esc(bundle.skillCommand)}" title="Copy">copy</button></div>`
  )
}

/**
 * What each screen with no canvas is called. A local review names the work it describes, because
 * `branch` and `uncommitted` are two different reads of the same clone.
 * @type {Record<string, string>}
 */
const LOCAL_HEADINGS = {
  branch: 'No review canvas for this branch yet',
  uncommitted: 'No review canvas for your uncommitted work yet',
}

/** @returns {string} */
function dropZoneHtml() {
  return (
    '<p class="hint">or import a canvas a teammate attached to the PR</p>' +
    `<label class="drop" for="${DROP_ZONE_ID}">Drop a canvas zip here or <span class="link">choose file</span>` +
    `<input class="sr" id="${DROP_ZONE_ID}" type="file" accept=".zip"></label>` +
    '<p class="drop-status" role="status" aria-live="polite"></p>'
  )
}

/**
 * The `missing` screen: the skill command with its copy command, the drop zone, the callout. A
 * local review has no pull request to carry an attached canvas, so it shows neither of the last two.
 * @param {PrBundle} bundle
 * @returns {string}
 */
export function renderEmptyState(bundle) {
  const heading = LOCAL_HEADINGS[bundle.local ?? ''] ?? 'No review canvas for this PR yet'
  // The hosted viewer's drafts are on GitHub, where the reader sees them.
  const drafts = isViewer() ? 0 : pendingCount(bundle.state)
  const waiting =
    drafts === 0
      ? ''
      : `<div class="callout" role="status">${pendingLabel(drafts)} waiting in your review, such as from a tour. Generate or import a canvas to read and send them here.</div>`
  const transfer = bundle.local || isViewer() ? '' : dropZoneHtml() + sharedCanvasCalloutHtml(bundle)
  return (
    '<section class="panel empty" id="empty-state" aria-labelledby="es-h">' +
    `<div class="panel-h"><h2 id="es-h">${heading}</h2></div>` +
    '<div class="body center">' +
    waiting +
    (bundle.chat.enabled
      ? '<div class="cmdbox"><button class="cmd fill" type="button" id="generate-start" aria-haspopup="dialog">generate canvas</button></div>'
      : '') +
    skillCommandHtml(bundle) +
    transfer +
    '</div></section>'
  )
}

/**
 * How far the canvas is from the head, in words.
 * @param {NonNullable<PrBundle['stale']>} stale
 * @param {PrBundle['local']} [local] which local review this is, when it is one
 * @returns {string}
 */
export function staleSummary(stale, local) {
  const canvas = stale.canvasHeadSha.slice(0, 7)
  const head = stale.currentHeadSha.slice(0, 7)
  if (local !== undefined) {
    return `The canvas is for ${canvas}; your work has moved on to ${head} since it was generated.`
  }
  if (stale.relation === 'other-base') {
    const from = stale.canvasMergeBaseSha.slice(0, 7)
    const now = stale.currentMergeBaseSha.slice(0, 7)
    return `The canvas is for ${canvas} diffed from ${from}; the pull request changed its base, and the diff now runs from ${now}.`
  }
  if (stale.relation === 'unrelated') {
    return `The canvas is for ${canvas}, which is not in this branch any more; the head is ${head}.`
  }
  const behind = stale.commitsBehind ?? 0
  return `The canvas is for ${canvas}, ${behind} commit${behind === 1 ? '' : 's'} behind the head ${head}.`
}

/**
 * A bar above the canvas. `name` is the facts it states, which is what a dismissal of it keeps.
 * @param {string} kind the class that styles it
 * @param {string} name
 * @param {string} text the bar's HTML
 * @returns {string}
 */
function barHtml(kind, name, text) {
  return `<div class="stale-bar ${kind}" role="status" data-bar="${esc(name)}"><span class="bar-text">${text}</span>${DISMISS_BAR_HTML}</div>`
}

/** The command that generates a canvas for the head, where a local app can run it. */
const STALE_GENERATE_HTML =
  '<button class="cmd" type="button" id="stale-generate" aria-haspopup="dialog">generate for current head</button>'

/**
 * The bar that stays on screen while a stale canvas is shown, so the reader is never misled about
 * which commit the diffs come from, until they dismiss it for this pair of commits.
 * @param {NonNullable<PrBundle['stale']>} stale
 * @param {PrBundle['local']} [local]
 * @returns {string}
 */
export function staleBarHtml(stale, local) {
  return barHtml(
    'outdated-bar',
    `outdated:${stale.canvasHeadSha}:${stale.currentHeadSha}${stale.relation === 'other-base' ? `:${stale.currentMergeBaseSha}` : ''}`,
    `<strong>Canvas is outdated.</strong> You are reading ${stale.relation === 'other-base' ? 'an older diff' : 'an older commit'}. ${esc(staleSummary(stale, local))}` +
      (isViewer() ? '' : ` ${STALE_GENERATE_HTML}`)
  )
}

/**
 * The note above a canvas that was generated for another commit of the pull request whose diff is
 * identical to the head's, so the canvas still applies.
 * @param {NonNullable<PrBundle['carriedOver']>} carried
 * @returns {string}
 */
export function carriedOverBarHtml(carried) {
  const canvas = carried.canvasHeadSha.slice(0, 7)
  const head = carried.currentHeadSha.slice(0, 7)
  // How far the head moved, when the bundle knows: a head that reached the same diff by a rebase
  // is no number of commits away from the canvas's commit, so the note says nothing about it.
  const behind = carried.commitsBehind
  const distance = behind === undefined ? '' : `, ${behind} commit${behind === 1 ? '' : 's'} later,`
  return barHtml(
    'carried-over-bar',
    `carried-over:${carried.canvasHeadSha}:${carried.currentHeadSha}`,
    '<strong>Canvas still applies.</strong> ' +
      esc(`It was generated for ${canvas}; the head ${head}${distance} has the identical diff.`) +
      (isViewer()
        ? ''
        : ' <button class="cmd" type="button" id="stale-generate" aria-haspopup="dialog">regenerate anyway</button>')
  )
}

/**
 * The note above a canvas that some of the reviewer's progress followed onto. Without it, the
 * already-ticked layers look like a bug. The sha is the canvas the marks were made on, which may
 * be several generations back when the reviewer marked nothing on the canvases in between.
 * @param {string} markedCanvasSha
 * @param {string} canvasSha the canvas the marks followed onto
 * @param {string} mergeBaseSha where that canvas's diff runs from
 * @returns {string}
 */
export function marksCarriedBarHtml(markedCanvasSha, canvasSha, mergeBaseSha) {
  return barHtml(
    'carried-over-bar',
    `marks-carried:${markedCanvasSha}:${canvasSha}:${mergeBaseSha}`,
    '<strong>Review progress carried over.</strong> ' +
      esc(
        `You marked these on the canvas of ${markedCanvasSha.slice(0, 7)}${markedCanvasSha === canvasSha ? ' diffed from another base' : ''}; a file keeps its mark while its diff stays the same.`
      )
  )
}

/**
 * The `stale` screen: the same card as the empty state, plus the two ways forward.
 * @param {PrBundle} bundle
 * @returns {string}
 */
export function renderStaleState(bundle) {
  const stale = bundle.stale
  const transfer = bundle.local || isViewer() ? '' : dropZoneHtml() + sharedCanvasCalloutHtml(bundle)
  return (
    '<section class="panel empty" id="empty-state" aria-labelledby="es-h">' +
    '<div class="panel-h"><h2 id="es-h">Canvas is outdated</h2></div>' +
    '<div class="body center">' +
    `<p class="hint">${stale ? esc(staleSummary(stale, bundle.local)) : ''}</p>` +
    '<div class="cmdbox"><button class="cmd fill" type="button" id="view-stale">view stale canvas</button>' +
    (isViewer() ? '' : STALE_GENERATE_HTML) +
    '</div>' +
    skillCommandHtml(bundle) +
    transfer +
    '</div></section>'
  )
}
