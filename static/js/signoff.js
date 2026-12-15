// @ts-check
// Signing off: approve or request changes. The dialog shows the body the server built, lets the
// reader edit it, and names the commit the review lands on.
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
/** @typedef {import('./contract-types.js').ReviewBodyResponse} ReviewBodyResponse */
import { previewControlsHtml, setDisabledReason, setMarkdownPreview } from './composer.js'
import { esc, externalLink } from './dom.js'
import { titleText } from './markdown.js'
import { hostLabel } from './host.js'
import { pendingLabel } from './pending.js'
import { layerProgress } from './progress.js'

export const SIGNOFF_DIALOG_ID = 'signoff-dialog'

/** Why the post command waits: the body the server writes is not there yet. */
export const LOADING_REASON = 'the review body is still loading'

/** Why it waits after the body failed to load: there is nothing to post. */
export const FAILED_REASON = 'the review body could not be loaded'

/** The bundle's `authorSignOffReason`. Set it before the header renders. */
let authorReason = /** @type {string | null} */ (null)

/** @param {string | null} reason */
export function setAuthorSignOffReason(reason) {
  authorReason = reason
}

/**
 * Why approve or request changes is disabled, or null when it is not. It follows the server's
 * order: the author cannot approve or request changes; and approve waits until every layer that is
 * not Other is reviewed. Reviewing every layer does not clear the author's reason.
 * @param {'APPROVE' | 'REQUEST_CHANGES'} event
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @returns {string | null}
 */
export function signoffDisabledReason(event, artifact, state) {
  return authorReason ?? (event === 'APPROVE' ? unreviewedReason(artifact, state) : null)
}

/**
 * Why approve waits for the layers, or null when every layer is reviewed. Other changes never counts.
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @returns {string | null}
 */
function unreviewedReason(artifact, state) {
  const [first, ...rest] = artifact.layers.filter(
    l => l.kind !== 'other' && layerProgress(l, state) !== 'done'
  )
  if (first === undefined) {
    return null
  }
  return rest.length === 0
    ? `1 layer is not reviewed yet: ${titleText(first.title)}`
    : `${rest.length + 1} layers are not reviewed yet`
}

/**
 * @param {import('./contract-types.js').ReviewEvent} event
 */
export function signoffTitle(event) {
  switch (event) {
    case 'APPROVE':
      return `Approve on ${hostLabel()}`
    case 'REQUEST_CHANGES':
      return `Request changes on ${hostLabel()}`
    case 'COMMENT':
      return `Comment on ${hostLabel()}`
  }
}

/**
 * What the dialog says this event does, under its heading.
 * @param {import('./contract-types.js').ReviewEvent} event
 */
export function signoffHint(event) {
  const where = `on ${hostLabel()} as you`
  switch (event) {
    case 'APPROVE':
      return `This posts an approving review ${where}. Edit the body first if you want to.`
    case 'REQUEST_CHANGES':
      return `This posts a review requesting changes ${where}. Edit the body first if you want to.`
    case 'COMMENT':
      return `This posts a review with no verdict ${where}: nothing is approved or rejected. Edit the body first if you want to.`
  }
}

/**
 * @param {{ event: import('./contract-types.js').ReviewEvent }} opts
 * @returns {string}
 */
export function signoffDialogHtml(opts) {
  return (
    `<dialog id="${SIGNOFF_DIALOG_ID}" class="signoff-dialog" aria-labelledby="signoff-h">` +
    `<h2 id="signoff-h">${esc(signoffTitle(opts.event))}</h2>` +
    `<p class="hint">${esc(signoffHint(opts.event))}</p>` +
    '<p class="signoff-target muted mono"></p>' +
    '<p class="signoff-folds muted"></p>' +
    '<p class="signoff-pending"></p>' +
    '<label class="sr" for="signoff-body">Review body</label>' +
    previewControlsHtml() +
    '<textarea id="signoff-body" rows="12" aria-busy="true"></textarea>' +
    '<p class="signoff-result" role="status"></p>' +
    '<div class="dialog-actions">' +
    '<button class="cmd fill" type="button" data-act="signoff-post" data-needs-post disabled ' +
    `data-disabled-reason="${esc(LOADING_REASON)}" title="${esc(LOADING_REASON)}">post review</button>` +
    '<button class="cmd" type="button" data-act="signoff-close">cancel</button></div></dialog>'
  )
}

/**
 * Creates the dialog on first use, points it at this event, and opens it. The body arrives
 * afterwards through `fillSignoffDialog`.
 * @param {HTMLElement} root
 * @param {{ event: import('./contract-types.js').ReviewEvent }} opts
 * @returns {HTMLDialogElement}
 */
export function openSignoffDialog(root, opts) {
  let dialog = root.querySelector(`#${SIGNOFF_DIALOG_ID}`)
  if (!(dialog instanceof HTMLDialogElement)) {
    const t = document.createElement('template')
    t.innerHTML = signoffDialogHtml(opts)
    root.appendChild(t.content)
    dialog = root.querySelector(`#${SIGNOFF_DIALOG_ID}`)
  }
  if (!(dialog instanceof HTMLDialogElement)) {
    throw new Error('sign-off dialog did not render')
  }
  setMarkdownPreview(dialog, false)
  dialog.setAttribute('data-event', opts.event)
  const heading = dialog.querySelector('#signoff-h')
  if (heading !== null) {
    heading.textContent = signoffTitle(opts.event)
  }
  const hint = dialog.querySelector('.hint')
  if (hint !== null) {
    hint.textContent = signoffHint(opts.event)
  }
  const pending = dialog.querySelector('.signoff-pending')
  if (pending !== null) {
    pending.textContent = ''
  }
  const result = dialog.querySelector('.signoff-result')
  if (result !== null) {
    result.textContent = ''
  }
  const area = dialog.querySelector('textarea')
  if (area instanceof HTMLTextAreaElement) {
    area.defaultValue = ''
    area.value = ''
    area.placeholder = 'loading the review body…'
    area.setAttribute('aria-busy', 'true')
  }
  setDisabledReason(dialog.querySelector('[data-act="signoff-post"]'), LOADING_REASON)
  if (typeof dialog.showModal === 'function' && !dialog.open) {
    dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }
  return dialog
}

/**
 * Records how much code the reader had hidden while reviewing, so the sign-off says what was
 * read at a glance and what was read line by line.
 * @param {HTMLDialogElement} dialog
 * @param {string} note
 */
export function setSignoffFolds(dialog, note) {
  const box = dialog.querySelector('.signoff-folds')
  if (box !== null) {
    box.textContent = note
  }
  return dialog
}

/**
 * Puts the generated body and the target commit in the dialog.
 * @param {HTMLDialogElement} dialog
 * @param {ReviewBodyResponse} preview
 */
export function fillSignoffDialog(dialog, preview) {
  const area = dialog.querySelector('textarea')
  if (area instanceof HTMLTextAreaElement) {
    area.defaultValue = preview.body
    area.value = preview.body
    // An empty body means the project keeps the canvas out of what is posted: the reviewer writes it.
    area.placeholder = preview.body === '' ? 'write your review' : ''
    area.removeAttribute('aria-busy')
    area.focus()
  }
  setDisabledReason(dialog.querySelector('[data-act="signoff-post"]'), null)
  const target = dialog.querySelector('.signoff-target')
  if (target !== null) {
    target.textContent = `on commit ${preview.headSha.slice(0, 7)}`
  }
  fillSignoffPending(dialog, preview)
  return dialog
}

/**
 * Says which comments go out with the review, before anything is posted.
 * @param {HTMLDialogElement} dialog
 * @param {Pick<ReviewBodyResponse, 'pending' | 'hostReview'>} preview
 */
export function fillSignoffPending(dialog, preview) {
  const onHost = preview.hostReview?.comments ?? 0
  const total = preview.pending + onHost
  const pending = dialog.querySelector('.signoff-pending')
  if (pending !== null) {
    pending.textContent =
      preview.pending > 0 ? `${pendingLabel(preview.pending)} will be posted with this review. ` : ''
    if (preview.hostReview !== undefined) {
      pending.append(
        `Your review on ${hostLabel()} already has ${onHost === 1 ? '1 comment, which goes' : `${onHost} comments, which go`} out too. `,
        externalLink(preview.hostReview.url, `see it on ${hostLabel()}`)
      )
    }
    pending.classList.toggle('has-pending', total > 0)
  }
  const post = dialog.querySelector('[data-act="signoff-post"]')
  if (post !== null) {
    post.textContent = total > 0 ? `post review · ${pendingLabel(total)}` : 'post review'
  }
}

/**
 * Shows what was posted and the link to the review the forge created.
 * @param {HTMLDialogElement} dialog
 * @param {import('./contract-types.js').ReviewSummary} review
 * @param {string} receipt what was posted, such as `review posted with 2 comments`
 */
export function showSignoffResult(dialog, review, receipt) {
  const result = dialog.querySelector('.signoff-result')
  if (result !== null) {
    result.textContent = `${receipt} · `
    result.append(externalLink(review.url, `see it on ${hostLabel()}`))
  }
  return result
}

/**
 * Says inside the dialog why the body could not be read, and keeps the post command off.
 * @param {HTMLDialogElement} dialog
 * @param {string} message
 */
export function showSignoffError(dialog, message) {
  const result = dialog.querySelector('.signoff-result')
  if (result !== null) {
    result.textContent = message
  }
  // The load this reports is over, so the box stops saying it is busy. Posting stays out of
  // reach, but for the reason that is true now rather than the one that was true before.
  const area = dialog.querySelector('textarea')
  if (area instanceof HTMLTextAreaElement && area.getAttribute('aria-busy') === 'true') {
    area.removeAttribute('aria-busy')
    area.placeholder = ''
    setDisabledReason(dialog.querySelector('[data-act="signoff-post"]'), FAILED_REASON)
  }
  return result
}

/** @param {HTMLDialogElement} dialog */
export function signoffBody(dialog) {
  const area = dialog.querySelector('textarea')
  return area instanceof HTMLTextAreaElement ? area.value.trim() : ''
}
