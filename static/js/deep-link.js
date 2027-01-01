// @ts-check
// Canvas links as navigation. The markdown, the diagrams and the chat all write links in the
// canvas scheme (#layer:, #file:, #hunk:, #line:), and the same string works as a URL fragment,
// so `…/review/278#line:path/to/file.ts:40` opens the page on that line and a click on a link
// leaves a URL the reader can share.
import { cssEscape, drawCard, drawCardOf, drawCardsOf, keyFromPath, nearestRow } from './anchors.js'
import { plainClick } from './dom.js'
import { layerAnchorId } from './keys.js'
import { decodeHash, linkTargetId, parseLink } from './links.js'
import { inHiddenSection, jumpTo, writeEntry } from './place.js'
import { markRailCurrent } from './scroll-spy.js'

/**
 * Follows one canvas link: scrolls to its target, highlights it and moves the focus to it. A line
 * whose row is folded as noise or missing lands on the nearest row instead, marked `is-approx` the
 * way the point and thread rows are. Returns false when the link does not parse or has no target on the page.
 *
 * The string is tried as written first, so a path that holds a literal `%` keeps it, and then
 * with its escapes resolved, which is how the same link comes back out of the URL bar.
 * @param {string} href
 * @param {ParentNode} [root]
 * @param {(el: HTMLElement, block?: ScrollLogicalPosition) => void} [jump] what it does with the target
 * @returns {boolean}
 */
export function followLink(href, root = document, jump = jumpTo) {
  if (jumpToTarget(href, root, jump)) {
    return true
  }
  const decoded = decodeHash(href)
  return decoded !== href && jumpToTarget(decoded, root, jump)
}

/**
 * Opens what hides a link's target, in place of a jump to it: a refresh draws the canvas closed again, which
 * would move what the reader was on. A section the page is not showing is one they went on from, and a stop
 * opens what it shows itself.
 * @param {HTMLElement} el
 */
function openTarget(el) {
  if (!inHiddenSection(el) && el.closest('[data-lens]') === null) {
    el.dispatchEvent(new Event('reveal-code', { bubbles: true }))
  }
}

/**
 * Follows an activated canvas link and writes its history entry. Initial loads and history replay use
 * followLink without adding an entry.
 * @param {string} href
 * @param {ParentNode} [root]
 */
export function navigateLink(href, root = document) {
  try {
    writeEntry(href)
  } catch {
    // A page without session history can still follow the link.
  }
  return followLink(href, root)
}

/**
 * @param {string} target
 * @param {ParentNode} root
 * @param {(el: HTMLElement, block?: ScrollLogicalPosition) => void} jump
 * @returns {boolean}
 */
function jumpToTarget(target, root, jump) {
  const link = parseLink(target)
  if (link === null) {
    return false
  }
  if (link.kind === 'line') {
    return jumpToLine(root, link, jump)
  }
  const key = link.kind === 'layer' ? '' : keyFromPath(link.path, root)
  if (key === null) {
    return false
  }
  if (link.kind === 'hunk') {
    drawCardsOf(root, link.path)
  } else if (link.kind === 'file') {
    drawCardOf(root, link.path)
  }
  const el = root.querySelector(`#${cssEscape(linkTargetId(link, () => key))}`)
  if (!(el instanceof HTMLElement)) {
    return false
  }
  jump(el, link.kind === 'hunk' ? 'center' : 'start')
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
 * @param {(el: HTMLElement) => void} jump
 * @returns {boolean}
 */
function jumpToLine(root, link, jump) {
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
  jump(near.row)
  return true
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
 * Wires canvas links for one screen: clicks on the anchors the renderers wrote and on the nodes of
 * a diagram, the fragment the page was opened with, and every later `hashchange`. `stop` removes all
 * of it, so a re-render never leaves two sets of listeners behind.
 * @param {HTMLElement | Document} root
 * @param {{ jumpOnInit?: boolean }} [opts] `jumpOnInit: false` opens the target of the page's fragment, and
 *   leaves the scroll and the focus as they are
 * @returns {{ stop: () => void, follow: (href: string) => boolean, followHash: () => boolean }}
 */
export function initDeepLinks(root, opts = {}) {
  const listeners = new AbortController()

  const followHash = () => followLink(window.location.hash, root)

  /**
   * Follows the link of the diagram node under an event. A node is no anchor, so Enter comes here too.
   * @param {Event} event
   */
  const followNode = event => {
    const node = event.target instanceof Element ? event.target.closest('.diagram-body [data-link]') : null
    const href = node?.getAttribute('data-link') ?? null
    if (href !== null) {
      event.preventDefault()
      navigateLink(href, root)
    }
  }
  root.addEventListener('click', followNode, { signal: listeners.signal })
  root.addEventListener(
    'keydown',
    event => {
      if (event instanceof KeyboardEvent && event.key === 'Enter') {
        followNode(event)
      }
    },
    { signal: listeners.signal }
  )

  root.addEventListener(
    'click',
    event => {
      const href = clickedCanvasLink(/** @type {MouseEvent} */ (event))
      if (href === null) {
        // A mark in the Files index names one layer's card of a file, which no canvas link
        // names: it lands there as a `#file:` link does, under its own fragment.
        const mark = event.target instanceof Element ? event.target.closest('nav.rail a.mk') : null
        const card = mark?.getAttribute('href')?.slice(1)
        const el = card === undefined ? null : root.querySelector(`#${cssEscape(card)}`)
        if (el instanceof HTMLElement && plainClick(/** @type {MouseEvent} */ (event))) {
          event.preventDefault()
          writeEntry(`#${card}`)
          drawCard(el)
          jumpTo(el, 'start')
        }
        return
      }
      event.preventDefault()
      navigateLink(href, root)
    },
    { signal: listeners.signal }
  )

  window.addEventListener('hashchange', () => void followHash(), { signal: listeners.signal })
  followLink(window.location.hash, root, opts.jumpOnInit === false ? openTarget : jumpTo)

  return {
    stop: () => listeners.abort(),
    follow: href => followLink(href, root),
    followHash,
  }
}
