// coverage.py JSON reports (`coverage json`, pytest-cov `--cov-report=json`). Each file lists the
// lines that ran (`executed_lines`) and did not (`missing_lines`), without counts, and branches as
// `[from, to]` line pairs. Since coverage.py 7.6 a file also has `functions` and `classes`, keyed by
// name, `""` holding the code outside them; since 7.13.1 each gives its header line as `start_line`.
// With `--show-contexts` a file maps each line to the contexts that ran it: with pytest-cov's
// `--cov-context=test`, `<test id>|run`, `|setup` or `|teardown`, and `""` for code run on import.
import type { ParseResult, ReportBranches, ReportFile, ReportLine, ReportRegion } from './model.js'

/** The pytest-cov phase a context names after the test id. */
const PHASE = /\|(?:run|setup|teardown)$/

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function field(node: unknown, key: string): unknown {
  return isObject(node) && Object.hasOwn(node, key) ? node[key] : undefined
}

function lineList(node: unknown, key: string): number[] {
  const value = field(node, key)
  return Array.isArray(value)
    ? value.filter((line): line is number => Number.isInteger(line) && line >= 1)
    : []
}

/** Branches as `from` line → taken and total, from coverage.py's `[from, to]` pairs. */
function readBranches(entry: unknown): Map<number, ReportBranches> {
  const branches = new Map<number, ReportBranches>()
  for (const [key, ran] of [
    ['executed_branches', true],
    ['missing_branches', false],
  ] as const) {
    const pairs = field(entry, key)
    for (const pair of Array.isArray(pairs) ? pairs : []) {
      // `to` is negative when the branch leaves the function.
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isInteger) || pair[0] < 1) {
        continue
      }
      const counts = branches.get(pair[0]) ?? { taken: 0, total: 0 }
      branches.set(pair[0], { taken: counts.taken + (ran ? 1 : 0), total: counts.total + 1 })
    }
  }
  return new Map([...branches].sort((a, b) => a[0] - b[0]))
}

/** Test names for one line: phases cut, code run on import (`""`) left out, each name once. */
function testNames(contexts: unknown): Set<string> | undefined {
  if (!Array.isArray(contexts)) {
    return undefined
  }
  const names = new Set(
    contexts.filter((name): name is string => typeof name === 'string').map(name => name.replace(PHASE, ''))
  )
  names.delete('')
  return names.size > 0 ? names : undefined
}

function readRegions(entry: unknown, kind: ReportRegion['kind'], key: string): ReportRegion[] {
  const byName = field(entry, key)
  if (!isObject(byName)) {
    return []
  }
  const regions: ReportRegion[] = []
  for (const [name, region] of Object.entries(byName)) {
    const start = field(region, 'start_line')
    // `""` is the code outside every function or class. Before coverage.py 7.13.1 there is no
    // `start_line`, and the header line cannot be told from the body, so no region is made.
    if (name === '' || !Number.isInteger(start) || (start as number) < 1) {
      continue
    }
    const ran = lineList(region, 'executed_lines')
    const missed = lineList(region, 'missing_lines')
    if (ran.length + missed.length === 0) {
      continue
    }
    const end = Math.max(start as number, ...ran, ...missed, ...lineList(region, 'excluded_lines'))
    regions.push({ kind, start: start as number, end, ran: ran.length, total: ran.length + missed.length })
  }
  return regions
}

function readFile(path: string, entry: unknown): ReportFile {
  const contexts = field(entry, 'contexts')
  const lines = new Map<number, ReportLine>()
  for (const line of lineList(entry, 'executed_lines')) {
    const tests = testNames(field(contexts, String(line)))
    lines.set(line, tests === undefined ? { hits: null } : { hits: null, tests })
  }
  for (const line of lineList(entry, 'missing_lines')) {
    lines.set(line, { hits: 0 })
  }
  return {
    path,
    lines: new Map([...lines].sort((a, b) => a[0] - b[0])),
    branches: readBranches(entry),
    regions: [...readRegions(entry, 'class', 'classes'), ...readRegions(entry, 'function', 'functions')].sort(
      (a, b) => a.start - b.start
    ),
  }
}

export function parseCoveragePy(text: string): ParseResult {
  let report: unknown
  try {
    report = JSON.parse(text)
  } catch {
    return { skip: 'malformed' }
  }
  const files = field(report, 'files')
  if (!isObject(files)) {
    return { skip: 'malformed' }
  }
  return {
    tool: 'coverage.py',
    sources: [],
    files: Object.keys(files)
      .filter(path => path.length > 0)
      .map(path => readFile(path, files[path]))
      .filter(file => file.lines.size > 0),
  }
}
