// @vitest-environment node
// The real adapter against a throwaway repository: git is a process boundary, but the adapter
// itself is what this file tests, so it needs the real binary once.
import { execFile } from 'node:child_process'
import { access, chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { execGitAsRepoConfig, makeTempDir } from '../testing/fakes.js'
import { parseUnifiedDiff } from './diff-collector.js'
import { envWithoutRepo, REPO_ENV_VARS } from './environment.mjs'
import {
  CANVAS_ANCHOR_PREFIX,
  createGit,
  execGit,
  execGitIn,
  GitError,
  type GitExec,
  redactStderr,
  SNAPSHOT_INDEX,
  SNAPSHOT_REF,
  STDERR_MESSAGE_MAX,
} from './git.js'

const run = promisify(execFile)

/**
 * Every git command this file runs goes through the adapter's own runner, so the setup cannot
 * drift from what is under test: the scrub is not a rule a test author has to remember. It matters
 * here, because this file runs under the pre-commit hook, which exports the variables that would
 * send a throwaway repository at the repository being committed to.
 */
async function g(cwd: string, ...args: string[]): Promise<string> {
  const r = await execGit(cwd, args)
  if (r.code !== 0) {
    throw new GitError(args, r.stderr, r.code)
  }
  return r.stdout.toString('utf8').trim()
}

async function initRepo(): Promise<{ dir: string; sha1: string; sha2: string }> {
  const dir = await makeTempDir('pr-review-git-')
  await g(dir, 'init', '-q', '-b', 'main')
  await g(dir, 'config', 'user.email', 'test@example.com')
  await g(dir, 'config', 'user.name', 'Test')
  await g(dir, 'remote', 'add', 'origin', '/nonexistent/pr-review-test/widgets.git')
  await mkdir(path.join(dir, 'src'), { recursive: true })
  await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 1\n')
  await g(dir, 'add', '.')
  await g(dir, 'commit', '-q', '-m', 'one')
  const sha1 = await g(dir, 'rev-parse', 'HEAD')
  await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 2\n')
  await g(dir, 'commit', '-q', '-am', 'two')
  const sha2 = await g(dir, 'rev-parse', 'HEAD')
  return { dir, sha1, sha2 }
}

describe('createGit (real adapter)', () => {
  let repo: { dir: string; sha1: string; sha2: string }
  beforeAll(async () => {
    repo = await initRepo()
  })
  afterAll(() => rm(repo.dir, { recursive: true, force: true }))

  it('resolves refs, merge bases, and commit existence', async () => {
    const git = createGit(repo.dir)
    expect(await git.revParse('HEAD')).toBe(repo.sha2)
    expect(await git.mergeBase(repo.sha1, repo.sha2)).toBe(repo.sha1)
    expect(await git.commitExists(repo.sha1)).toBe(true)
    expect(await git.commitExists('f'.repeat(40))).toBe(false)
  })

  it('throws GitError for an unknown ref', async () => {
    const git = createGit(repo.dir)
    await expect(git.revParse('refs/pr/999/head')).rejects.toBeInstanceOf(GitError)
  })

  it('diffs two commits with rename detection, full blob ids, and 3 lines of context', async () => {
    const git = createGit(repo.dir)
    const diff = await git.diff(repo.sha1, repo.sha2)
    expect(diff).toContain('diff --git a/src/a.ts b/src/a.ts')
    expect(diff).toMatch(/^index [0-9a-f]{40}\.\.[0-9a-f]{40} 100644$/m)
    expect(diff).toContain('-export const a = 1')
    expect(diff).toContain('+export const a = 2')
  })

  it('gives every file of a diff its own path, whatever its name and the settings of git', async () => {
    const own = await initRepo()
    onTestFinished(() => rm(own.dir, { recursive: true, force: true }))
    await g(own.dir, 'config', 'diff.noprefix', 'true')
    const blob = async (content: string) => {
      await writeFile(path.join(own.dir, 'content'), content)
      return g(own.dir, 'hash-object', '-w', 'content')
    }
    const [text, binary] = [await blob('x\n'), await blob('\0')]
    // In the index only, since not every file system takes these names.
    const files = {
      // This name spells what git writes for the next one, which has a line break.
      '"a\\nb.ts"': text,
      'a\nb.ts': text,
      'a.ts': text,
      'a.ts ': text,
      'a/x.ts': text,
      'b/x.ts': text,
      'p b/x.png': binary,
      'q b/x.png': binary,
      // Renamed from src/a.ts, with its content.
      'r b/a.ts': await g(own.dir, 'rev-parse', 'HEAD:src/a.ts'),
    }
    await g(own.dir, 'update-index', '--force-remove', 'src/a.ts')
    for (const [name, id] of Object.entries(files)) {
      await g(own.dir, 'update-index', '--add', '--cacheinfo', `100644,${id},${name}`)
    }
    await g(own.dir, 'commit', '-q', '-m', 'names')
    const diff = await createGit(own.dir).diff(own.sha2, 'HEAD')
    // The first two stay as git writes them, in quotes and escaped.
    const paths = Object.keys(files).map((name, i) => (i < 2 ? JSON.stringify(name) : name))
    expect(parseUnifiedDiff(diff).map(f => f.path)).toEqual(paths)
  })

  it.each([
    ['an accent', 'relatório'],
    ['a folder with an accent', 'gestão/notas'],
    ['a quote', 'say "hi"'],
    ['a backslash', 'a\\b'],
    ['a percent sign next to an accent', '100%é'],
    ['letters outside Latin', '面试题03. 数组'],
    // These stay as git writes them.
    ['a control character', 'a\nb c', (prefix: string) => `"${prefix}a\\nb c"`],
    ['a line separator', 'a\u2028b', (prefix: string) => `"${prefix}a\\342\\200\\250b"`],
    [
      'a character that reverses the text',
      'safe\u202egnp.ts',
      (prefix: string) => `"${prefix}safe\\342\\200\\256gnp.ts"`,
    ],
  ])(
    'reads a name with %s, whatever the change to its file',
    async (_what, name, shown = (prefix: string) => prefix + name) => {
      const own = await initRepo()
      onTestFinished(() => rm(own.dir, { recursive: true, force: true }))
      const commit = async (files: Record<string, readonly [content: string, mode?: string]>) => {
        await g(own.dir, 'read-tree', '--empty')
        for (const [file, [content, mode = '100644']] of Object.entries(files)) {
          await writeFile(path.join(own.dir, 'content'), content)
          const id = await g(own.dir, 'hash-object', '-w', 'content')
          // In the index only, since not every file system takes these names.
          await g(own.dir, 'update-index', '--add', '--cacheinfo', `${mode},${id},${file}`)
        }
        await g(own.dir, 'commit', '-q', '-m', 'names')
        return g(own.dir, 'rev-parse', 'HEAD')
      }
      const lines = (letter: string) => Array.from({ length: 9 }, (_, i) => `${letter}${i}\n`).join('')
      const before = await commit({
        [`binary ${name}`]: ['\0one'],
        [`edited ${name}`]: [lines('e')],
        [`gone ${name}`]: [lines('g')],
        [`mode ${name}`]: [lines('m')],
        [`old edited ${name}`]: [lines('x')],
        [`old pure ${name}`]: [lines('p')],
      })
      const after = await commit({
        [`added ${name}`]: [lines('a')],
        [`binary ${name}`]: ['\0two'],
        [`edited ${name}`]: [`${lines('e')}more\n`],
        [`mode ${name}`]: [lines('m'), '100755'],
        // Without the folder b in the path, these two would have the same name.
        [`b/renamed ${name}`]: [lines('p')],
        [`renamed ${name}`]: [`${lines('x')}more\n`],
      })
      const diff = await createGit(own.dir).diff(before, after)
      const files = parseUnifiedDiff(diff)
      expect(files.map(f => [f.status, f.path, f.oldPath])).toEqual([
        ['added', shown('added '), undefined],
        ['renamed', shown('b/renamed '), shown('old pure ')],
        ['binary', shown('binary '), undefined],
        ['modified', shown('edited '), undefined],
        ['deleted', shown('gone '), undefined],
        ['modified', shown('mode '), undefined],
        ['renamed', shown('renamed '), shown('old edited ')],
      ])
      await g(own.dir, 'config', 'core.quotePath', 'false')
      expect(await createGit(own.dir).diff(before, after)).toBe(diff)
    }
  )

  it('reads blobs and sizes, and returns null for missing paths', async () => {
    const git = createGit(repo.dir)
    expect((await git.show(repo.sha1, 'src/a.ts'))?.toString('utf8')).toBe('export const a = 1\n')
    expect(await git.blobSize(repo.sha1, 'src/a.ts')).toBe(19)
    expect(await git.show(repo.sha1, 'src/missing.ts')).toBeNull()
    expect(await git.blobSize(repo.sha1, 'src/missing.ts')).toBeNull()
    expect(await git.commitAuthor(repo.sha1)).toBe(await git.commitAuthor('HEAD'))
    expect((await git.commitAuthor(repo.sha1)).length).toBeGreaterThan(0)
    await expect(git.commitAuthor('nope-ref')).rejects.toThrow()
  })

  it('reads the commit messages of a range, oldest first, without merges', async () => {
    const own = await initRepo()
    try {
      await writeFile(path.join(own.dir, 'src/a.ts'), 'export const a = 3\n')
      await g(own.dir, 'commit', '-q', '-am', 'three', '-m', 'Why it is three.\n\nA second paragraph.')
      const sha3 = await g(own.dir, 'rev-parse', 'HEAD')
      await g(own.dir, 'checkout', '-q', '-b', 'side', own.sha2)
      await writeFile(path.join(own.dir, 'src/b.ts'), 'export const b = 1\n')
      await g(own.dir, 'add', '.')
      await g(own.dir, 'commit', '-q', '-m', 'side')
      await g(own.dir, 'checkout', '-q', 'main')
      await g(own.dir, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
      const git = createGit(own.dir)
      expect(await git.commitMessages(own.sha1, sha3)).toEqual([
        { subject: 'two', body: '' },
        { subject: 'three', body: 'Why it is three.\n\nA second paragraph.' },
      ])
      expect((await git.commitMessages(sha3, 'HEAD')).map(m => m.subject)).toEqual(['side'])
      expect(await git.commitMessages(sha3, sha3)).toEqual([])
    } finally {
      await rm(own.dir, { recursive: true, force: true })
    }
  })

  it('reports the top level, the common dir, and the origin url', async () => {
    const git = createGit(repo.dir)
    const real = await run('realpath', [repo.dir])
    expect(await git.topLevel()).toBe(real.stdout.trim())
    expect(await git.commonDir()).toBe(path.join(real.stdout.trim(), '.git'))
    expect(await git.remoteUrl('origin')).toBe('/nonexistent/pr-review-test/widgets.git')
    expect(await git.remoteUrl('upstream')).toBeNull()
  })

  it('fails fetch against a remote that does not exist', async () => {
    const git = createGit(repo.dir)
    await expect(git.fetch('origin', ['+refs/heads/main:refs/pr/1/base'])).rejects.toBeInstanceOf(GitError)
  })

  it('fetches from a local remote', async () => {
    const clone = await makeTempDir('pr-review-clone-')
    try {
      await g(repo.dir, 'clone', '-q', repo.dir, clone)
      const git = createGit(clone)
      await git.fetch('origin', ['+refs/heads/main:refs/pr/1/head'])
      expect(await git.revParse('refs/pr/1/head')).toBe(repo.sha2)
    } finally {
      await rm(clone, { recursive: true, force: true })
    }
  })

  it('runs overlapping fetches of a moved branch without touching its remote-tracking ref', async () => {
    const origin = await makeTempDir('pr-review-origin-')
    const clone = await makeTempDir('pr-review-clone-')
    try {
      await g(origin, 'clone', '-q', '--bare', repo.dir, origin)
      await g(repo.dir, 'clone', '-q', origin, clone)
      await g(clone, 'update-ref', 'refs/pr/1/base', repo.sha1)
      // origin/main in the clone goes stale: the branch moves on the remote after the clone.
      await g(origin, 'update-ref', 'refs/heads/main', repo.sha1)
      const git = createGit(clone)
      await Promise.all(
        [1, 1, 1, 2, 3, 4].map(n => git.fetch('origin', [`+refs/heads/main:refs/pr/${n}/base`]))
      )
      expect(await git.revParse('refs/pr/1/base')).toBe(repo.sha1)
      expect(await git.revParse('refs/pr/4/base')).toBe(repo.sha1)
      expect(await git.revParse('refs/remotes/origin/main')).toBe(repo.sha2)
    } finally {
      await rm(origin, { recursive: true, force: true })
      await rm(clone, { recursive: true, force: true })
    }
  })

  it('reads the directory it was given even when the environment points elsewhere', async () => {
    // What a git hook hands its children: every command would go to that repository instead. The
    // pre-commit hook of this project is how the suite meets them. Only these three keys are put
    // back, since `process.env` is shared with everything else running in this worker.
    const poisoned = {
      GIT_DIR: path.join(repo.dir, 'not-a-repository'),
      GIT_WORK_TREE: repo.dir,
      GIT_INDEX_FILE: path.join(repo.dir, 'not-an-index'),
    }
    for (const [name, value] of Object.entries(poisoned)) {
      vi.stubEnv(name, value)
    }
    try {
      // The one git call in this file that must NOT go through `g`: it is the baseline, git as the
      // adapter used to run it, and routing it through the scrub would make it pass for the wrong
      // reason and prove nothing. The message is matched so the failure is the poisoning and not
      // some unrelated error; git's wording here has been stable for its whole life.
      await expect(run('git', ['rev-parse', 'HEAD'], { cwd: repo.dir })).rejects.toThrow(
        /not a git repository/i
      )
      expect(await createGit(repo.dir).revParse('HEAD')).toBe(repo.sha2)
      // The default argument reads that live environment, and drops the same names from it.
      expect(Object.keys(poisoned).some(name => name in envWithoutRepo())).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('names every variable it drops, and keeps everything else', () => {
    // Spelled out rather than derived from the list: the content of the list is the whole risk,
    // and a name quietly deleted from it has to fail here.
    expect([...REPO_ENV_VARS]).toEqual([
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_COMMON_DIR',
      'GIT_INDEX_FILE',
      'GIT_OBJECT_DIRECTORY',
      'GIT_ALTERNATE_OBJECT_DIRECTORIES',
      'GIT_NAMESPACE',
      'GIT_PREFIX',
    ])
    const kept = { PATH: '/bin', SSH_AUTH_SOCK: '/run/ssh', GIT_CONFIG_GLOBAL: '/home/u/.gitconfig' }
    const inherited = { ...kept, ...Object.fromEntries(REPO_ENV_VARS.map(name => [name, '/x'])) }
    expect(envWithoutRepo(inherited)).toEqual(kept)
    expect(inherited).toHaveProperty('GIT_DIR', '/x')
  })

  it('reports a non-numeric exit as code 1 through the exec wrapper', async () => {
    const result = await execGit('/nonexistent-dir-for-pr-review', ['status'])
    expect(result.code).not.toBe(0)
  })

  it('formats GitError from an injected exec', async () => {
    const exec: GitExec = async () => ({ stdout: Buffer.from(''), stderr: 'boom\n', code: 3 })
    const git = createGit('/tmp', exec)
    await expect(git.topLevel()).rejects.toMatchObject({
      name: 'GitError',
      exitCode: 3,
      stderr: 'boom\n',
      message: 'git rev-parse --show-toplevel failed (3): boom',
    })
  })

  it('reads the branch, the symbolic refs, the configured user, and the first ref that exists', async () => {
    const git = createGit(repo.dir)
    expect(await git.currentBranch()).toBe('main')
    expect(await git.configuredUser()).toBe('Test')
    expect(await git.firstExistingRef(['origin/nope', 'nope', 'main'])).toBe('main')
    expect(await git.firstExistingRef(['origin/nope'])).toBeNull()
    await g(repo.dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    expect(await git.symbolicRef('refs/remotes/origin/HEAD')).toBe('origin/main')
    expect(await git.symbolicRef('refs/heads/main')).toBeNull()
    await g(repo.dir, 'checkout', '-q', '--detach')
    expect(await git.currentBranch()).toBeNull()
    await g(repo.dir, 'checkout', '-q', 'main')
  })

  it('reads the email this clone commits as, the environment over the config, and none when git has none', async () => {
    expect(await createGit(repo.dir, execGitAsRepoConfig).authorEmail()).toBe('test@example.com')
    const fromEnv = execGitIn({ ...process.env, GIT_AUTHOR_EMAIL: 'env@example.com' })
    expect(await createGit(repo.dir, fromEnv).authorEmail()).toBe('env@example.com')
    const failed: GitExec = async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: '' })
    expect(await createGit('/tmp', failed).authorEmail()).toBeNull()
    const unnamed: GitExec = async () => ({ code: 0, stdout: Buffer.from('Test <> 1 +0000'), stderr: '' })
    expect(await createGit('/tmp', unnamed).authorEmail()).toBeNull()
  })

  it('reads the keyed lines of the commits in a range, oldest first, wherever in the message they sit', async () => {
    const dir = await makeTempDir('pr-review-git-keyed-')
    const inRepo = async (cwd: string, ...args: string[]): Promise<string> => {
      const result = await execGitAsRepoConfig(cwd, args)
      if (result.code !== 0) {
        throw new GitError(args, result.stderr, result.code)
      }
      return result.stdout.toString('utf8').trim()
    }
    try {
      await inRepo(dir, 'init', '-q', '-b', 'main')
      await inRepo(dir, 'config', 'user.email', 'test@example.com')
      await inRepo(dir, 'config', 'user.name', 'Test')
      await inRepo(dir, 'commit', '-q', '--allow-empty', '-m', 'base')
      const base = await inRepo(dir, 'rev-parse', 'HEAD')
      const message = [
        'first',
        'This is not a Settled-decision: line, it only names one.',
        'Settled-decision: a.ts:1 one\nsettled-decision:   b.ts:2 two  \nReviewed-by: Someone',
        // Indented, as under a list item.
        '- the list\n  Settled-decision: e.ts:5 five',
      ]
      await inRepo(dir, 'commit', '-q', '--allow-empty', ...message.flatMap(paragraph => ['-m', paragraph]))
      const first = await inRepo(dir, 'rev-parse', 'HEAD')
      await inRepo(dir, 'commit', '-q', '--allow-empty', '-m', 'none', '-m', 'Reviewed-by: Someone')
      // A blank line keeps this decision out of the block git reads as trailers.
      const apart = [
        'second',
        'Settled-decision: c.ts:3:old three',
        'Co-Authored-By: Someone <s@example.com>',
      ]
      await inRepo(dir, 'commit', '-q', '--allow-empty', ...apart.flatMap(paragraph => ['-m', paragraph]))
      const second = await inRepo(dir, 'rev-parse', 'HEAD')
      // A message committed verbatim keeps the CRLF line ends another tool wrote.
      const crlf = 'third\r\n\r\nSettled-decision: d.ts:4 four\r\nCo-Authored-By: Someone <s@example.com>'
      await inRepo(dir, 'commit', '-q', '--allow-empty', '--cleanup=verbatim', '-m', crlf)
      const third = await inRepo(dir, 'rev-parse', 'HEAD')
      const git = createGit(dir, execGitAsRepoConfig)
      expect(await git.commitKeyedLines(base, 'HEAD', 'Settled-decision')).toEqual([
        {
          sha: first,
          authorEmail: 'test@example.com',
          date: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
          values: ['a.ts:1 one', 'b.ts:2 two', 'e.ts:5 five'],
        },
        {
          sha: second,
          authorEmail: 'test@example.com',
          date: expect.any(String),
          values: ['c.ts:3:old three'],
        },
        {
          sha: third,
          authorEmail: 'test@example.com',
          date: expect.any(String),
          values: ['d.ts:4 four'],
        },
      ])
      expect(await git.commitKeyedLines(third, 'HEAD', 'Settled-decision')).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('reads a merged history parents first, even when the commit dates run backwards', async () => {
    const dir = await makeTempDir('pr-review-git-topo-')
    // Each commit gets its own dates, so the date order can disagree with the history.
    const inRepo = async (date: string, ...args: string[]): Promise<string> => {
      const env = { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date }
      const result = await execGitIn(env)(dir, [
        '-c',
        'user.email=t@example.com',
        '-c',
        'user.name=T',
        ...args,
      ])
      if (result.code !== 0) {
        throw new GitError(args, result.stderr, result.code)
      }
      return result.stdout.toString('utf8').trim()
    }
    try {
      await inRepo('2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main')
      await inRepo('2026-01-01T00:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'base')
      const base = await inRepo('2026-01-01T00:00:00Z', 'rev-parse', 'HEAD')
      // The first answer, then its revision on a child whose clock ran behind.
      await inRepo(
        '2026-01-05T00:00:00Z',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'a',
        '-m',
        'Settled-decision: a.ts:1 first'
      )
      const first = await inRepo('2026-01-05T00:00:00Z', 'rev-parse', 'HEAD')
      await inRepo(
        '2026-01-02T00:00:00Z',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'b',
        '-m',
        'Settled-decision: a.ts:1 revised'
      )
      const revised = await inRepo('2026-01-02T00:00:00Z', 'rev-parse', 'HEAD')
      await inRepo('2026-01-06T00:00:00Z', 'checkout', '-q', '-b', 'side', first)
      await inRepo('2026-01-06T00:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'side')
      await inRepo('2026-01-07T00:00:00Z', 'merge', '-q', '--no-ff', '-m', 'merge', revised)
      const keyed = await createGit(dir, execGitAsRepoConfig).commitKeyedLines(
        base,
        'HEAD',
        'Settled-decision'
      )
      expect(keyed.map(commit => commit.sha)).toEqual([first, revised])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('snapshots the working tree, untracked files included, without touching the real index', async () => {
    const dir = await makeTempDir('pr-review-snap-')
    try {
      await g(dir, 'init', '-q', '-b', 'main')
      await g(dir, 'config', 'user.email', 'test@example.com')
      await g(dir, 'config', 'user.name', 'Test')
      await writeFile(path.join(dir, 'kept.ts'), 'export const a = 1\n')
      await writeFile(path.join(dir, '.gitignore'), 'ignored.ts\n')
      await g(dir, 'add', '.')
      await g(dir, 'commit', '-q', '-m', 'one')
      const git = createGit(dir)
      // A clean tree is the branch tip: there is nothing extra to describe.
      expect(await git.snapshotWorktree()).toBeNull()

      await writeFile(path.join(dir, 'kept.ts'), 'export const a = 2\n')
      await writeFile(path.join(dir, 'fresh.ts'), 'export const fresh = true\n')
      await writeFile(path.join(dir, 'ignored.ts'), 'secret\n')
      const sha = await git.snapshotWorktree()
      expect(sha).toMatch(/^[0-9a-f]{40}$/)
      const listed = await g(dir, 'ls-tree', '-r', '--name-only', String(sha))
      expect(listed.split('\n').sort()).toEqual(['.gitignore', 'fresh.ts', 'kept.ts'])
      expect(await git.show(String(sha), 'kept.ts')).toEqual(Buffer.from('export const a = 2\n'))
      // The same tree hashes to the same commit, so preparing twice lands on one canvas.
      expect(await git.snapshotWorktree()).toBe(sha)
      // The commit is anchored, so `git gc` cannot collect the canvas out from under the page.
      expect(await g(dir, 'rev-parse', SNAPSHOT_REF)).toBe(sha)
      // Nothing the user staged, or did not stage, has moved: the real index is untouched.
      expect(await g(dir, 'diff', '--cached', '--name-only')).toBe('')
      expect(await g(dir, 'ls-files', '--others', '--exclude-standard')).toBe('fresh.ts')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps an anchored snapshot reachable across the next two edits and a gc', async () => {
    const dir = await makeTempDir('pr-review-anchor-')
    try {
      await g(dir, 'init', '-q', '-b', 'main')
      await g(dir, 'config', 'user.email', 'test@example.com')
      await g(dir, 'config', 'user.name', 'Test')
      await writeFile(path.join(dir, 'a.ts'), 'export const a = 1\n')
      await g(dir, 'add', '.')
      await g(dir, 'commit', '-q', '-m', 'one')
      const git = createGit(dir)

      // The snapshot a canvas was published for, anchored the way `publish` anchors it.
      await writeFile(path.join(dir, 'a.ts'), 'export const a = 2\n')
      const published = String(await git.snapshotWorktree())
      await git.anchorCommit(published)
      // Two more edits: the moving ref points at the newest tree, not at the published one.
      await writeFile(path.join(dir, 'a.ts'), 'export const a = 3\n')
      const unanchored = String(await git.snapshotWorktree())
      await writeFile(path.join(dir, 'a.ts'), 'export const a = 4\n')
      const newest = String(await git.snapshotWorktree())
      expect(await g(dir, 'rev-parse', SNAPSHOT_REF)).toBe(newest)

      await g(dir, 'gc', '--prune=now', '--quiet')
      // The published canvas still has its commit, so the page can still show its diffs.
      expect(await g(dir, 'rev-parse', `${CANVAS_ANCHOR_PREFIX}/${published}`)).toBe(published)
      expect(await git.show(published, 'a.ts')).toEqual(Buffer.from('export const a = 2\n'))
      // The snapshot no canvas was published for is what the moving ref left behind, and gc took
      // it: that is the collection the anchor is there to prevent.
      expect(await git.commitExists(unanchored)).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('gives every worktree of one clone its own snapshot and its own anchor', async () => {
    const dir = await makeTempDir('pr-review-wt-')
    const main = path.join(dir, 'main')
    const side = path.join(dir, 'side')
    try {
      await mkdir(main, { recursive: true })
      await g(main, 'init', '-q', '-b', 'main')
      await g(main, 'config', 'user.email', 'test@example.com')
      await g(main, 'config', 'user.name', 'Test')
      await writeFile(path.join(main, 'a.ts'), 'export const a = 1\n')
      await g(main, 'add', '.')
      await g(main, 'commit', '-q', '-m', 'one')
      await g(main, 'worktree', 'add', '-q', '-b', 'side', side)

      await writeFile(path.join(main, 'a.ts'), 'export const a = 2\n')
      await writeFile(path.join(side, 'a.ts'), 'export const a = 3\n')
      const mainSha = await createGit(main).snapshotWorktree()
      const sideSha = await createGit(side).snapshotWorktree()
      expect(mainSha).toMatch(/^[0-9a-f]{40}$/)
      expect(sideSha).not.toBe(mainSha)
      // Each worktree keeps its own anchor, so the second snapshot cannot leave the first one
      // unreachable for `git gc` to collect.
      expect(await g(main, 'rev-parse', SNAPSHOT_REF)).toBe(mainSha)
      expect(await g(side, 'rev-parse', SNAPSHOT_REF)).toBe(sideSha)
      // The index each stages into is its own too, so neither waits on the other's lock.
      const sideGitDir = await g(side, 'rev-parse', '--path-format=absolute', '--git-dir')
      await access(path.join(sideGitDir, SNAPSHOT_INDEX))
      const common = await g(side, 'rev-parse', '--path-format=absolute', '--git-common-dir')
      expect(sideGitDir).not.toBe(common)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps URL credentials out of a GitError, and long stderr out of its message', () => {
    const leaky = 'fatal: unable to access https://user:ghp_secret@github.com/acme/widgets.git/: 403\n'
    const err = new GitError(['fetch', 'origin'], leaky, 128)
    expect(err.message).toBe(
      'git fetch origin failed (128): fatal: unable to access https://***@github.com/acme/widgets.git/: 403'
    )
    expect(err.message).not.toContain('ghp_secret')
    // The error is logged whole, so the stderr it keeps is redacted too, and cut nowhere.
    expect(err.stderr).toBe('fatal: unable to access https://***@github.com/acme/widgets.git/: 403\n')
    const long = new GitError(['diff'], 'x'.repeat(STDERR_MESSAGE_MAX + 50), 1)
    expect(long.message).toBe(`git diff failed (1): ${'x'.repeat(STDERR_MESSAGE_MAX)}…`)
    expect(redactStderr('ssh://git@host/repo and http://a:b@h/x')).toBe(
      'ssh://***@host/repo and http://***@h/x'
    )
  })
})

describe('execGitIn', () => {
  let dir: string
  beforeEach(async () => {
    dir = await makeTempDir('pr-review-git-env-')
    // A git that prints the variables it was run with, first on the PATH of the given environment.
    await writeFile(
      path.join(dir, 'git'),
      '#!/bin/sh\necho "$PR_REVIEW_MARK/${PR_REVIEW_EXTRA:-none}/${GIT_DIR:-no-git-dir}/${PR_REVIEW_PROCESS_ONLY:-unset}"\n'
    )
    await chmod(path.join(dir, 'git'), 0o755)
  })
  afterEach(async () => {
    delete process.env['PR_REVIEW_PROCESS_ONLY']
    await rm(dir, { recursive: true, force: true })
  })

  it("runs git under the given environment, not this process's, with the repo pointers taken out", async () => {
    process.env['PR_REVIEW_PROCESS_ONLY'] = 'leaked'
    const exec = execGitIn({
      PATH: `${dir}:/usr/bin:/bin`,
      PR_REVIEW_MARK: 'from-shell',
      GIT_DIR: '/elsewhere',
    })
    const r = await exec(dir, ['status'], { PR_REVIEW_EXTRA: 'extra' })
    expect(r.code).toBe(0)
    expect(r.stdout.toString('utf8')).toBe('from-shell/extra/no-git-dir/unset\n')
    expect(await createGit(dir, exec).topLevel()).toBe('from-shell/none/no-git-dir/unset')
  })

  it("runs git under this process's environment when given none", async () => {
    const r = await execGit(dir, ['--version'])
    expect(r.code).toBe(0)
    expect(r.stdout.toString('utf8')).toMatch(/^git version /)
  })
})
