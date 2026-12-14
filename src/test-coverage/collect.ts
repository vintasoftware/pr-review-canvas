// What `publish` runs to give a canvas its coverage: find the reports in the checkout, read and parse
// them, map their paths to the changed files, keep per report only the files it still describes,
// merge, classify the added lines, carry what the basis canvas measured, and encode. It never runs a
// test or anything a report names, and it never throws: coverage must not stop a canvas from being
// published, so every problem becomes a reason in the summary. The summary names report paths and
// counts only, never test names or line data.
import { realpath, stat } from 'node:fs/promises'
import type { CanvasCoverage, CoverageTool } from '../contract/coverage.js'
import type { FileEntry } from '../contract/review-artifact.js'
import type { SharedCoverage } from '../contract/self-review.js'
import type { Git } from '../git/git.js'
import type { CoverageConfig } from '../project-config.js'
import { type BasisCoverage, carryCoverage } from './carry.js'
import { addedLines, classifyLines, statementHeads } from './classify.js'
import { parseCobertura } from './cobertura.js'
import { parseCoveragePy } from './coveragepy.js'
import { discoverReports } from './discover.js'
import { encodeCoverage, type FileInput } from './encode.js'
import { isFresh } from './fresh.js'
import { parseLcov } from './lcov.js'
import { mergeReports } from './merge.js'
import type { ParseResult, ParseSkipReason, ReportFile } from './model.js'
import { resolveReportPaths } from './paths.js'
import { readReport, type ReportSkipReason } from './read-report.js'

export interface CollectInput {
  repoRoot: string
  headSha: string
  config: CoverageConfig
  /** The canvas's changed files. */
  files: readonly FileEntry[]
  /** Each changed file's patch, by file key. */
  patches: Readonly<Record<string, string>>
  /** The coverage of the canvas an incremental canvas was built on. */
  basis: BasisCoverage | null
  collectedAt: string
}

export type CoverageSummary =
  | {
      /** Files `coverage.json` has an entry for, stale ones included. */
      files: number
      stale: number
      carried: number
      tools: CoverageTool[]
      /** Set when every file is stale. */
      reason?: string
      /** Reports that could not be used, as `<path> (<why>)`. */
      skipped?: string[]
      /** How much of it the pull request comment carries, once publish shared the canvas. */
      shared?: SharedCoverage
    }
  | { files: 0; reason: string; skipped?: string[] }

export interface CollectResult {
  /** What to store as `coverage.json`; null to store none. */
  coverage: CanvasCoverage | null
  summary: CoverageSummary
}

const SKIP_WORDS: Record<ReportSkipReason | ParseSkipReason, string> = {
  unreadable: 'unreadable',
  'too-large': 'over 50 MB',
  empty: 'empty',
  'unknown-format': 'not a format pr-review reads',
  'unsafe-xml': 'XML with a document type or entities',
  malformed: 'could not be parsed',
}

function parse(tool: CoverageTool, text: string): ParseResult {
  if (tool === 'lcov') {
    return parseLcov(text)
  }
  return tool === 'cobertura' ? parseCobertura(text) : parseCoveragePy(text)
}

/** One report's files that are changed files of the canvas, with their repo-relative paths. */
interface ReportReading {
  path: string
  tool: CoverageTool
  mtimeMs: number
  files: ReportFile[]
}

async function readReports(input: CollectInput, changed: ReadonlySet<string>) {
  const reports = await discoverReports(input.repoRoot, input.config)
  const roots = reports.length === 0 ? [] : [input.repoRoot, await realpath(input.repoRoot)]
  const readings: ReportReading[] = []
  const skipped: string[] = []
  for (const report of reports) {
    const read = await readReport(report.file)
    const parsed = 'skip' in read ? read : parse(read.format, read.text)
    if ('skip' in parsed) {
      skipped.push(`${report.path} (${SKIP_WORDS[parsed.skip]})`)
      continue
    }
    const { mtimeMs } = await stat(report.file)
    readings.push({
      path: report.path,
      tool: parsed.tool,
      mtimeMs,
      files: resolveReportPaths(parsed, report.path, roots, changed),
    })
  }
  return { found: reports.length, readings, skipped }
}

async function measure(git: Git, input: CollectInput, readings: readonly ReportReading[]) {
  const fresh: ReportFile[] = []
  const listed = new Set<string>()
  const used = new Set<ReportReading>()
  for (const reading of readings) {
    for (const file of reading.files) {
      listed.add(file.path)
      if (await isFresh(git, input.repoRoot, input.headSha, file.path, reading.mtimeMs)) {
        fresh.push(file)
        used.add(reading)
      }
    }
  }
  const keys = new Map(input.files.map(file => [file.path, file.key]))
  const measured = new Map<string, FileInput>()
  for (const path of listed) {
    measured.set(path, { source: 'report', status: 'stale' })
  }
  for (const file of mergeReports(fresh)) {
    const patch = input.patches[keys.get(file.path)!] ?? ''
    const lines = classifyLines(file, addedLines(patch), statementHeads(patch, file.path))
    measured.set(file.path, { source: 'report', status: 'ok', lines })
  }
  return { measured, used: [...used] }
}

function summarize(coverage: CanvasCoverage): CoverageSummary {
  const files = Object.values(coverage.files)
  const stale = files.filter(file => file.status === 'stale').length
  return {
    files: files.length,
    stale,
    carried: files.filter(file => file.source === 'carried').length,
    tools: coverage.tools,
    ...(stale === files.length ? { reason: 'every file is stale' } : {}),
  }
}

async function run(git: Git, input: CollectInput): Promise<CollectResult> {
  if (!input.config.enabled) {
    return { coverage: null, summary: { files: 0, reason: 'disabled' } }
  }
  // A deleted file has no new side, so no line of it can get a square.
  const changed = input.files.filter(file => file.status !== 'deleted').map(file => file.path)
  const { found, readings, skipped } = await readReports(input, new Set(changed))
  const { measured, used } = await measure(git, input, readings)
  const files = await carryCoverage(git, input.headSha, input.basis, changed, measured)
  const withSkipped = skipped.length > 0 ? { skipped } : {}
  const coverage = encodeCoverage({
    collectedAt: input.collectedAt,
    tools: [...new Set(used.map(reading => reading.tool))].sort(),
    reports: used.map(reading => reading.path),
    files,
  })
  if (coverage === null) {
    return {
      coverage: null,
      summary: { files: 0, reason: 'coverage.json would be over 512 KB', ...withSkipped },
    }
  }
  if (Object.keys(coverage.files).length > 0) {
    return { coverage, summary: { ...summarize(coverage), ...withSkipped } }
  }
  const reason =
    found === 0
      ? 'no report found'
      : skipped.length === found
        ? 'every report was skipped'
        : measured.size > 0
          ? 'no added line the reports count'
          : 'no changed file in any report'
  return { coverage: null, summary: { files: 0, reason, ...withSkipped } }
}

/** The one line `publish` prints about coverage: counts, tools, reasons and report paths. */
const SHARED_WORDS: Record<SharedCoverage, string> = {
  full: '',
  trimmed: '; shared without test names to fit the comment size limit',
  dropped: "; not shared: it didn't fit the comment size limit",
}

export function describeCoverage(summary: CoverageSummary): string {
  const skipped = summary.skipped === undefined ? '' : `; skipped ${summary.skipped.join(', ')}`
  if (!('tools' in summary)) {
    return `coverage: none (${summary.reason})${skipped}`
  }
  const from = summary.tools.length > 0 ? ` from ${summary.tools.join(', ')}` : ''
  const counts = [
    summary.stale > 0 ? `${summary.stale} stale` : '',
    summary.carried > 0 ? `${summary.carried} carried` : '',
  ].filter(Boolean)
  const detail = counts.length > 0 ? ` (${counts.join(', ')})` : ''
  const reason = summary.reason === undefined ? '' : `; ${summary.reason}`
  const shared = summary.shared === undefined ? '' : SHARED_WORDS[summary.shared]
  return `coverage: ${summary.files} file${summary.files === 1 ? '' : 's'}${from}${detail}${reason}${shared}${skipped}`
}

/** Never throws: an unexpected error is a reason naming its kind, not its message. */
export async function collectCoverage(git: Git, input: CollectInput): Promise<CollectResult> {
  try {
    return await run(git, input)
  } catch (err) {
    // A message could quote a report's content; the kind and the system error code cannot.
    const code = err instanceof Error && 'code' in err && typeof err.code === 'string' ? ` ${err.code}` : ''
    const kind = err instanceof Error ? err.name : 'error'
    return { coverage: null, summary: { files: 0, reason: `unexpected error (${kind}${code})` } }
  }
}
