// @vitest-environment node
// Freshness against a real repository: the checks compare git's blob ids and the file system's
// times, so a fake would test only itself.
import { mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createGit, execGit, GitError, type Git } from '../git/git.js'
import { makeTempDir } from '../testing/fakes.js'
import { isFresh } from './fresh.js'

let repo: string
let git: Git

async function g(...args: string[]): Promise<string> {
  const r = await execGit(repo, ['-c', 'user.email=t@example.com', '-c', 'user.name=T', ...args])
  if (r.code !== 0) {
    throw new GitError(args, r.stderr, r.code)
  }
  return r.stdout.toString('utf8').trim()
}

/** Sets a file's modification time, in seconds since the epoch. */
async function touch(file: string, seconds: number): Promise<void> {
  await utimes(path.join(repo, file), seconds, seconds)
}

/** When the tests ran, in seconds: an hour ago, so whatever git writes during a test comes after. */
const TESTS_RAN = Math.floor(Date.now() / 1000) - 3600
/** The report's mtime: written when the tests ran. */
const REPORT = TESTS_RAN * 1000

async function fresh(file: string, head = 'HEAD'): Promise<boolean> {
  return isFresh(git, repo, await g('rev-parse', head), file, REPORT)
}

beforeEach(async () => {
  repo = await makeTempDir('pr-review-fresh-')
  git = createGit(repo)
  await g('init', '-q', '-b', 'main')
  await writeFile(path.join(repo, 'a.py'), 'a = 1\n')
  await writeFile(path.join(repo, 'b.py'), 'b = 1\n')
  await g('add', '.')
  await g('commit', '-q', '-m', 'base')
  await g('checkout', '-q', '-b', 'feature')
  await writeFile(path.join(repo, 'a.py'), 'a = 2\n')
  await g('commit', '-q', '-am', 'feature')
  // Both files were last written before the tests ran.
  await touch('a.py', TESTS_RAN - 60)
  await touch('b.py', TESTS_RAN - 60)
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
})

describe('isFresh', () => {
  it('is fresh when the file is the head blob and the report came after it', async () => {
    expect(await fresh('a.py')).toBe(true)
    expect(await fresh('b.py')).toBe(true)
  })

  it('is stale when the file was edited after the tests, whatever its time', async () => {
    await writeFile(path.join(repo, 'a.py'), 'a = 3\n')
    await touch('a.py', TESTS_RAN - 30)
    expect(await fresh('a.py')).toBe(false)
  })

  it('is stale when the file changed on disk after the tests, even back to the head content', async () => {
    // A pull after the tests rewrote the file; its content is the head's, the tests saw an older one.
    await writeFile(path.join(repo, 'a.py'), 'a = 2\n')
    await touch('a.py', TESTS_RAN + 60)
    expect(await fresh('a.py')).toBe(false)
    // Written in the same instant as the report: not after it.
    await touch('a.py', TESTS_RAN)
    expect(await fresh('a.py')).toBe(false)
  })

  it('after merging main, is stale for the files the merge rewrote and fresh for the rest', async () => {
    await g('checkout', '-q', 'main')
    await writeFile(path.join(repo, 'b.py'), 'b = 2\n')
    await g('commit', '-q', '-am', 'main moves on')
    await g('checkout', '-q', 'feature')
    // The tests ran on the feature branch; then main was merged in, rewriting b.py.
    await touch('a.py', TESTS_RAN - 60)
    await g('merge', '-q', '--no-edit', 'main')
    expect(await fresh('b.py')).toBe(false)
    expect(await fresh('a.py')).toBe(true)
  })

  it('is stale when the canvas head is another commit than the one on disk', async () => {
    expect(await fresh('a.py', 'main')).toBe(false)
  })

  it('is stale when the file is gone from disk or from the head', async () => {
    await rm(path.join(repo, 'b.py'))
    expect(await fresh('b.py')).toBe(false)
    // A folder where the file was: neither side has a blob, which is not a match.
    await mkdir(path.join(repo, 'gone.py'))
    await touch('gone.py', TESTS_RAN - 60)
    expect(await fresh('gone.py')).toBe(false)
    await writeFile(path.join(repo, 'new.py'), 'n = 1\n')
    await touch('new.py', TESTS_RAN - 60)
    expect(await fresh('new.py')).toBe(false)
  })
})
