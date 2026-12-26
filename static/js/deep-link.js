// @ts-check
// Canvas links as navigation. The markdown, the diagrams and the chat all write links in the
// canvas scheme (#layer:, #file:, #hunk:, #line:), and the same string works as a URL fragment,
// so `…/review/278#line:path/to/file.ts:40` opens the page on that line and a click on a link
// leaves a URL the reader can share. The jump itself is `jumpTo` in anchors.js; this module
// decides when it runs.
import { cssEscape, drawCardsOf, jumpTo, jumpToCard, keyFromPath, nearestRow } from './anchors.js'
import { flash, focusLanding, scrollIntoViewSafe } from './dom.js'
import { layerAnchorId } from './keys.js'
import { parseLink } from './links.js'
import { markRailCurrent } from './scroll-spy.js'

/**
 * The fragment with its percent escapes resolved, for a browser that hands back an encoded hash.
 * A path holds `/`, `:` and `-`, which the parser reads raw, and a malformed escape is left as
 * written rather than throwing.
 * @param {string} hash
 * @returns {string}
 */
export function decodeHash(hash) {
  try {
    return decodeURIComponent(hash)
  } catch {
    return hash
  }
}

/**
 * Follows one canvas link: scrolls to its target, highlights it and moves the focus to it. A line
 * whose row is folded as noise or missing lands on the nearest row instead, marked `is-approx` the
 * way the point and thread rows are. Returns false when the link does not parse or has no target on the page.
 *
 * The string is tried as written first, so a path that holds a literal `%` keeps it, and then
 * with its escapes resolved, which is how the same link comes back out of the URL bar.
 * @param {string} href
 * @param {ParentNode} [root]
 * @returns {boolean}
 */
export function followLink(href, root = document) {
  if (jumpToTarget(href, root)) {
    return true
  }
  const decoded = decodeHash(href)
  return decoded !== href && jumpToTarget(decoded, root)
}

/**
 * Records an activated canvas link before scrolling, so Back restores the position being left.
 * Initial loads and history replay use followLink without adding an entry.
 * @param {string} href
 * @param {ParentNode} [root]
 * @param {Window} [view]
 */
export function navigateLink(href, root = document, view = window) {
  try {
    if (view.location.hash !== href) {
      view.history.pushState(null, '', href)
    }
  } catch {
    // A view without session history can still follow the link.
  }
  return followLink(href, root)
}

/**
 * @param {string} target
 * @param {ParentNode} root
 * @returns {boolean}
 */
function jumpToTarget(target, root) {
  const link = parseLink(target)
  if (link === null) {
    return false
  }
  if (link.kind === 'line') {
    return jumpToLine(root, link)
  }
  if (!jumpTo(target, root)) {
    return false
  }
  if (link.kind === 'layer') {
    markRailCurrent(root, layerAnchorId(link.layerKey))
  }
  return true
}

/**
 * The row of a line link, or the closest one when that line is folded away as noise or is not
 * among the rows on screen.
 * @param {ParentNode} root
 * @param {{ path: string, start: number, side: 'new' | 'old' }} link
 * @returns {boolean}
 */
function jumpToLine(root, link) {
  const key = keyFromPath(link.path, root)
  if (key === null) {
    return false
  }
  drawCardsOf(root, link.path)
  const near = nearestRow(root, key, link.side, link.start)
  if (near === null) {
    return false
  }
  if (near.approx) {
    near.row.classList.add('is-approx')
  }
  scrollIntoViewSafe(near.row)
  flash(near.row)
  focusLanding(near.row)
  return true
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
 * The canvas link a plain click landed on, as the string to follow, or null for any other click.
 * @param {MouseEvent} event
 * @returns {string | null}
 */
export function clickedCanvasLink(event) {
  const el = event.target instanceof Element ? event.target.closest('a[data-link], a[href^="#"]') : null
  if (el === null || !plainClick(event)) {
    return null
  }
  const href = el.getAttribute('data-link') ?? el.getAttribute('href') ?? ''
  return parseLink(href) === null ? null : href
}

/**
 * Wires canvas links for one screen: clicks on the anchors the renderers wrote, the fragment the
 * page was opened with, and every later `hashchange`. `stop` removes all of it, so a re-render
 * never leaves two sets of listeners behind.
 * @param {HTMLElement | Document} root
 * @param {{ view?: Window, jumpOnInit?: boolean }} [opts]
 * @returns {{ stop: () => void, follow: (href: string) => boolean, followHash: () => boolean }}
 */
export function initDeepLinks(root, opts = {}) {
  const view = opts.view ?? window
  const listeners = new AbortController()

  const followHash = () => followLink(view.location.hash, root)

  root.addEventListener(
    'click',
    event => {
      const href = clickedCanvasLink(/** @type {MouseEvent} */ (event))
      if (href === null) {
        // A mark in the Files index names one layer's card of a file, which no canvas link
        // names: it lands there as a `#file:` link does, and the browser keeps its fragment.
        const mark = event.target instanceof Element ? event.target.closest('nav.rail a.mk') : null
        const card = mark?.getAttribute('href')?.slice(1)
        const el = card === undefined ? null : root.querySelector(`#${cssEscape(card)}`)
        if (el instanceof HTMLElement && plainClick(/** @type {MouseEvent} */ (event))) {
          jumpToCard(el)
        }
        return
      }
      event.preventDefault()
      navigateLink(href, root, view)
    },
    { signal: listeners.signal }
  )

  view.addEventListener('hashchange', () => void followHash(), { signal: listeners.signal })
  if (opts.jumpOnInit !== false) {
    followHash()
  }

  return {
    stop: () => listeners.abort(),
    follow: href => followLink(href, root),
    followHash,
  }
}
