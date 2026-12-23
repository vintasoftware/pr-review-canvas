// Incremental generation: the basis canvas an update starts from, the per-file delta between that
// canvas's diff and the head's, and the split of the basis into content the head leaves untouched
// and content the generator has to decide anew. Everything here is a function of two diffs and one
// stored canvas, so `prepare` states the split instead of asking the generator to work it out.
import type {
  BasisPointLines,
  BasisSplit,
  BasisSplitLayer,
  BasisSplitPoint,
  FileDelta,
  PrepareTarget,
} from '../contract/generation-context.js'
import { extractLinks, parseLink } from '../contract/links.js'
import { isGeneratorPoint, type Point, type ReviewArtifact } from '../contract/review-artifact.js'
import type { ReviewKey } from '../contract/review-key.js'
import type { Git } from '../git/git.js'
import { type CanvasEntry, type CanvasStore, readsCanvas } from '../store/canvas-store.js'
export { fileDelta } from './file-delta.js'

/**
 * Whether every file a point's body links to is one the head left untouched. The generator copies a
 * carried point's body word for word, so it must still be true of the code it names: a link into a
 * changed or gone file may now point at other lines, or at code that no longer does what the body
 * says. A layer link names a section of the canvas, not code, so it does not count. A missing-test
 * point is not copied: publish rebuilds it from its layer's tests entry, which carries with the
 * layer, so only the generator's own points are checked.
 */
function linksStand(point: Point, unchanged: ReadonlySet<string>): boolean {
  return (
    !isGeneratorPoint(point) ||
    extractLinks(point.body).every(href => {
      const link = parseLink(href)
      return link === null || link.kind === 'layer' || unchanged.has(link.path)
    })
  )
}

/**
 * The basis canvas divided in two. A layer is carried whole when the head touches none of its
 * files; otherwise the layer is re-judged, and only the files the head leaves alone keep their
 * note, folds, and annotations. A point is carried when `linksStand` holds for it, and its own file
 * is untouched too or `lineCarried` holds it: its file changed, but its own lines
 * did not (see `carriedPointLines`). A carried point keeps its title and so its fingerprint, and
 * with it any dismissal the reviewer made and any resolution the author made.
 */
export function splitBasis(
  artifact: ReviewArtifact,
  delta: FileDelta,
  lineCarried: ReadonlyMap<Point, BasisPointLines>
): Omit<BasisSplit, 'canvasSha' | 'reviewJsonPath' | 'modelJsonPath' | 'files'> {
  const unchanged = new Set(delta.unchanged)
  const layers: BasisSplitLayer[] = artifact.layers.map(layer => {
    const carriedFiles = layer.files.filter(f => unchanged.has(f.path)).map(f => f.path)
    const reJudgedFiles = layer.files.filter(f => !unchanged.has(f.path)).map(f => f.path)
    return {
      key: layer.key,
      title: layer.title,
      status: reJudgedFiles.length === 0 ? 'carried' : 're-judged',
      carriedFiles,
      reJudgedFiles,
    }
  })
  // Publish writes a settled decision's point again from the commits, so the generator is never
  // asked to copy one.
  const points: BasisSplitPoint[] = artifact.points
    .filter(point => point.decisionCommit === undefined)
    .map(point => {
      const split = { kind: point.kind, path: point.path, title: point.title }
      const headLines = !linksStand(point, unchanged)
        ? undefined
        : unchanged.has(point.path)
          ? { side: point.side ?? 'new', line: point.line, endLine: point.endLine ?? point.line }
          : lineCarried.get(point)
      return headLines === undefined
        ? { ...split, status: 're-judged' }
        : { ...split, status: 'carried', headLines }
    })
  return { layers, points }
}

/**
 * The canvas, or the tour, an incremental run builds on: the newest entry `accept` allows that was
 * generated for a commit this head was built on. One of a line of work the head no longer contains
 * describes code that was abandoned, so it is never a basis, however recent it is.
 */
export async function findBasis(
  git: Git,
  headSha: string,
  entries: Record<string, CanvasEntry>,
  accept: (entry: CanvasEntry) => boolean
): Promise<string | null> {
  const candidates = Object.entries(entries)
    .filter(([sha, entry]) => sha !== headSha && accept(entry))
    .sort(([, a], [, b]) => (a.generatedAt < b.generatedAt ? 1 : a.generatedAt > b.generatedAt ? -1 : 0))
  for (const [sha] of candidates) {
    if (await git.isAncestor(sha, headSha)) {
      return sha
    }
  }
  return null
}

/** The review a generation target is, as the store owns canvases by it. A refs run is none. */
export function reviewKeyOf(target: PrepareTarget): ReviewKey | undefined {
  return target.kind === 'pr' ? target.number : target.kind === 'local' ? target.source : undefined
}

/**
 * The canvas a new canvas takes the author's resolutions from. Only the newest counts, because a
 * point the author reopened there, or the generator dropped, is open now whatever an older canvas
 * says. A pull request takes its newest numbered canvas, on any commit, so its resolutions survive a
 * rebase, and a later branch review of the same work, which carries no number and none of them,
 * cannot replace them. Otherwise it is the newest canvas of this review (by the store's
 * `belongsTo`; a refs run owns the canvases with no number) on a commit the head was built on, or
 * the head's own canvas whoever owned it, since this run replaces it, unless it was imported for
 * another pull request.
 */
export async function findResolutionSource(
  canvases: CanvasStore,
  git: Git,
  key: ReviewKey | undefined,
  headSha: string
): Promise<string | null> {
  const entries = await newestFirst(canvases)
  const numbered = entries.find(
    ([, entry]) => typeof key === 'number' && entry.prNumber === key && canvases.belongsTo(entry, key)
  )
  if (numbered !== undefined) {
    return numbered[0]
  }
  for (const [sha, entry] of entries) {
    const owned = key === undefined ? entry.prNumber === undefined : canvases.belongsTo(entry, key)
    if (sha === headSha ? readsCanvas(entry, owned, true) : owned && (await git.isAncestor(sha, headSha))) {
      return sha
    }
  }
  return null
}

/** Every stored canvas, newest generation first. */
async function newestFirst(canvases: CanvasStore): Promise<Array<[string, CanvasEntry]>> {
  const index = await canvases.readIndex()
  return Object.entries(index.canvases).sort(([, a], [, b]) =>
    a.generatedAt < b.generatedAt ? 1 : a.generatedAt > b.generatedAt ? -1 : 0
  )
}
