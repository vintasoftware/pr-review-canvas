// Reading one coverage report file: its size is checked before a byte is read, and its format is
// told from its content, since projects name report files as they like. A problem is a reason to
// skip the report, never an error: coverage must not stop a canvas from being published.
import { readFile, stat } from 'node:fs/promises'
import type { CoverageTool } from '../contract/coverage.js'

/** The largest report publish reads. A real report of a large monorepo is a few megabytes. */
export const REPORT_MAX_BYTES = 50 * 1024 * 1024

export type ReportSkipReason = 'unreadable' | 'too-large' | 'empty' | 'unknown-format'

export type ReadReportResult = { format: CoverageTool; text: string } | { skip: ReportSkipReason }

/** How much of the start of a report the format is told from. */
const HEAD_CHARS = 4096

/**
 * The format of a report's text: LCOV starts with a `TN:` or `SF:` record, Cobertura is XML whose
 * root is `<coverage>`, coverage.py JSON is an object that starts with its `meta` block.
 */
export function detectFormat(text: string): CoverageTool | null {
  // trimStart also drops a byte order mark, which JavaScript counts as white space.
  const head = text.slice(0, HEAD_CHARS).trimStart()
  if (/^(TN|SF):/.test(head)) {
    return 'lcov'
  }
  if (head.startsWith('<') && /<coverage[\s>]/.test(head)) {
    return 'cobertura'
  }
  if (/^\{\s*"meta"\s*:\s*\{[^}]*"format"\s*:/.test(head)) {
    return 'coverage.py'
  }
  return null
}

export async function readReport(file: string): Promise<ReadReportResult> {
  let text: string
  try {
    // A folder passes this check, and then readFile refuses it.
    if ((await stat(file)).size > REPORT_MAX_BYTES) {
      return { skip: 'too-large' }
    }
    text = await readFile(file, 'utf8')
  } catch {
    return { skip: 'unreadable' }
  }
  if (text.trim().length === 0) {
    return { skip: 'empty' }
  }
  const format = detectFormat(text)
  return format === null ? { skip: 'unknown-format' } : { format, text }
}
