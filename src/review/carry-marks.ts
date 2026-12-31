// Review marks following the reviewer onto another canvas. A mark claims that they read the code its
// card showed, so it follows where the same card shows no other code, whichever canvas either one
// was generated from. That is worked out here, on the reviewer's own machine, from the two canvases
// and the two diffs it can read itself: no canvas states what anyone reviewed.
// The rules here read through `MarkSources`, so the viewer applies them to what the browser keeps.
import { reviewedId } from '../contract/keys.js'
import type { PrState } from '../contract/state.js'
import type { AppContext } from '../server/context.js'
import type { Derived, DiffedCommit } from '../store/derived-store.js'
import { marksOn } from '../../static/js/diff-identity.js'
import { fileDelta } from './file-delta.js'

/** What a canvas's marks stand for: its layer keys, their files, and the chunks of each it shows there. */
export interface CanvasLayers {
  layers: ReadonlyArray<{ key: string; files: ReadonlyArray<{ path: string; hunks: readonly string[] }> }>
}

/** The chunks of `path` that a layer shows. One mark covers them all, also when the layer lists the file twice. */
const chunksIn = (layer: CanvasLayers['layers'][number], path: string): string[] =>
  layer.files.filter(f => f.path === path).flatMap(f => f.hunks)

/**
 * The marks that still describe code the reviewer has seen. `marked` is the canvas they made the
 * marks on. A file mark follows when its layer had the file there, the file's patch is
 * byte-identical, and the layer shows no chunk of it that it did not show there: a file can be
 * split across layers, and a mark covers one layer's part of it. A layer mark follows only when the
 * layer holds exactly the same files and each passes that test, since it claims the whole layer was
 * read. Marks on anything else are left behind.
 */
function carriedMarks(
  marked: CanvasLayers,
  next: CanvasLayers,
  unchangedPaths: ReadonlySet<string>,
  reviewed: Readonly<Record<string, true>>
): Record<string, true> {
  const carried: Record<string, true> = {}
  const carry = (id: string) => {
    if (reviewed[id] === true) {
      carried[id] = true
    }
  }
  for (const layer of next.layers) {
    const before = marked.layers.find(l => l.key === layer.key)
    if (before === undefined) {
      continue
    }
    const read = layer.files.filter(({ path }) => {
      const shown = chunksIn(before, path)
      return unchangedPaths.has(path) && chunksIn(layer, path).every(chunk => shown.includes(chunk))
    })
    for (const { path } of read) {
      carry(reviewedId(layer.key, path))
    }
    if (read.length === layer.files.length && read.length === before.files.length) {
      carry(reviewedId(layer.key))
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

/** What the marks rules read: the canvas the marks were made on, and diffs. */
export interface MarkSources {
  /** The canvas made on `canvasSha`, with the diff it was generated on; null when it cannot be read. */
  markedCanvas(canvasSha: string): Promise<{ artifact: CanvasLayers; manifest: DiffedCommit } | null>
  /** A diff, or null when it cannot be read. */
  diffOf(commit: DiffedCommit): Promise<Derived | null>
}

/**
 * The marks to show for one canvas, diffed from the merge base it was generated against. Marks made
 * on that diff stand, also when its canvas was generated again since; marks made on its commit's
 * canvas of another merge base count for nothing, since the canvas generated for the new base
 * replaced the one they were made on. Marks made on another commit's canvas follow by `carriedMarks`,
 * whatever canvases came in between and whether or not this machine had them: the patch the reviewer
 * read and the patch on screen are compared directly, so a file that was changed and changed back
 * reads as untouched because it is. They count for nothing when this machine cannot read the older
 * canvas or either diff.
 */
export async function marksFrom(
  sources: MarkSources,
  artifact: CanvasLayers,
  canvas: DiffedCommit,
  stored: PrState
): Promise<MarksForCanvas> {
  if (marksOn(stored, canvas)) {
    return { state: stored }
  }
  const canvasSha = canvas.headSha
  const dropped: MarksForCanvas = { state: { ...stored, reviewed: {} } }
  const markedOn = stored.reviewedCanvasSha
  if (markedOn === undefined || markedOn === canvasSha) {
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
 * `marksFrom` on this machine's canvas store. Showing a canvas keeps its diff on disk, so both
 * diffs are read from there and following the marks runs no git.
 */
export function marksForCanvas(
  ctx: AppContext,
  artifact: CanvasLayers,
  canvas: DiffedCommit,
  stored: PrState
): Promise<MarksForCanvas> {
  return marksFrom(
    {
      markedCanvas: async sha => {
        const [markedArtifact, manifest] = await Promise.all([
          // Another version may have written it in a format this one refuses.
          ctx.canvases.readArtifact(sha).catch(() => null),
          ctx.canvases.readManifest(sha),
        ])
        return markedArtifact === null || manifest === null ? null : { artifact: markedArtifact, manifest }
      },
      diffOf: commit => ctx.derived.read(commit),
    },
    artifact,
    canvas,
    stored
  )
}
