// Review marks following the reviewer onto another canvas. A mark names one chunk of a file that they
// read, so it follows while that file's diff stays the same, whichever layer shows the chunk. That is
// worked out here, on the reviewer's own machine, from the two diffs: no canvas states what anyone
// reviewed. The viewer applies the same rule to the marks the browser keeps.
import type { PrState } from '../contract/state.js'
import type { AppContext } from '../server/context.js'
import type { Derived, DiffedCommit } from '../store/derived-store.js'
import { marksOn } from '../../static/js/diff-identity.js'
import { type DiffFiles, marksOf, type ShownFile, withMarks } from '../../static/js/progress.js'
import { fileDelta } from './file-delta.js'

/** A canvas, as much as its marks need: the files of its diff and of its layers. */
export interface ShownCanvas {
  files: DiffFiles
  layers: ReadonlyArray<{ files: readonly ShownFile[] }>
}

export interface MarksForCanvas {
  /** The stored state as it applies to this canvas: only the marks that count for it. */
  state: PrState
  /** The canvas the marks were made on, when any of them followed. The page says so. */
  carriedFrom?: string
}

/**
 * The marks to show for one canvas, diffed from the merge base it was generated against. Marks made
 * on that diff stand, whichever canvas of it is on screen. Marks made on another diff, of another
 * commit or from another merge base, follow for the files whose patch is byte-identical in both,
 * whatever came in between: a file that was changed and changed back reads as untouched because it
 * is. They count for nothing when `diffOf` answers null for either diff, which it cannot read then.
 */
export async function marksFrom(
  diffOf: (commit: DiffedCommit) => Promise<Derived | null>,
  artifact: ShownCanvas,
  canvas: DiffedCommit,
  stored: PrState
): Promise<MarksForCanvas> {
  if (marksOn(stored, canvas)) {
    return { state: stored }
  }
  const dropped: MarksForCanvas = { state: { ...stored, reviewed: {} } }
  const { reviewedCanvasSha: headSha, reviewedMergeBaseSha: mergeBaseSha } = stored
  if (headSha === undefined || mergeBaseSha === undefined) {
    return dropped
  }
  const [markedDiff, diff] = await Promise.all([diffOf({ headSha, mergeBaseSha }), diffOf(canvas)])
  if (markedDiff === null || diff === null) {
    return dropped
  }
  const unchanged = new Set(fileDelta(markedDiff, diff).unchanged)
  const shown = artifact.layers.flatMap(layer => layer.files).filter(f => unchanged.has(f.path))
  const followed = marksOf(shown, artifact.files).filter(mark => stored.reviewed[mark] === true)
  if (followed.length === 0) {
    return dropped
  }
  return {
    state: {
      ...stored,
      reviewed: withMarks({}, followed, true),
      reviewedCanvasSha: canvas.headSha,
      reviewedMergeBaseSha: canvas.mergeBaseSha,
    },
    carriedFrom: headSha,
  }
}

/**
 * `marksFrom` in the local app. Showing a canvas keeps its diff on disk, so both diffs are read from
 * there and following the marks runs no git.
 */
export function marksForCanvas(
  ctx: AppContext,
  artifact: ShownCanvas,
  canvas: DiffedCommit,
  stored: PrState
): Promise<MarksForCanvas> {
  return marksFrom(commit => ctx.derived.read(commit), artifact, canvas, stored)
}
