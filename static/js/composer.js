// @ts-check
// The inline comment box. One markup for all three places it appears: on a diff line, under a
// thread as a reply, and in the overview for a PR-level comment.
/** @typedef {import('./contract-types.js').Side} Side */
/** @typedef {import('./contract-types.js').PostCommentInput} PostCommentInput */
import { cssEscape, findRow } from './anchors.js'
import { diffColumns } from './diff-layouts.js'
import { renderMarkdown } from './markdown.js'
import { esc, wideCellHtml } from './dom.js'
import { hostLabel, isViewer, noPostingTitle, postToLabel } from './host.js'

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   kind: 'inline' | 'reply' | 'issue',
 *   path?: string,
 *   line?: number,
 *   side?: Side,
 *   startLine?: number,
 *   inReplyToId?: number,
 *   pointFingerprint?: string,
 *   proposalFingerprint?: string,
 *   body?: string,
 *   pendingActive?: boolean,
 *   pendingId?: string,
 * }} ComposerOptions
 */

/** @param {ComposerOptions} opts */
function dataAttributes(opts) {
  const pairs = [
    ['data-kind', opts.kind],
    ['data-path', opts.path],
    ['data-line', opts.line],
    ['data-side', opts.side],
    ['data-start-line', opts.startLine],
    ['data-in-reply-to', opts.inReplyToId],
    ['data-fingerprint', opts.pointFingerprint],
    ['data-proposal-fingerprint', opts.proposalFingerprint],
    ['data-pending-id', opts.pendingId],
    ['data-pending-active', opts.pendingActive === true ? '1' : '0'],
  ]
  return pairs
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${String(name)}="${esc(value)}"`)
    .join('')
}

/**
 * The commands under the box, which are the ones the forge's own page offers.
 *
 * With no review open, a comment on a diff line can go either way: into a review it starts, or
 * straight out on its own. Once a review is open it can only join it. Posting one comment on its
 * own would publish it while the rest of the review is still held back, so that way is closed for
 * as long as something is waiting, and the drafts are submitted together.
 *
 * A draft being edited has neither: it is already in the review, so it is only saved.
 * @param {ComposerOptions} opts
 */
function commandsHtml(opts) {
  const cancel = '<button class="cmd" type="button" data-act="composer-cancel">cancel</button>'
  if (opts.pendingId !== undefined) {
    return `<button class="cmd fill" type="button" data-act="pending-save">save</button>${cancel}`
  }
  const post = (lead = false) =>
    `<button class="cmd${lead ? ' fill' : ''}" type="button" data-act="composer-post" data-needs-post>${postToLabel()}</button>`
  // GitHub takes no single comment while the reader's review is pending, so in the viewer a reply
  // joins the review, as on GitHub's own page.
  const joins = opts.kind === 'reply' && opts.pendingActive === true && isViewer()
  if (opts.kind !== 'inline' && !joins) {
    return `${post(true)}${cancel}`
  }
  if (opts.pendingActive === true) {
    return `<button class="cmd fill" type="button" data-act="composer-queue">add review comment</button>${cancel}`
  }
  return (
    `<button class="cmd fill" type="button" data-act="composer-queue">start a review</button>` +
    post() +
    cancel
  )
}

/** Keep an open inline composer's commands in step when another action starts a review.
 * @param {ParentNode} root
 * @param {boolean} active
 */
export function refreshComposerCommands(root, active) {
  const boxes = `.composer-box[data-kind="inline"]${isViewer() ? ', .composer-box[data-kind="reply"]' : ''}`
  for (const box of root.querySelectorAll(boxes)) {
    if (
      box.hasAttribute('data-pending-id') ||
      box.hasAttribute('data-posting') ||
      (box.getAttribute('data-pending-active') === '1') === active
    )
      continue
    const actions = box.querySelector('.composer-actions')
    if (actions !== null)
      actions.innerHTML = commandsHtml({
        id: box.id,
        label: '',
        kind: box.getAttribute('data-kind') === 'reply' ? 'reply' : 'inline',
        pendingActive: active,
      })
    box.setAttribute('data-pending-active', active ? '1' : '0')
  }
}

/**
 * The box itself. The textarea carries the draft; the commands act on the nearest
 * `.composer-box` ancestor.
 * @param {ComposerOptions} opts
 */
export function composerHtml(opts) {
  return (
    `<div class="composer-box" id="${esc(opts.id)}"${dataAttributes(opts)}>` +
    `<label class="sr" for="${esc(opts.id)}-t">${esc(opts.label)}</label>` +
    previewControlsHtml() +
    `<textarea id="${esc(opts.id)}-t" rows="3" placeholder="${esc(opts.label)}">${esc(opts.body ?? '')}</textarea>` +
    `<div class="composer-actions">${commandsHtml(opts)}</div></div>`
  )
}

/**
 * The same box as a diff row, so it can sit under the line it comments on.
 * @param {ComposerOptions} opts
 */
export function composerRowHtml(opts) {
  return `<tr class="composer" data-decoration="composer">${wideCellHtml(composerHtml(opts))}</tr>`
}

/** The pending item shown while GitHub answers, replaced by the comment it returns. */
export function pendingCommentHtml() {
  return '<div class="cmt pending" data-pending="1"><span class="who muted">posting…</span></div>'
}

/**
 * The text a composer or the sign-off dialog holds, without the space after it. The space before it
 * stays: it can be the one `withoutCommands` added. Empty means there is nothing to post.
 * @param {Element} box
 */
export function composerBody(box) {
  const textarea = box.querySelector('textarea')
  return textarea instanceof HTMLTextAreaElement ? textarea.value.trimEnd() : ''
}

/**
 * What this composer would add to the pending review, or null when it is empty or cannot wait. An
 * inline comment can wait; a reply can in the viewer, whose review is GitHub's own; a PR-level
 * comment has no place in a forge review's comment list.
 * @param {Element} box
 * @returns {Omit<import('./contract-types.js').AddPendingInput, 'headSha'> | import('./contract-types.js').AddPendingReplyInput | null}
 */
export function composerPendingInput(box) {
  const input = composerInput(box)
  if (input?.kind === 'reply' && isViewer()) return { inReplyTo: input.inReplyToId, body: input.body }
  return input === null || input.kind !== 'inline' ? null : stripKind(input)
}

/** @param {Extract<PostCommentInput, { kind: 'inline' }>} input */
function stripKind(input) {
  const { kind: _kind, ...rest } = input
  return rest
}

/**
 * The request that posts what this composer holds.
 * @param {Element} box
 * @returns {PostCommentInput | null} null when the box is empty or misses its target
 */
export function composerInput(box) {
  const body = composerBody(box)
  if (body === '') {
    return null
  }
  const kind = box.getAttribute('data-kind')
  if (kind === 'issue') {
    return { kind: 'issue', body }
  }
  if (kind === 'reply') {
    const inReplyToId = Number(box.getAttribute('data-in-reply-to'))
    return Number.isInteger(inReplyToId) && inReplyToId > 0 ? { kind: 'reply', inReplyToId, body } : null
  }
  const path = box.getAttribute('data-path')
  const line = Number(box.getAttribute('data-line'))
  const side = box.getAttribute('data-side') === 'old' ? 'old' : 'new'
  if (path === null || !Number.isInteger(line) || line <= 0) {
    return null
  }
  /** @type {PostCommentInput} */
  const input = { kind: 'inline', path, line, side, body }
  const startLine = Number(box.getAttribute('data-start-line'))
  if (Number.isInteger(startLine) && startLine > 0 && startLine !== line) {
    input.startLine = startLine
  }
  const fingerprint = box.getAttribute('data-fingerprint')
  if (fingerprint !== null && fingerprint !== '') {
    input.pointFingerprint = fingerprint
  }
  const proposalFingerprint = box.getAttribute('data-proposal-fingerprint')
  if (proposalFingerprint !== null && proposalFingerprint !== '') {
    input.proposalFingerprint = proposalFingerprint
  }
  return input
}

/**
 * Puts the focus in the box that was just opened.
 * @param {ParentNode} root
 * @param {string} id
 */
export function focusComposer(root, id) {
  const textarea = root.querySelector(`#${cssEscape(id)}-t`)
  if (textarea instanceof HTMLTextAreaElement) {
    textarea.focus()
  }
  return textarea
}

/** What a composer stands in for is marked with this while the box is open. */
const CONCEALED = 'data-composer-concealed'

/** The parts of a concealed host that the box stands in for. */
const CONCEALED_PARTS = ':scope > .prose, :scope > .tbtns'

/**
 * Hides what a composer edits while the box is open, so the reader sees one of the two rather
 * than the draft and its editor at once. The mark is what lets any close put it back.
 * @param {Element} host the element the composer was appended to
 */
export function concealForComposer(host) {
  host.setAttribute(CONCEALED, '')
  for (const part of Array.from(host.querySelectorAll(CONCEALED_PARTS))) {
    part.setAttribute('hidden', '')
  }
}

/**
 * Puts back everything a composer was concealing. Closing is the only way a box goes away, so
 * doing this here covers cancel, Escape, and opening another box alike.
 * @param {ParentNode} root
 */
export function revealConcealed(root) {
  for (const host of Array.from(root.querySelectorAll(`[${CONCEALED}]`))) {
    host.removeAttribute(CONCEALED)
    for (const part of Array.from(host.querySelectorAll(CONCEALED_PARTS))) {
      part.removeAttribute('hidden')
    }
  }
}

/**
 * Takes the open composer out of the diffs before they are drawn again, and returns what puts it
 * back, text and focus kept, under the same line, in the same thread, over the same draft, or
 * under the commands of the point it resolves. It goes when its place is gone from the new diff.
 * @param {ParentNode} root
 * @returns {() => void}
 */
export function liftComposer(root) {
  const box = root.querySelector('table.diff .composer-box')
  const key = box?.closest('table.diff')?.getAttribute('data-key')
  if (!(box instanceof HTMLElement) || key === null || key === undefined) {
    return () => {}
  }
  const row = box.closest('tr.composer')
  const thread = box.closest('tr.thread')?.getAttribute('data-thread')
  const draft = box.closest('.pending-cmt')?.getAttribute('data-pending-id')
  // The box an author resolves a point from names the point on its save command.
  const settling = box.querySelector('[data-act="settle-save"]')?.getAttribute('data-fingerprint')
  const focused = box.contains(document.activeElement)
  ;(row ?? box).remove()
  return () => {
    if (row instanceof HTMLTableRowElement) {
      const side = box.getAttribute('data-side') === 'old' ? 'old' : 'new'
      const anchor = findRow(root, key, side, Number(box.getAttribute('data-line')))
      const cell = row.cells[0]
      if (anchor === null || cell === undefined) return
      cell.colSpan = diffColumns()
      anchor.after(row)
    } else if (settling !== null && settling !== undefined) {
      const resolve = `tr.ifind [data-act="point-settle"][data-fingerprint="${cssEscape(settling)}"]`
      const commands = root
        .querySelector(`table.diff[data-key="${cssEscape(key)}"] ${resolve}`)
        ?.closest('.tbtns')
      if (commands === null || commands === undefined) return
      commands.after(box)
    } else {
      const host =
        draft !== null && draft !== undefined
          ? root.querySelector(`.pending-cmt[data-pending-id="${cssEscape(draft)}"]`)
          : root.querySelector(`tr.thread[data-thread="${cssEscape(thread ?? '')}"] .thread-full`)
      if (host === null) return
      host.append(box)
      if (draft !== null && draft !== undefined) concealForComposer(host)
    }
    if (focused) box.querySelector('textarea')?.focus()
  }
}

/**
 * Removes every open composer under `root`, so only one is open at a time, and reveals whatever
 * they were standing in for.
 * @param {ParentNode} root
 */
export function closeComposers(root) {
  let closed = 0
  for (const box of Array.from(root.querySelectorAll('.composer-box'))) {
    const row = box.closest('tr.composer')
    ;(row ?? box).remove()
    closed++
  }
  revealConcealed(root)
  return closed
}

/**
 * Disables everything that posts when the probe said no, and enables it otherwise. A token
 * whose rights cannot be read ('unknown') stays enabled: the host answers for itself.
 *
 * A command can be disabled for a reason of its own (the approve command before every layer is
 * read, a command whose request is still running). Those keep their state: this only adds and
 * removes the reason it owns, which the element carries in `data-post-blocked`.
 * @param {ParentNode} root
 * @param {import('./contract-types.js').Capabilities} capabilities
 */
export function applyCapabilityGating(root, capabilities) {
  const blocked = capabilities.canComment === false
  const reason = capabilities.reason ?? noPostingTitle()
  for (const el of Array.from(root.querySelectorAll('[data-needs-post]'))) {
    if (!(el instanceof HTMLButtonElement) || el.getAttribute('aria-busy') === 'true') {
      continue
    }
    const own = el.getAttribute('data-disabled-reason')
    if (blocked) {
      el.toggleAttribute('data-post-blocked', true)
      el.disabled = true
      el.title = reason
    } else {
      el.removeAttribute('data-post-blocked')
      el.disabled = own !== null
      if (own === null) {
        const tooltip = el.getAttribute('data-tooltip')
        if (tooltip) {
          el.title = tooltip
        } else {
          el.removeAttribute('title')
        }
      } else {
        el.title = own
      }
    }
  }
  const note = root.querySelector('.capability-note')
  if (note !== null) {
    // A disabled command cannot take focus, so the reason is also said in plain sight.
    note.textContent = blocked ? `Posting to ${hostLabel()} is off: ${reason}` : ''
  }
  return blocked
}

/**
 * Disables one command for a reason of its own, or lifts that reason. The capability state is
 * untouched, so a command that both rules disable stays disabled until both allow it.
 * @param {Element | null} el
 * @param {string | null} reason null enables the command again
 */
export function setDisabledReason(el, reason) {
  if (!(el instanceof HTMLButtonElement)) {
    return
  }
  if (reason === null) {
    el.removeAttribute('data-disabled-reason')
    if (!el.hasAttribute('data-post-blocked')) {
      el.disabled = false
      const tooltip = el.getAttribute('data-tooltip')
      if (tooltip) {
        el.title = tooltip
      } else {
        el.removeAttribute('title')
      }
    }
    return
  }
  el.setAttribute('data-disabled-reason', reason)
  el.disabled = true
  if (!el.hasAttribute('data-post-blocked')) {
    el.title = reason
  }
}

/** One command that swaps the box between writing and previewing; its label is the mode it goes to. */
export function previewControlsHtml() {
  return '<div class="preview-controls"><button class="cmd" type="button" data-act="markdown-toggle">preview</button></div><div class="markdown-preview prose" hidden></div>'
}

/**
 * Puts one editor into write or preview mode.
 * @param {Element} host the `.composer-box` or `.signoff-dialog` that holds the editor
 * @param {boolean} preview
 */
export function setMarkdownPreview(host, preview) {
  const textarea = host.querySelector('textarea')
  const output = host.querySelector('.markdown-preview')
  if (!(textarea instanceof HTMLTextAreaElement) || !(output instanceof HTMLElement)) return
  if (preview)
    output.innerHTML = textarea.value.trim()
      ? renderMarkdown(textarea.value, { github: true })
      : '<p class="muted">Nothing to preview.</p>'
  textarea.hidden = preview
  output.hidden = !preview
  const toggle = host.querySelector('[data-act="markdown-toggle"]')
  if (toggle !== null) toggle.textContent = preview ? 'write' : 'preview'
  if (!preview) textarea.focus()
}

/** @param {HTMLElement} button */
export function toggleMarkdownPreview(button) {
  const host = button.closest('.composer-box, .signoff-dialog')
  if (host === null) return
  const output = host.querySelector('.markdown-preview')
  setMarkdownPreview(host, output instanceof HTMLElement && output.hidden)
}
