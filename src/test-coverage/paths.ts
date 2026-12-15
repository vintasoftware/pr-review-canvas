// Turning the file paths a report wrote into the repo-relative paths of the canvas's changed files.
// Tools write them in many ways: absolute (Jest's LCOV), relative to where the tests ran (Vitest,
// coverage.py: usually the folder holding the report or one above it, as in
// `frontend/coverage/lcov.info` naming `src/a.ts`), or relative to a Cobertura `<source>` folder
// (coverlet, PHPUnit), with `\` on Windows. Each way is tried in turn, nearest folder first. A path
// is only ever taken when it names a changed file exactly, which is also what keeps a path that
// leaves the repository (`../x`, another machine's `/ci/build/x`, `C:\x`) from being taken.
import path from 'node:path'
import type { ParsedReport, ReportFile } from './model.js'

function slashes(value: string): string {
  return value.replace(/\\/g, '/')
}

/** The repo-relative form of an absolute path under one of the repository's roots ('' = a root). */
function underRoot(value: string, roots: readonly string[]): string | null {
  const normal = path.posix.normalize(value)
  for (const root of roots) {
    const prefix = path.posix.normalize(slashes(root)).replace(/\/$/, '')
    if (normal === prefix) {
      return ''
    }
    if (normal.startsWith(`${prefix}/`)) {
      return normal.slice(prefix.length + 1)
    }
  }
  return null
}

/** The repo-relative folder ('' = the root) a Cobertura `<source>` names. */
function sourceFolder(source: string, reportFolder: string, roots: readonly string[]): string | null {
  return source.startsWith('/') ? underRoot(source, roots) : path.posix.join(reportFolder, source)
}

/** A repo-relative folder and the folders above it, nearest first, the root left out. */
function ancestors(folder: string): string[] {
  const segments = folder === '.' ? [] : folder.split('/')
  return segments.map((_, i) => segments.slice(0, segments.length - i).join('/'))
}

/** The paths a report's file path may stand for, most likely first. */
function candidates(
  filePath: string,
  reportFolder: string,
  sources: string[],
  roots: readonly string[]
): string[] {
  const value = slashes(filePath)
  if (value.startsWith('/')) {
    const relative = underRoot(value, roots)
    return relative === null ? [] : [relative]
  }
  const bases = [
    ...ancestors(reportFolder),
    ...sources.map(source => sourceFolder(source, reportFolder, roots)),
    '',
  ]
  return bases.filter(base => base !== null).map(base => path.posix.join(base, value))
}

/**
 * The report's files that are changed files of the canvas, each under its repo-relative path.
 * `reportPath` is the report's own repo-relative path; `roots` are the repository root as given
 * and as resolved through symlinks, since a tool may write either.
 */
export function resolveReportPaths(
  report: ParsedReport,
  reportPath: string,
  roots: readonly string[],
  changed: ReadonlySet<string>
): ReportFile[] {
  const reportFolder = path.posix.dirname(reportPath)
  const sources = report.sources.map(slashes)
  const files: ReportFile[] = []
  for (const file of report.files) {
    const match = candidates(file.path, reportFolder, sources, roots).find(candidate =>
      changed.has(candidate)
    )
    if (match !== undefined) {
      files.push({ ...file, path: match })
    }
  }
  return files
}
