// Which files a head changes relative to an earlier diff, file by file. Incremental generation
// (incremental.ts) splits a basis canvas by it, and review marks follow a canvas by it
// (carry-marks.ts), in the local app and in the viewer alike.
import type { FileDelta } from '../contract/generation-context.js'
import { sameFileChange } from '../../static/js/diff-identity.js'
import type { Derived } from '../store/derived-store.js'

/**
 * Which files the head changes relative to the basis canvas's diff. A file is unchanged only when
 * its whole patch is byte-identical: line numbers, context, and all (and for binary files, the
 * same blob ids). Anything less would let a fold or an annotation of the basis land on a line it
 * was never written for, or carry a layer over a replaced binary file. Renames arrive as a
 * removal and an addition, since a file's key follows its path.
 *
 * The two sides are matched by path, and each side's patch is read through its own key. A key is
 * the sanitized path, and two paths can sanitize to the same key (`a-b.ts` and `a_b.ts`), which
 * `uniqueKey` then separates by the order the files appear in that one diff. The same key can
 * therefore name different files in two diffs; the path cannot. One path can have two entries in a
 * diff, since git lists a file replaced by a symbolic link as deleted and as added. It is unchanged
 * only when both are.
 */
export function fileDelta(basis: Derived, head: Derived): FileDelta {
  const byPath = (d: Derived) => Map.groupBy(d.files, f => f.path)
  const basisFiles = byPath(basis)
  const headFiles = byPath(head)
  const delta: FileDelta = { unchanged: [], changed: [], added: [], removed: [] }
  for (const [path, now] of headFiles) {
    const before = basisFiles.get(path)
    if (before === undefined) {
      delta.added.push(path)
    } else if (
      before.length === now.length &&
      now.every(f => before.some(b => sameFileChange(b, basis.patches[b.key], f, head.patches[f.key])))
    ) {
      delta.unchanged.push(path)
    } else {
      delta.changed.push(path)
    }
  }
  for (const path of basisFiles.keys()) {
    if (!headFiles.has(path)) {
      delta.removed.push(path)
    }
  }
  for (const list of Object.values(delta)) {
    list.sort()
  }
  return delta
}
