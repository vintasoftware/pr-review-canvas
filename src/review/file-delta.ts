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
 * therefore name different files in two diffs; the path cannot.
 */
export function fileDelta(basis: Derived, head: Derived): FileDelta {
  const byPath = (d: Derived) => new Map(d.files.map(f => [f.path, f]))
  const basisFiles = byPath(basis)
  const headFiles = byPath(head)
  const delta: FileDelta = { unchanged: [], changed: [], added: [], removed: [] }
  for (const [path, headFile] of headFiles) {
    const basisFile = basisFiles.get(path)
    if (basisFile === undefined) {
      delta.added.push(path)
    } else if (
      sameFileChange(basisFile, basis.patches[basisFile.key], headFile, head.patches[headFile.key])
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
