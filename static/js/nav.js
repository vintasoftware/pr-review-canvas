// @ts-check
// The page order of layers and file cards, for the rail, scrollspy, and the j/k n/p keys. Other
// comes last with its files, as the validator requires. It names each file card's id (the first card
// of a file in this order taking the file's own id), and layers.js renders the cards with the ids
// it names (`cardIds`), so the rail, its Files index and the keys go to the cards the page draws.
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
import { fileAnchorId, layerAnchorId, sanitizeKey } from './keys.js'
import { marksOf } from './progress.js'

/**
 * `layerId` names the layer for chat targets; `marks` are the reviewed marks its card stands for.
 * @typedef {{ kind: 'overview', id: 'overview' }
 *   | { kind: 'layer', id: string, layerId: string, layerKey: string, key: string, other: boolean, marks: string[] }
 *   | { kind: 'file', id: string, layerId: string, layerKey: string, key: string, path: string, isTest: boolean, other: boolean, marks: string[] }} NavItem
 */

/**
 * Overview, then every layer followed by its file cards, with the Other layer last. A file's key is
 * the one its diff entry carries, which `uniqueKey` keeps apart from another path's.
 * @param {ReviewArtifact} artifact
 * @returns {NavItem[]}
 */
export function buildNavOrder(artifact) {
  /** @type {NavItem[]} */
  const out = [{ kind: 'overview', id: 'overview' }]
  const keys = new Map(artifact.files.map(f => [f.path, f.key]))
  const layers = [
    ...artifact.layers.filter(l => l.kind !== 'other'),
    ...artifact.layers.filter(l => l.kind === 'other'),
  ]
  /** @type {Set<string>} */
  const seen = new Set()
  for (const layer of layers) {
    const other = layer.kind === 'other'
    out.push({
      kind: 'layer',
      id: layerAnchorId(layer.key),
      layerId: layer.id,
      layerKey: layer.key,
      key: layer.key,
      other,
      marks: marksOf(layer.files, artifact.files),
    })
    for (const f of layer.files) {
      const key = keys.get(f.path) ?? sanitizeKey(f.path)
      // A file split across layers has a card in each: the first carries the file's own id, the
      // one a `#file:` link goes to, and every other adds its layer's key.
      const id = seen.has(key) ? `${fileAnchorId(key)}-${layer.key}` : fileAnchorId(key)
      seen.add(key)
      out.push({
        kind: 'file',
        id,
        layerId: layer.id,
        layerKey: layer.key,
        key,
        path: f.path,
        isTest: f.isTest,
        other,
        marks: marksOf([f], artifact.files),
      })
    }
  }
  return out
}

/**
 * Each file card's id as the page order names it, by its layer's key and then its path.
 * @param {ReviewArtifact} artifact
 * @returns {Map<string, Map<string, string>>}
 */
export function cardIds(artifact) {
  /** @type {Map<string, Map<string, string>>} */
  const out = new Map()
  for (const item of buildNavOrder(artifact)) {
    if (item.kind === 'file') {
      const layer = out.get(item.layerKey) ?? new Map()
      out.set(item.layerKey, layer.set(item.path, item.id))
    }
  }
  return out
}

/**
 * @param {ReadonlyArray<NavItem>} order
 * @param {string | null} currentId
 * @param {'layer' | 'file'} kind
 * @param {1 | -1} direction
 * @param {(item: NavItem) => boolean} shown false for a card the reader cannot see, which is no stop
 * @returns {NavItem | null}
 */
export function step(order, currentId, kind, direction, shown) {
  const from =
    currentId === null ? (direction === 1 ? -1 : order.length) : order.findIndex(i => i.id === currentId)
  const start = from === -1 && currentId !== null ? (direction === 1 ? -1 : order.length) : from
  for (let i = start + direction; i >= 0 && i < order.length; i += direction) {
    const item = order[i]
    if (
      item !== undefined &&
      (item.kind === kind || (kind === 'layer' && direction === -1 && item.kind === 'overview')) &&
      shown(item)
    ) {
      return item
    }
  }
  return null
}

/**
 * The item the reader is on after scrolling: the last one whose top has reached `line`, the top
 * of the screen, or the first drawn one while none has. A short layer shown on its own cannot
 * scroll up to the line, and it is still the one being read. `topOf` gives an item's top in
 * viewport pixels, or null when it is not drawn.
 * @param {ReadonlyArray<NavItem>} order
 * @param {(item: NavItem) => number | null} topOf
 * @param {number} line
 * @returns {NavItem | null}
 */
export function readingItem(order, topOf, line) {
  /** @type {NavItem | null} */
  let found = null
  for (const item of order) {
    const top = topOf(item)
    if (top === null) {
      continue
    }
    if (top > line) {
      found ??= item
      break
    }
    found = item
  }
  return found
}

/**
 * The layer an item belongs to: itself for a layer, its owner for a file, null for the overview.
 * @param {ReadonlyArray<NavItem>} order
 * @param {string} id
 */
export function layerOf(order, id) {
  const item = order.find(i => i.id === id)
  if (!item || item.kind === 'overview') {
    return null
  }
  return item.kind === 'layer'
    ? item
    : (order.find(i => i.kind === 'layer' && i.layerId === item.layerId) ?? null)
}
