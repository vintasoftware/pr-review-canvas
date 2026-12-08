// Coverage for an incremental canvas's files that today's reports do not list: the canvas it was
// built on measured them, and when a file is the same blob at both heads, what its tests ran is
// still true. Only files with no entry from today's reports are carried; a fresh report always wins.
import { decodeCoverage } from '../../static/js/coverage.js'
import type { CanvasCoverage } from '../contract/coverage.js'
import type { Git } from '../git/git.js'
import type { ClassifiedLine } from './classify.js'
import type { FileInput } from './encode.js'

export interface BasisCoverage {
  /** The head commit of the canvas this one was built on. */
  headSha: string
  coverage: CanvasCoverage
}

/** `measured` plus a carried entry for each changed file it lacks whose blob the basis shares. */
export async function carryCoverage(
  git: Pick<Git, 'blobId'>,
  headSha: string,
  basis: BasisCoverage | null,
  changed: readonly string[],
  measured: ReadonlyMap<string, FileInput>
): Promise<Map<string, FileInput>> {
  const files = new Map(measured)
  if (basis === null) {
    return files
  }
  const basisLines = decodeCoverage(basis.coverage)
  for (const path of changed) {
    const lines = basisLines.get(path)
    if (files.has(path) || lines === undefined) {
      continue
    }
    const now = await git.blobId(headSha, path)
    if (now === null || now !== (await git.blobId(basis.headSha, path))) {
      continue
    }
    const classified: ClassifiedLine[] = []
    for (const [line, entry] of lines) {
      classified.push({
        line,
        state: entry.state,
        hits: entry.hits,
        ...(entry.partial === undefined ? {} : { partial: entry.partial }),
        ...(entry.tests === undefined ? {} : { tests: new Set(entry.tests) }),
        ...(entry.more > 0 ? { more: entry.more } : {}),
      })
    }
    files.set(path, { source: 'carried', status: 'ok', lines: classified })
  }
  return files
}
