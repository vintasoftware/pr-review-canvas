// What a coverage report says about each file, the same whatever format it came in. Each parser
// fills this model; the rest of the pipeline (paths, merge, freshness, classify) reads only it.
// It never leaves publish: `coverage.json` (src/contract/coverage.ts) is what gets stored.
import type { CoverageTool } from '../contract/coverage.js'

/** One executable line: how often it ran, and which tests ran it when the report says. */
export interface ReportLine {
  /** Times the line ran; null when the report only says whether it ran (coverage.py). */
  hits: number | null
  /** Test names, cleaned of runner suffixes. Absent when the report names no tests. */
  tests?: Set<string>
}

/** The branches that start on one line: how many ran out of how many there are. */
export interface ReportBranches {
  taken: number
  total: number
}

/** A function or class whose extent the report gives, and how much of its body ran. */
export interface ReportRegion {
  kind: 'function' | 'class'
  /** The header line: the `def`, `function` or `class` line the square goes on. */
  start: number
  end: number
  /** Executable lines in the region that ran, out of all its executable lines. */
  ran: number
  total: number
}

export interface ReportFile {
  /** The path as the report wrote it; paths.ts makes it repo-relative. */
  path: string
  lines: Map<number, ReportLine>
  branches: Map<number, ReportBranches>
  regions: ReportRegion[]
}

export interface ParsedReport {
  tool: CoverageTool
  files: ReportFile[]
  /** Folders a Cobertura report says its file names are relative to, in its order. */
  sources: string[]
}

/**
 * Why a report that was read is not used: `unsafe-xml` for XML that declares entities or a document
 * type of its own, `malformed` for content its parser cannot read.
 */
export type ParseSkipReason = 'unsafe-xml' | 'malformed'

export type ParseResult = ParsedReport | { skip: ParseSkipReason }
