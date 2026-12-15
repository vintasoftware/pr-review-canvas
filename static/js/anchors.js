// @ts-check
// Ids and lookups for diff rows. The id builders live in keys.js (shared with the server);
// this module adds the DOM side: finding a row, the nearest visible row, and jumping to a link.
import { flash, focusLanding, scrollIntoViewSafe } from './dom.js'
import { buildLineId, fileAnchorId, sanitizeKey } from './keys.js'
import { linkTargetId, parseLink } from './links.js'

export {
  buildLineId,
  fileAnchorId,
  hunkAnchorId,
  hunkId,
  layerAnchorId,
  parseHunkId,
  parseLineId,
  pointAnchorId,
  sanitizeKey,
} from './keys.js'

/** @param {string} path */
export function keyFromPath(path) {
  return sanitizeKey(path)
}

/**
 * The row for a line, searched inside `root` (a file card or the document).
 * @param {ParentNode} root
 * @param {string} key
 * @param {'new' | 'old'} side
 * @param {number} line
 * @returns {HTMLTableRowElement | null}
 */
export function findRow(root, key, side, line) {
  const el = root.querySelector(`#${cssEscape(buildLineId(key, side, line))}`)
  if (el instanceof HTMLTableRowElement) {
    return el
  }
  if (side === 'old') {
    // A row that holds both sides carries the new-side id and the old line as data; a row with
    // an old line alone has the old-side id.
    const row = root.querySelector(`table[data-key="${cssEscape(key)}"] tr[data-old="${line}"]`)
    if (row instanceof HTMLTableRowElement) {
      return row
    }
  }
  return null
}

/**
 * The closest visible row at or before `line` on `side`, for anchors that fall on a folded-away
 * line or in a gap between rows. Null when the table has no earlier row.
 * @param {ParentNode} root
 * @param {string} key
 * @param {'new' | 'old'} side
 * @param {number} line
 * @param {number} [maxDistance]
 * @returns {{ row: HTMLTableRowElement, approx: boolean } | null}
 */
export function nearestRow(root, key, side, line, maxDistance = 40) {
  for (let d = 0; d <= maxDistance; d++) {
    for (const candidate of d === 0 ? [line] : [line - d, line + d]) {
      if (candidate < 1) {
        continue
      }
      const row = findRow(root, key, side, candidate)
      if (row && isRowVisible(row)) {
        return { row, approx: d !== 0 }
      }
    }
  }
  return null
}

/**
 * Can an anchor land on this row? A row the diff folded away (noise, or a block that only moved)
 * is skipped, so the anchor lands nearby and reads `near line`. A row inside a canvas code fold
 * carries `data-code-fold` and stays reachable: that fold opens when the anchor reveals it.
 * @param {HTMLTableRowElement} row
 * @returns {boolean}
 */
function isRowVisible(row) {
  if (row.hasAttribute('data-code-fold')) {
    return true
  }
  return !row.classList.contains('folded') || row.classList.contains('shown')
}

/**
 * Scrolls to the element a canvas link points at, highlights it and moves the focus to it. Returns
 * false when the link does not parse or its target is not on the page.
 * @param {string} href
 * @param {ParentNode} [root]
 * @returns {boolean}
 */
export function jumpTo(href, root = document) {
  const link = parseLink(href)
  if (!link) {
    return false
  }
  const id = linkTargetId(link, keyFromPath)
  if (link.kind === 'hunk' || link.kind === 'line') {
    drawCardsOf(root, link.path)
  } else if (link.kind === 'file') {
    drawCardOf(root, link.path)
  }
  const el = root.querySelector(`#${cssEscape(id)}`)
  if (!(el instanceof HTMLElement)) {
    return false
  }
  scrollIntoViewSafe(el, link.kind === 'file' || link.kind === 'layer' ? 'start' : 'center')
  flash(el)
  focusLanding(el)
  return true
}

/**
 * A file's card, which is on the page whether or not its diff is drawn yet.
 * @param {ParentNode} root
 * @param {string} path
 * @param {string} [layerId] the layer whose card of the file to find; the file's first card otherwise
 * @returns {Element | null}
 */
export function fileCardOf(root, path, layerId) {
  return layerId === undefined
    ? root.querySelector(`#${cssEscape(fileAnchorId(keyFromPath(path)))}`)
    : root.querySelector(`article.file[data-layer="${cssEscape(layerId)}"][data-path="${cssEscape(path)}"]`)
}

/**
 * Draws the diff of a file card that is waiting to be seen, so a link into it has a row to land
 * on. The card draws itself (`pr-file` in layers.js); this only asks it to do so now.
 * @param {ParentNode} root
 * @param {string} path
 * @param {string} [layerId] the layer whose card of the file to draw; the file's first card otherwise
 */
export function drawCardOf(root, path, layerId) {
  drawCard(fileCardOf(root, path, layerId))
}

/** Draw every layer's part of a file before looking up a line or hunk.
 * @param {ParentNode} root
 * @param {string} path
 */
export function drawCardsOf(root, path) {
  const selector = `#${cssEscape(fileAnchorId(keyFromPath(path)))}, article.file[data-path="${cssEscape(path)}"]`
  for (const card of root.querySelectorAll(selector)) {
    drawCard(card)
  }
}

/** @param {Element | null} element */
function drawCard(element) {
  const card = element?.closest('pr-file')
  const draw = /** @type {{ renderNow?: (force?: boolean) => boolean }} */ (card)?.renderNow
  if (typeof draw === 'function' && card !== null && card !== undefined) {
    // Force, so a card holding a huge patch behind `[ show diff ]` still has the row to land on.
    draw.call(card, true)
  }
}

/**
 * CSS.escape with a fallback for environments without it.
 * @param {string} id
 */
export function cssEscape(id) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(id)
  }
  return id.replace(/([^a-zA-Z0-9_-])/g, '\\$1')
}
