// Finding the coverage reports publish reads: the `coverage.reports` globs of the project config,
// or, when it sets none, the names test tools write by default, at the repository root and one
// folder down. Reports are usually git-ignored, so the files are looked for on disk, not in git.
// Every result must resolve inside the repository, symlinks included.
import type { Dirent } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { safeJoin } from '../git/materialize.js'
import type { CoverageConfig } from '../project-config.js'
import { matchesGlob } from '../review/glob.js'

/** Where test tools write a report by default, in the order they are looked for. */
export const DEFAULT_REPORTS = ['coverage/lcov.info', 'lcov.info', 'coverage.xml', 'coverage.json']

/** Folders a glob never searches: they hold dependencies or git's own data, not reports. */
const SKIPPED_FOLDERS = new Set(['.git', 'node_modules'])

/** The most folder entries the globs of one publish look at, so a huge checkout stays quick. */
export const DISCOVER_MAX_ENTRIES = 20_000

export interface DiscoveredReport {
  /** Repo-relative, with `/` separators. */
  path: string
  /** Absolute, as read from disk. */
  file: string
}

const WILDCARD = /[*?]/

function toRepoPath(repoRoot: string, file: string): string {
  return path.relative(repoRoot, file).split(path.sep).join('/')
}

/** The report at `rel`, when it is a file whose real location is inside the repository. */
async function reportAt(repoRoot: string, realRoot: string, rel: string): Promise<DiscoveredReport | null> {
  const file = safeJoin(repoRoot, rel)
  if (file === null) {
    return null
  }
  try {
    const real = await realpath(file)
    if (safeJoin(realRoot, real) === null || !(await stat(real)).isFile()) {
      return null
    }
  } catch {
    return null
  }
  return { path: toRepoPath(repoRoot, file), file }
}

/** Repo-relative paths under `start` that match `pattern`, looking at no more entries than `budget` allows. */
async function walk(
  repoRoot: string,
  start: string,
  pattern: string,
  budget: { left: number }
): Promise<string[]> {
  const found: string[] = []
  const folders = [start]
  while (folders.length > 0) {
    const folder = folders.shift()!
    let entries: Dirent[]
    try {
      entries = await readdir(folder, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (--budget.left < 0) {
        return found
      }
      const full = path.join(folder, entry.name)
      // A symlinked folder is not followed: it could lead out of the repository or round in a loop.
      if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) {
        folders.push(full)
      } else if (!entry.isDirectory() && matchesGlob(pattern, toRepoPath(repoRoot, full))) {
        found.push(toRepoPath(repoRoot, full))
      }
    }
  }
  return found
}

/** The literal folders a glob starts with, before its first wildcard segment. */
function globBase(pattern: string): string {
  const segments = pattern.split('/')
  const first = segments.findIndex(segment => WILDCARD.test(segment))
  return segments.slice(0, first).join('/')
}

async function fromGlobs(repoRoot: string, patterns: string[], maxEntries: number): Promise<string[]> {
  const budget = { left: maxEntries }
  const found: string[] = []
  for (const pattern of patterns) {
    if (!WILDCARD.test(pattern)) {
      found.push(pattern)
      continue
    }
    const base = globBase(pattern)
    const start = base === '' ? repoRoot : safeJoin(repoRoot, base)
    if (start !== null) {
      found.push(...(await walk(repoRoot, start, pattern, budget)))
    }
  }
  return found
}

async function defaultCandidates(repoRoot: string): Promise<string[]> {
  const folders = (await readdir(repoRoot, { withFileTypes: true }).catch(() => []))
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_FOLDERS.has(entry.name))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b))
  return ['', ...folders].flatMap(folder =>
    DEFAULT_REPORTS.map(name => (folder === '' ? name : `${folder}/${name}`))
  )
}

/** The reports to read, each once, in the order the config or the default list gives them. */
export async function discoverReports(
  repoRoot: string,
  config: CoverageConfig,
  maxEntries = DISCOVER_MAX_ENTRIES
): Promise<DiscoveredReport[]> {
  if (!config.enabled) {
    return []
  }
  const candidates =
    config.reports === undefined
      ? await defaultCandidates(repoRoot)
      : await fromGlobs(repoRoot, config.reports, maxEntries)
  // A checkout that is gone has no report to read.
  const realRoot = await realpath(repoRoot).catch(() => null)
  if (realRoot === null) {
    return []
  }
  const reports: DiscoveredReport[] = []
  for (const candidate of candidates) {
    const report = await reportAt(repoRoot, realRoot, candidate)
    if (report !== null && !reports.some(known => known.file === report.file)) {
      reports.push(report)
    }
  }
  return reports
}
