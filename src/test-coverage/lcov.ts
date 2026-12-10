// LCOV tracefiles (`lcov.info`), as Jest, Vitest, c8, nyc, gcov/lcov, cargo-llvm-cov and many
// other tools write them. The format, from lcov's geninfo manual: each file is a section from
// `SF:` (or `KF:`) to `end_of_record`, holding `DA:<line>,<hits>` per executable line,
// `BRDA:<line>,<flags><block>,<branch>,<taken>` per branch, and function records: `FNL:<i>,<start>[,<end>]`
// since lcov 2.2, `FN:<start>[,<end>],<name>` before. A file may come back in several sections
// (one per test case); its counts add up. A record that does not read is skipped.
import type { ParsedReport, ReportFile } from './model.js'

const COUNT = /^\d+$/
/** A block field: optional flags (`e` exception, `f` fallthrough, `U` unreachable), then the block. */
const BLOCK = /^([efU]*)(\d+)(\^\d+)?$/

interface FileAccumulator {
  hits: Map<number, number>
  /** Per line, the times each branch was taken, keyed by block and branch. */
  branches: Map<number, Map<string, number>>
  /** Function extents, keyed `start-end` so a function named in two sections counts once. */
  extents: Map<string, { start: number; end: number }>
}

function lineNumber(field: string | undefined): number | null {
  if (field === undefined || !COUNT.test(field)) {
    return null
  }
  const line = Number(field)
  return line >= 1 ? line : null
}

function addExtent(acc: FileAccumulator, start: number | null, endField: string | undefined): void {
  // An end before the start holds no line, so toReportFile drops it with the empty extents.
  const end = lineNumber(endField)
  if (start !== null && end !== null) {
    acc.extents.set(`${start}-${end}`, { start, end })
  }
}

function readRecord(acc: FileAccumulator, tag: string, value: string): void {
  const parts = value.split(',')
  switch (tag) {
    case 'DA': {
      const line = lineNumber(parts[0])
      const hits = parts[1]
      if (line !== null && hits !== undefined && /^-?\d+$/.test(hits)) {
        acc.hits.set(line, (acc.hits.get(line) ?? 0) + Math.max(0, Number(hits)))
      }
      return
    }
    case 'BRDA': {
      const line = lineNumber(parts[0])
      const block = BLOCK.exec(parts[1] ?? '')
      const taken = parts.at(-1)
      if (line === null || block === null || parts.length < 4 || taken === undefined) {
        return
      }
      if (taken !== '-' && !COUNT.test(taken)) {
        return
      }
      if (block[1]!.includes('U')) {
        // An unreachable branch can never be covered, so it does not count against the line.
        return
      }
      const key = `${block[2]}|${parts.slice(2, -1).join(',')}`
      const onLine = acc.branches.get(line) ?? new Map<string, number>()
      onLine.set(key, (onLine.get(key) ?? 0) + (taken === '-' ? 0 : Number(taken)))
      acc.branches.set(line, onLine)
      return
    }
    case 'FNL':
      addExtent(acc, lineNumber(parts[1]), parts[2])
      return
    case 'FN':
      // `FN:<start>,<end>,<name>` or `FN:<start>,<name>`: a function name is never all digits,
      // so a numeric second field is the end line.
      addExtent(acc, lineNumber(parts[0]), parts[1])
      return
  }
}

function toReportFile(path: string, acc: FileAccumulator): ReportFile {
  const file: ReportFile = { path, lines: new Map(), branches: new Map(), regions: [] }
  for (const [line, hits] of [...acc.hits].sort((a, b) => a[0] - b[0])) {
    file.lines.set(line, { hits })
  }
  for (const [line, taken] of [...acc.branches].sort((a, b) => a[0] - b[0])) {
    file.branches.set(line, { taken: [...taken.values()].filter(n => n > 0).length, total: taken.size })
  }
  for (const { start, end } of [...acc.extents.values()].sort((a, b) => a.start - b.start)) {
    const inside = [...acc.hits].filter(([line]) => line >= start && line <= end)
    if (inside.length > 0) {
      const ran = inside.filter(([, hits]) => hits > 0).length
      file.regions.push({ kind: 'function', start, end, ran, total: inside.length })
    }
  }
  return file
}

export function parseLcov(text: string): ParsedReport {
  const files = new Map<string, FileAccumulator>()
  let current: FileAccumulator | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === 'end_of_record') {
      current = null
      continue
    }
    const colon = line.indexOf(':')
    if (colon < 0) {
      continue
    }
    const tag = line.slice(0, colon)
    const value = line.slice(colon + 1)
    if (tag === 'SF' || tag === 'KF') {
      current = files.get(value) ?? { hits: new Map(), branches: new Map(), extents: new Map() }
      files.set(value, current)
    } else if (current !== null) {
      readRecord(current, tag, value)
    }
  }
  return {
    tool: 'lcov',
    sources: [],
    files: [...files].filter(([, acc]) => acc.hits.size > 0).map(([path, acc]) => toReportFile(path, acc)),
  }
}
