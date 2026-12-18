// @ts-check
// The changed files where they sit in the repository, for the rail's Files index: each file with
// its status, the layers that hold its parts, whether those parts are reviewed, and its open
// attention points, laid out as a folder tree. The rail draws the rows (`rail.js`); this
// module only works out what they hold, so the page and the tests read the same tree.
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
/** @typedef {import('./contract-types.js').Layer} Layer */
/** @typedef {import('./contract-types.js').Point} Point */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
import { reviewedId } from './keys.js'
import { buildNavOrder } from './nav.js'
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
 * A node of the tree: a folder, or a chain of folders with one child each, as one node (`src/git/`),
 * with its whole `path` and what it holds; or a file. A file's `dirs` is its folder path, split into
 * `same`, the leading folders it shares with the file listed before it, and `rest`, so a flat list
 * of paths can gray out what repeats.
 * @typedef {{ kind: 'dir', label: string, path: string, children: TreeNode[] }
 *   | { kind: 'file', file: ChangedFile, dirs: { same: string, rest: string } }} TreeNode
 */

/**
 * @typedef {{ dirs: Map<string, Folder>, files: ChangedFile[] }} Folder
 */

/**
 * Every file the diff changes, with what the page holds of it: its cards come from the page order
 * `nav.js` walks, which decides each card's id.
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
  const layers = new Map(artifact.layers.map(layer => [layer.key, layer]))
  const semantic = artifact.layers.filter(layer => layer.kind !== 'other')
  for (const item of buildNavOrder(artifact)) {
    const layer = item.kind === 'file' ? layers.get(item.layerKey) : undefined
    if (item.kind !== 'file' || layer === undefined) {
      continue
    }
    const index = semantic.indexOf(layer)
    const file = byPath.get(item.path) ?? { path: item.path, entry: undefined, parts: [], points: [] }
    byPath.set(item.path, file)
    file.parts.push({
      layer,
      index: index === -1 ? null : index,
      cardId: item.id,
      reviewed:
        state.reviewed[reviewedId(layer.key, item.path)] === true ||
        state.reviewed[reviewedId(layer.key)] === true,
    })
  }
  for (const point of openPoints(artifact.points, state)) {
    byPath.get(point.path)?.points.push(point)
  }
  return [...byPath.values()]
}

/**
 * Whether the reader reviewed a file: every part of it in a semantic layer. The Other layer's parts
 * never count, as they never count for a layer's progress; a file held only there, or by no layer,
 * is neither reviewed nor not, which is null.
 * @param {ChangedFile} file
 * @returns {boolean | null}
 */
export function fileReviewed(file) {
  const parts = file.parts.filter(part => part.index !== null)
  return parts.length === 0 ? null : parts.every(part => part.reviewed)
}

/**
 * Name order, by code unit so it reads the same in every locale. The names of one folder, and the
 * paths of the files, are each unique, so no two are ever equal.
 * @param {string} a
 * @param {string} b
 */
const byName = (a, b) => (a < b ? -1 : 1)

/**
 * The files as a folder tree: folders before files, each in name order, and a chain of folders with
 * one child each folded into one node.
 * @param {ReadonlyArray<ChangedFile>} files
 * @returns {TreeNode[]}
 */
export function fileTree(files) {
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
  // The file listed before, in the order the tree lists its files.
  let before = ''
  /** @param {Folder} folder @param {string} above the path of `folder` @returns {TreeNode[]} */
  const walk = (folder, above) => {
    /** @type {TreeNode[]} */
    const nodes = []
    for (const name of [...folder.dirs.keys()].sort(byName)) {
      let label = `${name}/`
      let node = /** @type {Folder} */ (folder.dirs.get(name))
      for (let only = soleFolder(node); only !== null; only = soleFolder(node)) {
        label += `${only[0]}/`
        node = only[1]
      }
      nodes.push({ kind: 'dir', label, path: `${above}${label}`, children: walk(node, `${above}${label}`) })
    }
    for (const file of [...folder.files].sort((a, b) => byName(a.path, b.path))) {
      const same = sharedFolders(before, file.path)
      const dirs = file.path.slice(0, file.path.lastIndexOf('/') + 1)
      nodes.push({ kind: 'file', file, dirs: { same, rest: dirs.slice(same.length) } })
      before = file.path
    }
    return nodes
  }
  return walk(root, '')
}

/**
 * The leading folders two paths share, whole folders only, as a path prefix (`src/git/`), or ''.
 * @param {string} a
 * @param {string} b
 */
export function sharedFolders(a, b) {
  const x = a.split('/').slice(0, -1)
  const y = b.split('/').slice(0, -1)
  let n = 0
  while (n < x.length && x[n] === y[n]) n++
  return x
    .slice(0, n)
    .map(name => `${name}/`)
    .join('')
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
