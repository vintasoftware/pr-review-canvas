// Turning the classified lines of each changed file into `coverage.json`, column by column (see
// src/contract/coverage.ts for the layout), and keeping the result under COVERAGE_MAX_BYTES.
import {
  COVERAGE_FORMAT_VERSION,
  COVERAGE_MAX_BYTES,
  COVERAGE_MAX_TESTS_PER_SET,
  coverageJsonBytes,
  type CanvasCoverage,
  type CoverageTool,
  type FileCoverage,
} from '../contract/coverage.js'
import type { ClassifiedLine } from './classify.js'

/** The longest test name `coverage.json` stores; a longer one is counted in `more` instead. */
const MAX_TEST_NAME = 1000

export type CoverageSource = 'report' | 'carried'

export type FileInput =
  | { source: CoverageSource; status: 'stale' }
  | { source: CoverageSource; status: 'ok'; lines: readonly ClassifiedLine[] }

export interface CoverageInput {
  collectedAt: string
  tools: CoverageTool[]
  reports: string[]
  /** Keyed by repo-relative path. */
  files: ReadonlyMap<string, FileInput>
}

interface TestSet {
  ids: number[]
  more?: number
}

/** The names a line can store, sorted, and how many it had to leave out for being too long. */
function storableNames(tests: ReadonlySet<string>): { names: string[]; tooLong: number } {
  const names = [...tests].filter(name => name.length > 0 && name.length <= MAX_TEST_NAME).sort()
  return { names, tooLong: tests.size - names.length }
}

/** Collects test names, in the order lines first name them, and the shared lists of them. */
class TestDictionary {
  readonly tests: string[] = []
  readonly sets: TestSet[] = []
  private readonly testIds = new Map<string, number>()
  private readonly setIds = new Map<string, number>()

  constructor(names: Iterable<string>) {
    for (const name of new Set(names)) {
      this.testIds.set(name, this.tests.length)
      this.tests.push(name)
    }
  }

  /** The index of the set for a line's tests, or -1 when the line names none it can store. */
  setFor(tests: ReadonlySet<string> = new Set(), unnamed = 0): number {
    const { names, tooLong } = storableNames(tests)
    const ids = names.slice(0, COVERAGE_MAX_TESTS_PER_SET).map(name => this.testIds.get(name)!)
    const more = names.length - ids.length + tooLong + unnamed
    if (ids.length === 0) {
      return -1
    }
    const key = `${ids.join(',')}+${more}`
    let id = this.setIds.get(key)
    if (id === undefined) {
      id = this.sets.length
      this.setIds.set(key, id)
      this.sets.push(more > 0 ? { ids, more } : { ids })
    }
    return id
  }
}

function encodeLines(
  source: CoverageSource,
  lines: readonly ClassifiedLine[],
  dictionary: TestDictionary
): FileCoverage {
  const sorted = [...lines].sort((a, b) => a.line - b.line)
  const steps = sorted.map((entry, i) => (i === 0 ? entry.line : entry.line - sorted[i - 1]!.line))
  const partial: Record<string, string> = {}
  sorted.forEach((entry, i) => {
    if (entry.partial !== undefined) {
      partial[i] = entry.partial
    }
  })
  const sets = sorted.map(entry => dictionary.setFor(entry.tests, entry.more))
  return {
    source,
    status: 'ok',
    lines: steps,
    states: sorted.map(entry => entry.state).join(''),
    hits: sorted.map(entry => entry.hits ?? -1),
    ...(Object.keys(partial).length > 0 ? { partial } : {}),
    ...(sets.some(set => set >= 0) ? { sets } : {}),
  }
}

/** A copy without test names, for when they make the index too big to store or share. */
export function trimTests(coverage: CanvasCoverage): CanvasCoverage {
  const { tests: _tests, testSets: _testSets, files, ...rest } = coverage
  const trimmedFiles: CanvasCoverage['files'] = {}
  for (const [path, file] of Object.entries(files)) {
    if (file.status === 'ok') {
      const { sets: _sets, ...kept } = file
      trimmedFiles[path] = kept
    } else {
      trimmedFiles[path] = file
    }
  }
  return { ...rest, files: trimmedFiles, trimmed: 'tests' }
}

/**
 * `coverage.json` for the files given, or null when it would weigh more than COVERAGE_MAX_BYTES
 * even without test names. A file whose added lines the report does not count gets no entry.
 */
export function encodeCoverage(input: CoverageInput): CanvasCoverage | null {
  const paths = [...input.files.keys()].sort()
  const names: string[] = []
  for (const file of input.files.values()) {
    if (file.status === 'ok') {
      for (const line of file.lines) {
        names.push(...storableNames(line.tests ?? new Set()).names.slice(0, COVERAGE_MAX_TESTS_PER_SET))
      }
    }
  }
  const dictionary = new TestDictionary(names)
  const files: CanvasCoverage['files'] = {}
  for (const path of paths) {
    const file = input.files.get(path)!
    if (file.status === 'stale') {
      files[path] = { source: file.source, status: 'stale' }
    } else if (file.lines.length > 0) {
      files[path] = encodeLines(file.source, file.lines, dictionary)
    }
  }
  const coverage: CanvasCoverage = {
    version: COVERAGE_FORMAT_VERSION,
    collectedAt: input.collectedAt,
    tools: input.tools,
    reports: input.reports,
    ...(dictionary.sets.length > 0 ? { tests: dictionary.tests, testSets: dictionary.sets } : {}),
    files,
  }
  if (coverageJsonBytes(coverage) <= COVERAGE_MAX_BYTES) {
    return coverage
  }
  const trimmed = trimTests(coverage)
  return coverageJsonBytes(trimmed) <= COVERAGE_MAX_BYTES ? trimmed : null
}
