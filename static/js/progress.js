// @ts-check
// What a reader has reviewed: chunks. A card, a layer's or a file's, is reviewed when every chunk it
// shows is marked, so a mark counts wherever its chunk is shown, and a card that gains a chunk nobody
// read opens again. Other changes never count for progress.
/** @typedef {import('./contract-types.js').Layer} Layer */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */

/** A file of a layer, with the chunks of it that the layer shows. @typedef {{ path: string, hunks: ReadonlyArray<string> }} ShownFile */
/** The files of the canvas's diff. @typedef {ReadonlyArray<Pick<import('./contract-types.js').FileEntry, 'key' | 'status'>>} DiffFiles */

/** @type {WeakMap<DiffFiles, Map<string, string>>} */
const statusMaps = new WeakMap()

/**
 * Each file's status in a diff, by its key. Kept for the diff, since the page asks at every key press.
 * @param {DiffFiles} diff
 */
function statusesIn(diff) {
  const statuses = statusMaps.get(diff) ?? new Map(diff.map(f => [f.key, f.status]))
  statusMaps.set(diff, statuses)
  return statuses
}

/**
 * The marks of files' cards: one for each chunk they show, as `<path>:<status>#<n>`, the nth chunk of
 * that file. The path alone does not name one file of a diff: git lists a file replaced by a symbolic
 * link as deleted and as added. The key in a hunk id does, but only in its own diff, where another path
 * can have taken it. `MARK_RE` in the state store validates this grammar at the route.
 * @param {ReadonlyArray<ShownFile>} files
 * @param {DiffFiles} diff
 * @returns {string[]}
 */
export function marksOf(files, diff) {
  const statuses = statusesIn(diff)
  return files.flatMap(f =>
    f.hunks.map(chunk => {
      const at = chunk.lastIndexOf('#')
      return `${f.path}:${statuses.get(chunk.slice(0, at))}${chunk.slice(at)}`
    })
  )
}

/**
 * Whether all of `marks` are made. A card without marks is not reviewed.
 * @param {ReadonlyArray<string>} marks
 * @param {Pick<PrState, 'reviewed'>} state
 */
export function isReviewed(marks, state) {
  return marks.length > 0 && marks.every(mark => state.reviewed[mark] === true)
}

/**
 * `reviewed` with `marks` made, or taken back.
 * @param {PrState['reviewed']} reviewed
 * @param {ReadonlyArray<string>} marks
 * @param {boolean} made
 * @returns {PrState['reviewed']}
 */
export function withMarks(reviewed, marks, made) {
  const next = { ...reviewed }
  for (const mark of marks) {
    if (made) next[mark] = true
    else delete next[mark]
  }
  return next
}

/**
 * @param {Layer} layer
 * @param {DiffFiles} diff
 * @param {PrState} state
 * @returns {'done' | 'partial' | 'none'}
 */
export function layerProgress(layer, diff, state) {
  const reviewed = filesReviewed(layer, diff, state)
  return reviewed === 0 ? 'none' : reviewed === layer.files.length ? 'done' : 'partial'
}

/**
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @returns {{ done: number, total: number, percent: number }}
 */
export function progressSummary(artifact, state) {
  const layers = artifact.layers.filter(l => l.kind !== 'other')
  const done = layers.filter(l => layerProgress(l, artifact.files, state) === 'done').length
  const total = layers.length
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) }
}

/**
 * Files reviewed in a layer, for the rail meta ("2 of 3 files").
 * @param {Layer} layer
 * @param {DiffFiles} diff
 * @param {PrState} state
 */
export function filesReviewed(layer, diff, state) {
  return layer.files.filter(f => isReviewed(marksOf([f], diff), state)).length
}
