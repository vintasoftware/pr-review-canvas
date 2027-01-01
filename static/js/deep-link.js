// @ts-check
// Canvas links as navigation. The markdown, the diagrams and the chat all write links in the
// canvas scheme (#layer:, #file:, #hunk:, #line:), and the same string works as a URL fragment,
// so `…/review/278#line:path/to/file.ts:40` opens the page on that line and a click on a link
// leaves a URL the reader can share.
import { cssEscape, drawCardOf, drawCardsOf, keyFromPath, nearestRow } from './anchors.js'
import { plainClick } from './dom.js'
import { decodeHash, linkTargetId, parseLink } from './links.js'

/**
 * What a canvas link names, drawn, and where it goes on screen: a card or a layer at the top, a line or a
 * chunk in the middle. Null when the string is no canvas link or names nothing on the page.
 *
 * The string is tried as written first, so a path that holds a literal `%` keeps it, and then
 * with its escapes resolved, which is how the same link comes back out of the URL bar.
 * @param {string} href
 * @param {ParentNode} [root]
 * @returns {{ el: HTMLElement, block: ScrollLogicalPosition } | null}
 */
export function linkTarget(href, root = document) {
  const decoded = decodeHash(href)
  return targetAsWritten(href, root) ?? (decoded === href ? null : targetAsWritten(decoded, root))
}

/**
 * @param {string} target
 * @param {ParentNode} root
 * @returns {{ el: HTMLElement, block: ScrollLogicalPosition } | null}
 */
function targetAsWritten(target, root) {
  const link = parseLink(target)
  if (link === null) {
    return null
  }
  if (link.kind === 'line') {
    return lineTarget(root, link)
  }
  const key = link.kind === 'layer' ? '' : keyFromPath(link.path, root)
  if (key === null) {
    return null
  }
  if (link.kind === 'hunk') {
    drawCardsOf(root, link.path)
  } else if (link.kind === 'file') {
    drawCardOf(root, link.path)
  }
  const el = root.querySelector(`#${cssEscape(linkTargetId(link, () => key))}`)
  return el instanceof HTMLElement ? { el, block: link.kind === 'hunk' ? 'center' : 'start' } : null
}

/**
 * The row of a line link, or the closest one when that line is folded away as noise or is not
 * among the rows on screen.
 * @param {ParentNode} root
 * @param {{ path: string, start: number, side: 'new' | 'old' }} link
 * @returns {{ el: HTMLElement, block: ScrollLogicalPosition } | null}
 */
function lineTarget(root, link) {
  const key = keyFromPath(link.path, root)
  if (key === null) {
    return null
  }
  drawCardsOf(root, link.path)
  const near = nearestRow(root, key, link.side, link.start)
  if (near === null) {
    return null
  }
  if (near.approx) {
    near.row.classList.add('is-approx')
  }
  return { el: near.row, block: 'center' }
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
