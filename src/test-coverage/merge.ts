// Joining the reports of one publish per file. A monorepo has a report per stack, and a project may
// keep unit and integration reports apart: a line covered by either is covered.
import type { ReportBranches, ReportFile, ReportLine, ReportRegion } from './model.js'

function mergeLine(a: ReportLine, b: ReportLine): ReportLine {
  // A count beats "ran, count unknown" (null): it says as much and more.
  const hits = a.hits === null ? b.hits : b.hits === null ? a.hits : Math.max(a.hits, b.hits)
  const tests =
    a.tests === undefined ? b.tests : b.tests === undefined ? a.tests : new Set([...a.tests, ...b.tests])
  return tests === undefined ? { hits } : { hits, tests }
}

function mergeBranches(a: ReportBranches, b: ReportBranches): ReportBranches {
  return { taken: Math.max(a.taken, b.taken), total: Math.max(a.total, b.total) }
}

/**
 * The same region from two reports keeps the fuller count. It is not recounted from the merged
 * lines: a coverage.py region counts only its body, and the header line, which runs on import, would
 * make an uncalled function look partly covered.
 */
function fuller(a: ReportRegion, b: ReportRegion): ReportRegion {
  return b.total > a.total || (b.total === a.total && b.ran > a.ran) ? b : a
}

function mergeFile(a: ReportFile, b: ReportFile): ReportFile {
  const lines = new Map(a.lines)
  for (const [line, data] of b.lines) {
    const known = lines.get(line)
    lines.set(line, known === undefined ? data : mergeLine(known, data))
  }
  const branches = new Map(a.branches)
  for (const [line, data] of b.branches) {
    const known = branches.get(line)
    branches.set(line, known === undefined ? data : mergeBranches(known, data))
  }
  const regions = new Map(a.regions.map(region => [`${region.kind}:${region.start}-${region.end}`, region]))
  for (const region of b.regions) {
    const key = `${region.kind}:${region.start}-${region.end}`
    const known = regions.get(key)
    regions.set(key, known === undefined ? region : fuller(known, region))
  }
  return {
    path: a.path,
    lines: new Map([...lines].sort((x, y) => x[0] - y[0])),
    branches: new Map([...branches].sort((x, y) => x[0] - y[0])),
    regions: [...regions.values()].sort((x, y) => x.start - y.start || x.end - y.end),
  }
}

/** One file per path, in path order, from the files of every report. */
export function mergeReports(files: ReportFile[]): ReportFile[] {
  const byPath = new Map<string, ReportFile>()
  for (const file of files) {
    const known = byPath.get(file.path)
    byPath.set(file.path, known === undefined ? file : mergeFile(known, file))
  }
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
