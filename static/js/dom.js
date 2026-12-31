// @ts-check
// Small DOM helpers. Everything that builds HTML from data goes through esc().
import { diffColumns } from './diff-layouts.js'

/**
 * @param {unknown} value
 * @returns {string}
 */
export function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * A select's options, with `selected` marked. `labels` names each value; without it, a value is its
 * own label.
 * @template {string} T
 * @param {readonly T[]} values
 * @param {T} selected
 * @param {Readonly<Record<T, string>>} [labels]
 * @returns {string}
 */
export function optionsHtml(values, selected, labels) {
  return values
    .map(
      v => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(labels?.[v] ?? v)}</option>`
    )
    .join('')
}

/**
 * The one cell of a diff row that spans the table: a point card, a note, a thread, a composer.
 * CSS keeps `.x-in` at the scroller's visible width and in view while the code scrolls sideways,
 * so a long text wraps there instead of widening the code, and a long code line does not widen it.
 * @param {string} inner HTML
 */
export function wideCellHtml(inner) {
  return `<td class="code x" colspan="${diffColumns()}"><div class="x-in">${inner}</div></td>`
}

/** The chevron every collapse toggle draws. It points right; CSS turns it down while open. */
export const CHEVRON_ICON =
  '<svg class="chev-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">' +
  '<path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/**
 * The chevron before a card title is its collapse toggle. It points right while the card is
 * closed and turns down while it is open (CSS reads aria-expanded). The delegated click handler
 * in interactions.js reads `data-act` and toggles the card this button belongs to.
 * @param {string} label
 * @param {boolean} [expanded]
 * @param {{ act?: string }} [opts]
 */
export function chevronHtml(label, expanded = true, opts = {}) {
  const act = opts.act === undefined ? '' : ` data-act="${esc(opts.act)}"`
  return `<button class="chev" type="button"${act} aria-expanded="${expanded ? 'true' : 'false'}" aria-label="${esc(label)}">${CHEVRON_ICON}</button>`
}

/**
 * The <summary> of a collapsible <details> block: a chevron, then the title. The block relies on the
 * native <details> toggle. The decorative chevron lets clicks activate the summary.
 * @param {string} titleHtml already escaped
 * @param {string} label the summary's accessible name
 * @param {string} [cls] classes for the summary, when it takes another header's look
 */
export function detailsSummaryHtml(titleHtml, label, cls) {
  const classes = cls === undefined ? '' : ` class="${esc(cls)}"`
  return `<summary${classes} aria-label="${esc(label)}"><span class="chev" aria-hidden="true">${CHEVRON_ICON}</span>${titleHtml}</summary>`
}

/**
 * Parses an HTML string into a fragment. Only for strings built with esc().
 * @param {string} html
 * @returns {DocumentFragment}
 */
export function fragment(html) {
  const t = document.createElement('template')
  t.innerHTML = html
  return t.content
}

/**
 * @template {Element} T
 * @param {string} selector
 * @param {ParentNode} [root]
 * @returns {T | null}
 */
export function qs(selector, root = document) {
  return /** @type {T | null} */ (root.querySelector(selector))
}

/**
 * Highlights an element for two seconds by toggling `.is-target`.
 * @param {Element} el
 * @param {number} [ms]
 */
export function flash(el, ms = 2000) {
  el.classList.add('is-target')
  setTimeout(() => el.classList.remove('is-target'), ms)
}

/**
 * Moves the focus to where a followed link landed, as the browser does for a plain fragment, so
 * the keyboard and a screen reader carry on from there. An element that takes no focus of its own
 * takes it from code only.
 * @param {HTMLElement} el
 */
export function focusLanding(el) {
  if (!el.hasAttribute('tabindex')) {
    el.tabIndex = -1
  }
  el.focus({ preventScroll: true })
  landOn(el)
}

/**
 * Says the reader is on `el` now: `landed` goes up from it, and the review screen's keys act on it.
 * The keyboard focus stays where it is.
 * @param {HTMLElement} el
 */
export function landOn(el) {
  el.dispatchEvent(new CustomEvent('landed', { bubbles: true }))
}

/**
 * A plain left click the page is free to take over. A modified click is the reader asking the
 * browser for a new tab or window.
 * @param {MouseEvent} event
 */
export function plainClick(event) {
  return (
    !event.defaultPrevented &&
    (event.button === undefined || event.button === 0) &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  )
}

/**
 * scrollIntoView without throwing in environments that lack it. `reveal-code` goes up first, so
 * whatever hides the target, a code fold around it or a layer the page is not showing, opens it
 * before the scroll. `start` suits a card, which can be taller than the screen: centering one
 * would hide its heading above the fold.
 * @param {Element} el
 * @param {ScrollLogicalPosition} [block]
 * @param {{ openTarget?: boolean }} [opts] `openTarget: false` opens what is around the element,
 *   but not the element itself
 */
export function scrollIntoViewSafe(el, block = 'center', opts = {}) {
  el.dispatchEvent(
    new CustomEvent('reveal-code', { bubbles: true, detail: { openTarget: opts.openTarget !== false } })
  )
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block })
  }
}

/**
 * "3 min ago" style text for a timestamp.
 * @param {string} iso
 * @param {Date} [now]
 * @returns {string}
 */
export function timeAgo(iso, now = new Date()) {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) {
    return ''
  }
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000))
  if (s < 60) {
    return 'just now'
  }
  const m = Math.round(s / 60)
  if (m < 60) {
    return `${m} min ago`
  }
  const hrs = Math.round(m / 60)
  if (hrs < 48) {
    return `${hrs} h ago`
  }
  return `${Math.round(hrs / 24)} d ago`
}

/**
 * The full date and time of a timestamp, in the reader's locale and time zone, for the tooltip of
 * a relative time.
 * @param {string} iso
 * @returns {string}
 */
export function fullDate(iso) {
  const t = Date.parse(iso)
  return Number.isNaN(t)
    ? ''
    : new Date(t).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' })
}

/**
 * Two-letter initials for the avatar square.
 * @param {string} login
 */
export function initials(login) {
  const parts = login
    .replace(/\[bot\]$/, '')
    .split(/[-_.\s]+/)
    .filter(Boolean)
  const a = parts[0]?.[0] ?? '?'
  const b = parts[1]?.[0] ?? parts[0]?.[1] ?? ''
  return (a + b).toUpperCase()
}

/**
 * Writes text to the clipboard. Throws when the page has no clipboard access (plain http on a
 * non-localhost origin, or an old browser), so the command shows the failure inline.
 * @param {string} text
 * @param {Clipboard | null} [clipboard] defaults to the page's; null means none
 */
export async function copyToClipboard(text, clipboard) {
  const target = clipboard === undefined ? globalThis.navigator?.clipboard : clipboard
  if (!target || typeof target.writeText !== 'function') {
    throw new Error('clipboard is not available; select the text and copy it by hand')
  }
  await target.writeText(text)
}

/** @param {{ author: string, avatarUrl?: string | undefined }} comment */
export function avatarHtml(comment) {
  const url = comment.avatarUrl
  if (url && /^https:\/\/avatars\.githubusercontent\.com\//i.test(url)) {
    return `<img class="av" src="${esc(url)}" alt="${esc(comment.author)} avatar" width="24" height="24" loading="lazy" referrerpolicy="no-referrer">`
  }
  return `<span class="av" aria-hidden="true">${esc(initials(comment.author))}</span>`
}

/**
 * An anchor built as a node, with an href only when the target is an http(s) address. A link
 * that comes from an API is still untrusted input.
 * @param {string} url
 * @param {string} text
 */
export function externalLink(url, text) {
  const a = document.createElement('a')
  a.textContent = text
  if (/^https?:\/\//i.test(url)) {
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
  }
  return a
}
