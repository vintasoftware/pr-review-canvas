// @vitest-environment node
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { makeTempDir } from '../testing/fakes.js'
import { discoverReports } from './discover.js'

let sandbox: string
let repo: string

/** Writes each repo-relative file, folders included. */
async function files(...paths: string[]): Promise<void> {
  for (const rel of paths) {
    const file = path.join(repo, rel)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, 'TN:\n')
  }
}

async function found(reports?: string[], maxEntries?: number): Promise<string[]> {
  const config = reports === undefined ? { enabled: true } : { enabled: true, reports }
  const result = await discoverReports(repo, config, maxEntries)
  for (const report of result) {
    expect(report.file).toBe(path.join(repo, report.path))
  }
  return result.map(report => report.path)
}

beforeEach(async () => {
  sandbox = await makeTempDir('pr-review-discover-')
  repo = path.join(sandbox, 'repo')
  await mkdir(repo)
  // A report beside the repository, which no path or glob may reach.
  await mkdir(path.join(sandbox, 'outside'))
  await writeFile(path.join(sandbox, 'outside', 'lcov.info'), 'TN:\n')
})

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true })
})

describe('discoverReports', () => {
  it('finds nothing when coverage is disabled', async () => {
    await files('lcov.info')
    expect(await discoverReports(repo, { enabled: false })).toEqual([])
    expect(await discoverReports(repo, { enabled: false, reports: ['lcov.info'] })).toEqual([])
  })

  it('looks for the default names at the root, then one folder down, in order', async () => {
    await files(
      'zeta/lcov.info',
      'coverage.xml',
      'lcov.info',
      'coverage/lcov.info',
      'frontend/coverage/lcov.info',
      'backend/coverage.json',
      'backend/deep/coverage.xml',
      '.cache/lcov.info',
      'node_modules/lcov.info'
    )
    // A folder with a report's name is not a report.
    await mkdir(path.join(repo, 'web', 'coverage.xml'), { recursive: true })
    expect(await found()).toEqual([
      'coverage/lcov.info',
      'lcov.info',
      'coverage.xml',
      'backend/coverage.json',
      'frontend/coverage/lcov.info',
      'zeta/lcov.info',
    ])
  })

  it('finds nothing in an empty repository', async () => {
    expect(await found()).toEqual([])
  })

  it('finds nothing in a checkout that is gone', async () => {
    await rm(repo, { recursive: true })
    expect(await found()).toStrictEqual([])
    expect(await found(['**/lcov.info'])).toStrictEqual([])
  })

  it('reads config paths and globs in their order, each report once', async () => {
    await files(
      'frontend/coverage/lcov.info',
      'backend/coverage.xml',
      'services/b/coverage.xml',
      'services/a/coverage.xml',
      'services/b/notes.xml',
      'node_modules/pkg/coverage.xml'
    )
    expect(
      await found([
        'backend/coverage.xml',
        './frontend/coverage/lcov.info',
        'services/*/coverage.xml',
        '**/coverage.xml',
        'missing/lcov.info',
      ])
    ).toEqual([
      'backend/coverage.xml',
      'frontend/coverage/lcov.info',
      'services/a/coverage.xml',
      'services/b/coverage.xml',
    ])
  })

  it('matches a glob with a wildcard in its first segment from the root', async () => {
    await files('lcov.info', 'a/lcov.info', 'a/b/lcov.info')
    expect(await found(['*/lcov.info'])).toEqual(['a/lcov.info'])
    expect(await found(['**/lcov.info'])).toEqual(['lcov.info', 'a/lcov.info', 'a/b/lcov.info'])
  })

  it('ignores paths and globs that lead out of the repository', async () => {
    await files('lcov.info')
    expect(
      await found([
        '../outside/lcov.info',
        '../outside/*.info',
        'sub/../../outside/*.info',
        path.join(sandbox, 'outside', 'lcov.info'),
      ])
    ).toEqual([])
  })

  it('follows a symlinked report only when it stays inside the repository', async () => {
    await files('reports/real.info')
    await symlink(path.join(repo, 'reports', 'real.info'), path.join(repo, 'lcov.info'))
    await symlink(path.join(sandbox, 'outside', 'lcov.info'), path.join(repo, 'coverage.xml'))
    expect(await found()).toEqual(['lcov.info'])
    expect(await found(['coverage.xml', 'lcov.info'])).toEqual(['lcov.info'])
  })

  it('does not walk a symlinked folder, even one inside the repository', async () => {
    await files('real/lcov.info')
    await symlink(path.join(repo, 'real'), path.join(repo, 'linked'))
    expect(await found(['**/lcov.info'])).toEqual(['real/lcov.info'])
  })

  it('takes no report path that leaves the repository, even one that links back into it', async () => {
    await files('lcov.info')
    await symlink(path.join(repo, 'lcov.info'), path.join(sandbox, 'outside', 'back.info'))
    expect(await found(['../outside/back.info'])).toEqual([])
  })

  it('does not even list folders outside the repository', async () => {
    await files('c.info')
    // One entry may be looked at: it goes to the repository root, not to the outside folder.
    expect(await found(['../outside/*.info', '*.info'], 1)).toEqual(['c.info'])
  })

  it('stops a glob walk after the most entries it may look at', async () => {
    await files('a/1.info', 'a/2.info', 'b/3.info', 'c.info')
    // The root holds a, b and c.info; a holds 1.info and 2.info: five entries reach 2.info.
    expect(await found(['**/*.info'], 5)).toEqual(['c.info', 'a/1.info', 'a/2.info'])
    expect(await found(['**/*.info'], 4)).toEqual(['c.info', 'a/1.info'])
  })
})
