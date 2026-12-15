// @ts-check
// The changed files where they sit in the repository, for the rail's Files index: each file with
// its status, the layers that hold its parts, whether those parts are reviewed, and its open
// attention points, laid out as rows of a folder tree. The rail draws the rows (`rail.js`); this
// module only works out what they hold, so the page and the tests read the same tree.
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
/** @typedef {import('./contract-types.js').Layer} Layer */
/** @typedef {import('./contract-types.js').Point} Point */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
import { fileCardAnchorId, reviewedId, sanitizeKey } from './keys.js'
import { openPoints } from './points.js'

/**
 * One layer's part of a file: its card on the page, and whether the reader marked it reviewed, the
 * card or its whole layer. `index` is the layer's place among the semantic layers, null for the
 * Other layer.
 * @typedef {{ layer: Layer, index: number | null, cardId: string, reviewed: boolean }} FilePart
 */

/**
 * A changed file. `entry` is its line in the diff, which gives its status and old path; `parts`
 * are its cards in layer order, none for a file the diff changes without a chunk, such as a pure
 * rename or a binary file; `points` are its open attention points.
 * @typedef {{ path: string, entry: FileEntry | undefined, parts: FilePart[], points: Point[] }} ChangedFile
 */

/**
 * A row of the tree: a folder, or a chain of folders with one child each, as one row (`src/git/`);
 * or a file. `depth` is how far the row is indented. A file's `dirs` is its folder path, split into
 * `same`, the leading folders it shares with the file listed before it, and `rest`, so a flat list
 * of paths can gray out what repeats.
 * @typedef {{ kind: 'dir', label: string, depth: number }
 *   | { kind: 'file', file: ChangedFile, depth: number, dirs: { same: string, rest: string } }} TreeRow
 */

/**
 * @typedef {{ dirs: Map<string, Folder>, files: ChangedFile[] }} Folder
 */

/**
 * Every file the diff changes, with what the page holds of it. The cards are matched the way
 * `renderLayers` draws them: a file's first card in layer order carries the file's own id.
 * @param {ReviewArtifact} artifact
 * @param {ReadonlyArray<FileEntry>} files the diff on screen; without it, the files the layers hold
 * @param {PrState} state
 * @returns {ChangedFile[]}
 */
export function changedFiles(artifact, files, state) {
  /** @type {Map<string, ChangedFile>} */
  const byPath = new Map()
  for (const entry of files) {
    byPath.set(entry.path, { path: entry.path, entry, parts: [], points: [] })
  }
  /** @type {Set<string>} */
  const carded = new Set()
  let index = 0
  for (const layer of artifact.layers) {
    const semantic = layer.kind !== 'other'
    for (const lf of layer.files) {
      const file = byPath.get(lf.path) ?? { path: lf.path, entry: undefined, parts: [], points: [] }
      byPath.set(lf.path, file)
      const key = file.entry?.key ?? sanitizeKey(lf.path)
      file.parts.push({
        layer,
        index: semantic ? index : null,
        cardId: fileCardAnchorId(key, layer.key, !carded.has(key)),
        reviewed:
          state.reviewed[reviewedId(layer.key, lf.path)] === true ||
          state.reviewed[reviewedId(layer.key)] === true,
      })
      carded.add(key)
    }
    if (semantic) index++
  }
  for (const point of openPoints(artifact.points, state)) {
    byPath.get(point.path)?.points.push(point)
  }
  return [...byPath.values()]
}

/**
 * Whether the reader reviewed a file: every part of it in a semantic layer. The Other layer's parts
 * never count, as they never count for a layer's progress; a file held only there, or by no layer,
 * is neither reviewed nor not.
 * @param {ChangedFile} file
 * @returns {'done' | 'partial' | 'none' | null}
 */
export function fileProgress(file) {
  const parts = file.parts.filter(part => part.index !== null)
  if (parts.length === 0) {
    return null
  }
  const done = parts.filter(part => part.reviewed).length
  return done === parts.length ? 'done' : done > 0 ? 'partial' : 'none'
}

/**
 * Name order, by code unit so it reads the same in every locale. The names of one folder, and the
 * paths of the files, are each unique, so no two are ever equal.
 * @param {string} a
 * @param {string} b
 */
const byName = (a, b) => (a < b ? -1 : 1)

/**
 * The files as rows of a folder tree: folders before files, each in name order, and a chain of
 * folders with one child each folded into one row.
 * @param {ReadonlyArray<ChangedFile>} files
 * @returns {TreeRow[]}
 */
export function fileTreeRows(files) {
  /** @type {Folder} */
  const root = { dirs: new Map(), files: [] }
  for (const file of files) {
    const segments = file.path.split('/')
    segments.pop()
    let folder = root
    for (const name of segments) {
      let next = folder.dirs.get(name)
      if (next === undefined) {
        next = { dirs: new Map(), files: [] }
        folder.dirs.set(name, next)
      }
      folder = next
    }
    folder.files.push(file)
  }
  /** @type {TreeRow[]} */
  const rows = []
  let before = /** @type {string[]} */ ([])
  /** @param {Folder} folder @param {number} depth */
  const walk = (folder, depth) => {
    for (const name of [...folder.dirs.keys()].sort(byName)) {
      let label = `${name}/`
      let node = /** @type {Folder} */ (folder.dirs.get(name))
      for (let only = soleFolder(node); only !== null; only = soleFolder(node)) {
        label += `${only[0]}/`
        node = only[1]
      }
      rows.push({ kind: 'dir', label, depth })
      walk(node, depth + 1)
    }
    for (const file of [...folder.files].sort((a, b) => byName(a.path, b.path))) {
      const dirs = file.path.split('/').slice(0, -1)
      let shared = 0
      while (shared < dirs.length && dirs[shared] === before[shared]) shared++
      const join = (/** @type {string[]} */ parts) => parts.map(part => `${part}/`).join('')
      rows.push({
        kind: 'file',
        file,
        depth,
        dirs: { same: join(dirs.slice(0, shared)), rest: join(dirs.slice(shared)) },
      })
      before = dirs
    }
  }
  walk(root, 0)
  return rows
}

/**
 * The one folder a folder holds, when it holds nothing else, else null.
 * @param {Folder} folder
 * @returns {[string, Folder] | null}
 */
function soleFolder(folder) {
  if (folder.files.length > 0 || folder.dirs.size !== 1) {
    return null
  }
  return /** @type {[string, Folder]} */ ([...folder.dirs][0])
}
