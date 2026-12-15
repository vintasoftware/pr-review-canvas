// @vitest-environment node
// The collection pipeline on a checkout on disk, with a fake git whose head blobs the files match.
// publish-coverage.test.ts drives the same pipeline through `publish`.
import { mkdir, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { FileEntry } from '../contract/review-artifact.js'
import type { Git } from '../git/git.js'
import { createFakeGit, makeTempDir } from '../testing/fakes.js'
import { collectCoverage, describeCoverage, type CollectInput } from './collect.js'

const HEAD = 'a'.repeat(40)
const TESTS_RAN = Math.floor(Date.now() / 1000) - 3600
const A = 'one\ntwo\nthree\n'
const B = 'x = 1\n'

let checkout: string

async function put(rel: string, content: string, seconds = TESTS_RAN - 60): Promise<void> {
  const file = path.join(checkout, rel)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
  await utimes(file, seconds, seconds)
}

function entry(file: string, status: FileEntry['status'] = 'modified'): FileEntry {
  return { path: file, key: file.replace(/\W/g, '_'), status, additions: 1, deletions: 0, hunks: [] }
}

const git = createFakeGit({ blobs: { [`${HEAD}:a.ts`]: A, [`${HEAD}:b.py`]: B } })

function input(over: Partial<CollectInput> = {}): CollectInput {
  return {
    repoRoot: checkout,
    headSha: HEAD,
    config: { enabled: true },
    files: [entry('a.ts'), entry('b.py'), entry('gone.ts', 'deleted')],
    // a.ts adds lines 2 and 3; b.py adds line 1.
    patches: { a_ts: '@@ -1,1 +1,3 @@\n one\n+two\n+three', b_py: '@@ -0,0 +1 @@\n+x = 1' },
    basis: null,
    collectedAt: '2026-12-08T10:00:00.000Z',
    ...over,
  }
}

const lcov = (...records: string[]) => records.join('\n')

beforeEach(async () => {
  checkout = await makeTempDir('pr-review-collect-')
  await put('a.ts', A)
  await put('b.py', B)
})

afterEach(async () => {
  await rm(checkout, { recursive: true, force: true })
})

describe('collectCoverage', () => {
  it('keeps a file from the report that still describes it, and lists only the reports it used', async () => {
    // web/lcov.info ran before a.ts last changed; coverage/lcov.info after.
    await put('web/lcov.info', lcov('SF:a.ts', 'DA:2,1', 'DA:3,1', 'end_of_record'), TESTS_RAN - 120)
    await put('coverage/lcov.info', lcov('SF:a.ts', 'DA:2,4', 'DA:3,0', 'end_of_record'), TESTS_RAN)
    await put(
      'coverage.json',
      JSON.stringify({ meta: { format: 3 }, files: { 'b.py': { executed_lines: [1] } } }),
      TESTS_RAN
    )
    const result = await collectCoverage(
      git,
      input({ config: { enabled: true, reports: ['web/lcov.info', 'coverage/lcov.info', 'coverage.json'] } })
    )
    expect(result.summary).toStrictEqual({ files: 2, stale: 0, carried: 0, tools: ['coverage.py', 'lcov'] })
    expect(result.coverage).toMatchObject({
      reports: ['coverage/lcov.info', 'coverage.json'],
      files: {
        'a.ts': { source: 'report', status: 'ok', lines: [2, 1], states: 'cu', hits: [4, 0] },
        'b.py': { source: 'report', status: 'ok', lines: [1], states: 'c', hits: [-1] },
      },
    })
  })

  it('marks every line of a statement that spans lines, as the report marks its first line', async () => {
    const C = 'total = add(\n    1,\n    2,\n)\n'
    await put('c.py', C)
    await put(
      'coverage.json',
      JSON.stringify({ meta: { format: 3 }, files: { 'c.py': { executed_lines: [1] } } }),
      TESTS_RAN
    )
    const result = await collectCoverage(createFakeGit({ blobs: { [`${HEAD}:c.py`]: C } }), {
      ...input(),
      files: [entry('c.py', 'added')],
      patches: { c_py: '@@ -0,0 +1,4 @@\n+total = add(\n+    1,\n+    2,\n+)' },
    })
    expect(result.coverage?.files['c.py']).toMatchObject({ lines: [1, 1, 1, 1], states: 'cccc' })
  })

  it('names each tool once, and reads reports that name the checkout by its real path', async () => {
    const real = await realpath(checkout)
    const link = `${checkout}-link`
    await symlink(real, link)
    try {
      await put('coverage/lcov.info', lcov(`SF:${real}/a.ts`, 'DA:2,1', 'end_of_record'), TESTS_RAN)
      await put('lcov.info', lcov('SF:b.py', 'DA:1,1', 'end_of_record'), TESTS_RAN)
      const result = await collectCoverage(git, input({ repoRoot: link }))
      expect(result.summary).toStrictEqual({ files: 2, stale: 0, carried: 0, tools: ['lcov'] })
      expect(result.coverage?.reports).toStrictEqual(['coverage/lcov.info', 'lcov.info'])
    } finally {
      await rm(link)
    }
  })

  it('finds no report in a checkout that is gone', async () => {
    expect(await collectCoverage(git, input({ repoRoot: path.join(checkout, 'gone') }))).toStrictEqual({
      coverage: null,
      summary: { files: 0, reason: 'no report found' },
    })
  })

  it('reports the skipped reports next to the counts of the others', async () => {
    await put('coverage/lcov.info', lcov('SF:a.ts', 'DA:2,1', 'end_of_record'), TESTS_RAN)
    await put('coverage.xml', 'not a report', TESTS_RAN)
    const result = await collectCoverage(git, input())
    expect(result.summary).toStrictEqual({
      files: 1,
      stale: 0,
      carried: 0,
      tools: ['lcov'],
      skipped: ['coverage.xml (not a format pr-review reads)'],
    })
  })

  it('says when the reports list no changed file, a deleted one included', async () => {
    await put('coverage.xml', '', TESTS_RAN)
    await put(
      'lcov.info',
      lcov('SF:other.ts', 'DA:1,1', 'end_of_record', 'SF:gone.ts', 'DA:1,1', 'end_of_record'),
      TESTS_RAN
    )
    expect(await collectCoverage(git, input())).toStrictEqual({
      coverage: null,
      summary: { files: 0, reason: 'no changed file in any report', skipped: ['coverage.xml (empty)'] },
    })
  })

  it('says when the reports count none of the added lines, or the file has no patch', async () => {
    await put(
      'lcov.info',
      lcov('SF:a.ts', 'DA:1,1', 'end_of_record', 'SF:b.py', 'DA:1,1', 'end_of_record'),
      TESTS_RAN
    )
    const patches = { a_ts: '@@ -1,1 +1,3 @@\n one\n+two\n+three' }
    expect(await collectCoverage(git, input({ patches }))).toStrictEqual({
      coverage: null,
      summary: { files: 0, reason: 'no added line the reports count' },
    })
  })

  it('stores none when the index would be over 512 KB even without test names', async () => {
    const lines = Array.from({ length: 60_000 }, (_, i) => i + 1)
    await put('big.ts', lines.map(() => 'x').join('\n'))
    await put(
      'lcov.info',
      lcov('SF:big.ts', ...lines.map(line => `DA:${line},${100_000 + line}`), 'end_of_record'),
      TESTS_RAN
    )
    const big = createFakeGit({ blobs: { [`${HEAD}:big.ts`]: lines.map(() => 'x').join('\n') } })
    const result = await collectCoverage(
      big,
      input({
        files: [entry('big.ts')],
        patches: { big_ts: [`@@ -0,0 +1,${lines.length} @@`, ...lines.map(() => '+x')].join('\n') },
      })
    )
    expect(result).toStrictEqual({
      coverage: null,
      summary: { files: 0, reason: 'coverage.json would be over 512 KB' },
    })
  })

  it('turns an unexpected error into a reason that names its kind and code, not its message', async () => {
    await put('lcov.info', lcov('SF:a.ts', 'DA:2,1', 'end_of_record'), TESTS_RAN)
    const failing = (thrown: unknown): Git => ({
      ...git,
      hashObject: async () => {
        throw thrown
      },
    })
    const denied = Object.assign(new Error('EACCES: a.ts holds secret line data'), { code: 'EACCES' })
    expect((await collectCoverage(failing(denied), input())).summary).toStrictEqual({
      files: 0,
      reason: 'unexpected error (Error EACCES)',
    })
    expect(
      (await collectCoverage(failing(Object.assign(new Error('x'), { code: 13 })), input())).summary
    ).toStrictEqual({
      files: 0,
      reason: 'unexpected error (Error)',
    })
    expect((await collectCoverage(failing(new TypeError('x')), input())).summary).toStrictEqual({
      files: 0,
      reason: 'unexpected error (TypeError)',
    })
    expect((await collectCoverage(failing('text'), input())).summary).toStrictEqual({
      files: 0,
      reason: 'unexpected error (error)',
    })
  })
})

describe('describeCoverage', () => {
  it('names counts, tools, reasons and skipped reports', () => {
    expect(describeCoverage({ files: 2, stale: 0, carried: 0, tools: ['cobertura', 'lcov'] })).toBe(
      'coverage: 2 files from cobertura, lcov'
    )
    expect(
      describeCoverage({
        files: 3,
        stale: 1,
        carried: 2,
        tools: ['lcov'],
        skipped: ['a.xml (empty)', 'b.xml (unreadable)'],
      })
    ).toBe('coverage: 3 files from lcov (1 stale, 2 carried); skipped a.xml (empty), b.xml (unreadable)')
    expect(describeCoverage({ files: 0, reason: 'disabled' })).toBe('coverage: none (disabled)')
  })

  it('says how much of it the pull request comment carries', () => {
    const summary = { files: 1, stale: 0, carried: 0, tools: ['lcov' as const] }
    expect(describeCoverage({ ...summary, shared: 'full' })).toBe('coverage: 1 file from lcov')
    expect(describeCoverage({ ...summary, shared: 'trimmed', skipped: ['a.xml (empty)'] })).toBe(
      'coverage: 1 file from lcov; shared without test names to fit the comment size limit; skipped a.xml (empty)'
    )
    expect(describeCoverage({ ...summary, shared: 'dropped' })).toBe(
      "coverage: 1 file from lcov; not shared: it didn't fit the comment size limit"
    )
  })
})
