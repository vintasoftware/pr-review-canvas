// Review marks following an incremental canvas forward. Each canvas names the one it was generated
// from, and that line of descent decides which of the reviewer's marks may follow — worked out here,
// on the reviewer's own machine, from the two canvases and the two diffs it can read itself. The
// published canvas is a pointer along that line and never a statement about what anyone reviewed.
// The rules here read through `MarkSources`, so the viewer applies them to what the browser keeps.
import { reviewedId } from '../contract/keys.js'
import type { ReviewArtifact } from '../contract/review-artifact.js'
import type { PrState } from '../contract/state.js'
import type { AppContext } from '../server/context.js'
import type { Derived, DiffedCommit } from '../store/derived-store.js'
import { marksOn } from '../../static/js/diff-identity.js'
import { fileDelta } from './file-delta.js'

/** The names a canvas's marks are made of: its layer keys and their files' paths. */
export interface CanvasLayers {
  layers: ReadonlyArray<{ key: string; files: ReadonlyArray<{ path: string }> }>
}

function samePaths(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(b)
  return a.length === b.length && a.every(p => set.has(p))
}

/**
 * The marks that still describe code the reviewer has seen. `marked` is the canvas they made the
 * marks on. A file mark follows when that file is in both canvases under the same layer key and
 * its patch is byte-identical; a layer mark follows only when the layer holds exactly the same
 * files and none of them changed, since a layer mark claims the whole layer was read. Marks on
 * anything else are left behind.
 */
export function carriedMarks(
  marked: CanvasLayers,
  next: CanvasLayers,
  unchangedPaths: ReadonlySet<string>,
  reviewed: Readonly<Record<string, true>>
): Record<string, true> {
  const carried: Record<string, true> = {}
  for (const layer of next.layers) {
    const before = marked.layers.find(l => l.key === layer.key)
    if (before === undefined) {
      continue
    }
    const paths = layer.files.map(f => f.path)
    const beforePaths = before.files.map(f => f.path)
    for (const path of paths) {
      const id = reviewedId(layer.key, path)
      if (unchangedPaths.has(path) && beforePaths.includes(path) && reviewed[id] === true) {
        carried[id] = true
      }
    }
    const id = reviewedId(layer.key)
    if (reviewed[id] === true && samePaths(paths, beforePaths) && paths.every(p => unchangedPaths.has(p))) {
      carried[id] = true
    }
  }
  return carried
}

export interface MarksForCanvas {
  /** The stored state as it applies to this canvas: only the marks that count for it. */
  state: PrState
  /** The canvas the marks were made on, when any of them followed. The page says so. */
  carriedFrom?: string
}

/** What the marks rules read: the line of canvases, the canvas the marks were made on, and diffs. */
export interface MarkSources {
  /** The canvas that `canvasSha`'s canvas was generated from, when it names one this machine knows. */
  basisOf(canvasSha: string): Promise<string | undefined>
  /** The canvas made on `canvasSha`, with the diff it was generated on; null when it cannot be read. */
  markedCanvas(canvasSha: string): Promise<{ artifact: CanvasLayers; manifest: DiffedCommit } | null>
  /** A diff, or null when it cannot be rebuilt. */
  diffOf(commit: DiffedCommit): Promise<Derived | null>
}

/**
 * Whether the line of descent that starts at `basisSha` reaches `ancestorSha`. The canvas on screen
 * states its own basis, so the walk starts from the artifact's own pointer; the canvases further
 * back are read from `basisOf`.
 *
 * The line matters because the reviewer's marks only move to a canvas generated from the one they
 * were made on. It has to be a line rather than a single step: the stored commit advances only when
 * the reviewer marks something (`setReviewed` is its only writer), so a reviewer who opens a canvas,
 * finds it already ticked, and clicks nothing leaves their marks keyed to a canvas two or more
 * generations back.
 */
async function descendsFrom(
  sources: MarkSources,
  basisSha: string | undefined,
  ancestorSha: string
): Promise<boolean> {
  const seen = new Set<string>()
  let at = basisSha
  while (at !== undefined && !seen.has(at)) {
    if (at === ancestorSha) {
      return true
    }
    seen.add(at)
    at = await sources.basisOf(at)
  }
  return false
}

/**
 * The marks to show for one canvas, diffed from the merge base it was generated against. Marks made
 * on it stand; marks made on its commit's canvas of another merge base count for nothing, since the
 * canvas generated for the new base replaced the one they were made on. Marks made on a canvas it descends
 * from follow it for the parts of the diff those two canvases share, whatever the canvases in
 * between did: a mark says the reviewer read one patch, so the patch they read and the patch on
 * screen are compared directly, and a file the intervening canvases changed and changed back reads
 * as untouched because it is. Anything else describes other code and counts for nothing, which is
 * also what happens when this machine cannot read the older canvas or rebuild either diff.
 */
export async function marksFrom(
  sources: MarkSources,
  artifact: Pick<ReviewArtifact, 'layers' | 'basisCanvasSha'>,
  canvas: DiffedCommit,
  stored: PrState
): Promise<MarksForCanvas> {
  if (marksOn(stored, canvas)) {
    return { state: stored }
  }
  const canvasSha = canvas.headSha
  const dropped: MarksForCanvas = { state: { ...stored, reviewed: {} } }
  const markedOn = stored.reviewedCanvasSha
  if (
    markedOn === undefined ||
    markedOn === canvasSha ||
    !(await descendsFrom(sources, artifact.basisCanvasSha, markedOn))
  ) {
    return dropped
  }
  const marked = await sources.markedCanvas(markedOn)
  // That canvas generated again on another base is not the one the marks were made on.
  if (marked === null || !marksOn(stored, marked.manifest)) {
    return dropped
  }
  const [markedDiff, diff] = await Promise.all([sources.diffOf(marked.manifest), sources.diffOf(canvas)])
  if (markedDiff === null || diff === null) {
    return dropped
  }
  const unchanged = new Set(fileDelta(markedDiff, diff).unchanged)
  const reviewed = carriedMarks(marked.artifact, artifact, unchanged, stored.reviewed)
  if (Object.keys(reviewed).length === 0) {
    return dropped
  }
  return {
    state: { ...stored, reviewed, reviewedCanvasSha: canvasSha, reviewedMergeBaseSha: canvas.mergeBaseSha },
    carriedFrom: markedOn,
  }
}

/**
 * `marksFrom` on this machine's canvas store. The index, which one read holds, names each stored
 * canvas's basis, so following the line costs no extra canvas reads on the page's hot path.
 */
export function marksForCanvas(
  ctx: AppContext,
  artifact: ReviewArtifact,
  canvas: DiffedCommit,
  stored: PrState
): Promise<MarksForCanvas> {
  let index: ReturnType<AppContext['canvases']['readIndex']> | undefined
  return marksFrom(
    {
      basisOf: async sha => (await (index ??= ctx.canvases.readIndex())).canvases[sha]?.basisCanvasSha,
      markedCanvas: async sha => {
        const [markedArtifact, manifest] = await Promise.all([
          ctx.canvases.readArtifact(sha),
          ctx.canvases.readManifest(sha),
        ])
        return markedArtifact === null || manifest === null ? null : { artifact: markedArtifact, manifest }
      },
      diffOf: commit => ctx.derived.readOrBuild(commit),
    },
    artifact,
    canvas,
    stored
  )
}
