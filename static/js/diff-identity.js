// @ts-check
// Which diff a review mark or a pending draft was made on: a commit, diffed from a merge base. A
// pull request moved to another base reviews another diff of the same commit, so the commit alone
// does not say. The page and the server read these rules from here, so they never disagree on
// which drafts and marks count.
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
/** @typedef {import('./contract-types.js').PendingComment} PendingComment */
/** @typedef {import('./contract-types.js').PrState} PrState */

/** A commit and the merge base its diff runs from. @typedef {{ headSha: string, mergeBaseSha: string }} Diff */

/**
 * One file of a diff, as much as identity checks need: its path, the key its patch is kept under,
 * its status, its prior path when renamed, and for a binary file the `old..new` blob ids from
 * git's `index` line.
 * @typedef {Pick<FileEntry, 'path' | 'key' | 'status' | 'oldPath' | 'blobIds'>} ChangeFile
 */

/**
 * What a diff changes: its files in the diff's order, and each file's patch under the file's key.
 * @typedef {{
 *   files: ReadonlyArray<ChangeFile>,
 *   patches: Readonly<Record<string, string>>,
 * }} Change
 */

/**
 * @param {Diff} a
 * @param {Diff} b
 */
export function sameDiff(a, b) {
  return a.headSha === b.headSha && a.mergeBaseSha === b.mergeBaseSha
}

/**
 * The diff a draft was written on. A draft of an older tool version names no merge base, and reads
 * as written on the current one.
 * @param {PendingComment} draft
 * @param {Diff} current
 * @returns {Diff}
 */
export function draftDiff(draft, current) {
  return { headSha: draft.headSha, mergeBaseSha: draft.mergeBaseSha ?? current.mergeBaseSha }
}

/**
 * Whether a draft was written on the diff `on`.
 * @param {PendingComment} draft
 * @param {Diff} on
 */
export function writtenOn(draft, on) {
  return sameDiff(draftDiff(draft, on), on)
}

/**
 * The drafts written on the diff `on`, the ones written on an earlier diff, of another commit or
 * another base, and the ones moved into the review's summary, which go out as text in its body.
 * Without a diff to compare with, every draft not in the summary is current.
 * @param {ReadonlyArray<PendingComment>} pending
 * @param {Diff} [on]
 */
export function draftsByCommit(pending, on) {
  const inline = pending.filter(p => p.inSummary !== true)
  return {
    current: on === undefined ? inline : inline.filter(p => writtenOn(p, on)),
    earlier: on === undefined ? [] : inline.filter(p => !writtenOn(p, on)),
    summary: pending.filter(p => p.inSummary === true),
  }
}

/**
 * Whether the stored review marks were made on this canvas diff. Marks of an older tool version
 * name no merge base, and count for the canvas's diff, whichever it is.
 * @param {Pick<PrState, 'reviewedCanvasSha' | 'reviewedMergeBaseSha'>} state
 * @param {Diff} canvas
 */
export function marksOn(state, canvas) {
  return (
    state.reviewedCanvasSha !== undefined &&
    sameDiff(
      { headSha: state.reviewedCanvasSha, mergeBaseSha: state.reviewedMergeBaseSha ?? canvas.mergeBaseSha },
      canvas
    )
  )
}

/**
 * Whether two entries describe the same change to one file: same path, status, prior path, and
 * byte-identical patch, plus matching blob ids when either side is a binary file. A binary file
 * has an empty patch, so its `index` blob ids are what tell two versions apart; a binary entry
 * whose ids were not kept (such as one cached by an older version) cannot be proved identical and
 * never matches.
 * @param {ChangeFile} a
 * @param {string | undefined} aPatch
 * @param {ChangeFile} b
 * @param {string | undefined} bPatch
 */
export function sameFileChange(a, aPatch, b, bPatch) {
  if (a.path !== b.path || a.status !== b.status || a.oldPath !== b.oldPath || aPatch !== bPatch) {
    return false
  }
  if (a.status === 'binary' || a.blobIds !== undefined || b.blobIds !== undefined) {
    return a.blobIds !== undefined && a.blobIds === b.blobIds
  }
  return true
}

/**
 * Whether two diffs change the same code: the same files by path, each with the same patch body
 * (and for binary files, the same blob ids). The path is compared, not the key its patch is kept
 * under: two paths can share a key (`a-b.ts` and `a_b.ts`), so a file renamed from one to the
 * other would pass for the same file.
 * @param {Change} a
 * @param {Change} b
 */
export function samePatches(a, b) {
  return (
    a.files.length === b.files.length &&
    a.files.every((file, i) => {
      const other = b.files[i]
      return other !== undefined && sameFileChange(file, a.patches[file.key], other, b.patches[other.key])
    })
  )
}

/**
 * Whether one file has the same change in both diffs, by `sameFileChange`: then a line of it names
 * the same code in each.
 * @param {Change} a
 * @param {Change} b
 * @param {string} path
 */
export function samePatchAt(a, b, path) {
  const before = a.files.find(f => f.path === path)
  const now = b.files.find(f => f.path === path)
  const patch = before === undefined ? undefined : a.patches[before.key]
  return (
    before !== undefined &&
    now !== undefined &&
    patch !== undefined &&
    sameFileChange(before, patch, now, b.patches[now.key])
  )
}

/**
 * Whether a canvas of the diff `canvas` explains the head's diff `head` by being identical to it.
 * Two empty diffs are equal by having nothing to compare, which is no evidence that the canvas
 * explains the head; an empty change set has nothing to review either way, so the strict reading
 * costs the reviewer nothing.
 * @param {Change} canvas
 * @param {Change} head
 */
export function explainsHead(canvas, head) {
  return head.files.length > 0 && samePatches(canvas, head)
}
