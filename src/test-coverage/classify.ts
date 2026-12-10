// Deciding the square of each added line: what the canvas shows is the change, so only lines the
// patch adds are judged, and only those the report counts as executable (a blank line, a comment or
// an excluded line gets no square). A deleted line no longer exists and a context line is not the
// change, so neither is ever judged.
import { splitHunks } from '../git/patch-lines.js'
import type { CoverageState } from '../contract/coverage.js'
import type { ReportFile } from './model.js'

export interface ClassifiedLine {
  /** New-side line number. */
  line: number
  state: CoverageState
  /** Times the line ran; null when the report says only that it ran. */
  hits: number | null
  /** Why a line is partly covered: `bX/Y` branches ran, or `fX/Y` lines of the region it heads. */
  partial?: string
  tests?: Set<string>
  /** Tests known to have run the line only by count: a carried line's `+N more`. */
  more?: number
}

/** The new-side line numbers a patch adds, in order. */
export function addedLines(patch: string): number[] {
  const added: number[] = []
  for (const hunk of splitHunks(patch)) {
    let line = hunk.newStart
    for (const text of hunk.lines) {
      if (text.startsWith('+')) {
        added.push(line)
      }
      // A deleted line takes no new-side number; `\ No newline at end of file` is not a line.
      if (text.startsWith('+') || text.startsWith(' ')) {
        line += 1
      }
    }
  }
  return added
}

function partialDetail(file: ReportFile, line: number): string | undefined {
  const branches = file.branches.get(line)
  if (branches !== undefined && branches.taken < branches.total) {
    return `b${branches.taken}/${branches.total}`
  }
  const region = file.regions.find(r => r.start === line && r.ran < r.total)
  return region === undefined ? undefined : `f${region.ran}/${region.total}`
}

export function classifyLines(file: ReportFile, added: readonly number[]): ClassifiedLine[] {
  const classified: ClassifiedLine[] = []
  for (const line of added) {
    const data = file.lines.get(line)
    if (data === undefined) {
      continue
    }
    const tests = data.tests === undefined ? {} : { tests: data.tests }
    if (data.hits === 0) {
      classified.push({ line, state: 'u', hits: 0, ...tests })
      continue
    }
    const partial = partialDetail(file, line)
    classified.push(
      partial === undefined
        ? { line, state: 'c', hits: data.hits, ...tests }
        : { line, state: 'p', hits: data.hits, partial, ...tests }
    )
  }
  return classified
}
