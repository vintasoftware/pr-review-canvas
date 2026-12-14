// @vitest-environment node
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { CanvasManifest } from '../contract/canvas-manifest.js'
import { emptyComments } from '../contract/comments.js'
import { CanvasCoverageSchema } from '../contract/coverage.js'
import { LOCAL_KEYS } from '../contract/review-key.js'
import { emptyState } from '../contract/state.js'
import { createFakeGit, makeTempDir, TEST_REPO } from '../testing/fakes.js'
import {
  BASE_SHA,
  HEAD_SHA,
  SYNTHETIC_BLOBS,
  SYNTHETIC_DIFF,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { isNotFound, readJson, readText, writeJsonAtomic, writeTextAtomic } from './atomic-json.js'
import { createCanvasStore } from './canvas-store.js'
import { ensureDataDir, repoDir, resolveDataDir } from './data-dir.js'
import { createDerivedStore } from './derived-store.js'
import { createPrStore, stateFiles } from './pr-store.js'
import { createStateStore } from './state-store.js'

const now = () => new Date('2026-09-10T12:00:00.000Z')

let dir: string
beforeEach(async () => {
  dir = await makeTempDir()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('atomic-json', () => {
  it('writes JSON with a trailing newline through a temp file and reads it back', async () => {
    const file = path.join(dir, 'nested', 'x.json')
    await writeJsonAtomic(file, { a: 1 })
    expect(await readFile(file, 'utf8')).toBe('{\n  "a": 1\n}\n')
    expect(await readJson(file, z.object({ a: z.number() }))).toEqual({ a: 1 })
    expect(await readJson(path.join(dir, 'missing.json'), z.any())).toBeNull()
    await writeTextAtomic(path.join(dir, 't.txt'), 'hi')
    expect(await readText(path.join(dir, 't.txt'))).toBe('hi')
    expect(await readText(path.join(dir, 'nope.txt'))).toBeNull()
  })

  it('throws on invalid content and on non-ENOENT errors', async () => {
    const file = path.join(dir, 'bad.json')
    await writeFile(file, '{"a":"x"}')
    await expect(readJson(file, z.object({ a: z.number() }))).rejects.toThrow()
    await mkdir(path.join(dir, 'adir'))
    await expect(readJson(path.join(dir, 'adir'), z.any())).rejects.toThrow()
    await expect(readText(path.join(dir, 'adir'))).rejects.toThrow()
    expect(isNotFound(new Error('x'))).toBe(false)
    expect(isNotFound(null)).toBe(false)
  })
})

describe('data-dir', () => {
  it('sits next to the git common dir, or where the override says', () => {
    expect(resolveDataDir({ commonDir: '/work/repo/.git' })).toBe('/work/repo/.pr-review')
    expect(resolveDataDir({ commonDir: '/work/repo/.git/worktrees/x/../..' })).toBe('/work/repo/.pr-review')
    expect(resolveDataDir({ override: '/elsewhere/data', commonDir: '/work/repo/.git' })).toBe(
      '/elsewhere/data'
    )
    expect(resolveDataDir({ override: '', commonDir: '/work/repo/.git' })).toBe('/work/repo/.pr-review')
    expect(repoDir('/d', TEST_REPO)).toBe('/d/repos/acme__widgets')
    expect(repoDir('/d', { owner: 'group/sub', name: 'app' })).toBe('/d/repos/group__sub__app')
  })

  it('creates the dir with a self-ignoring .gitignore once', async () => {
    const data = path.join(dir, '.pr-review')
    await ensureDataDir(data)
    expect(await readFile(path.join(data, '.gitignore'), 'utf8')).toBe('*\n')
    await writeFile(path.join(data, '.gitignore'), '* # custom\n')
    await ensureDataDir(data)
    expect(await readFile(path.join(data, '.gitignore'), 'utf8')).toBe('* # custom\n')
  })
})

function manifest(): CanvasManifest {
  return {
    formatVersion: 1,
    tool: { name: 'pr-review', version: '0.1.0' },
    repo: TEST_REPO,
    prNumber: 42,
    headSha: HEAD_SHA,
    mergeBaseSha: BASE_SHA,
    baseRef: 'main',
    headRef: 'feat/b',
    generatedAt: '2026-09-10T11:00:00.000Z',
    generator: { agent: 'claude', harness: 'claude-code', attempts: 1 },
  }
}

describe('canvas-store', () => {
  it('starts empty and reports missing', async () => {
    const store = createCanvasStore(dir, createFakeGit(), null)
    expect(await store.readIndex()).toEqual({ canvases: {} })
    expect(await store.findForPr(42, HEAD_SHA)).toEqual({ status: 'missing' })
    expect(await store.readArtifact(HEAD_SHA)).toBeNull()
    expect(await store.readManifest(HEAD_SHA)).toBeNull()
  })

  it('writes review.json + manifest.json and indexes the canvas by sha', async () => {
    const store = createCanvasStore(dir, createFakeGit(), null)
    const artifact = { ...syntheticArtifact(), importedAt: '2026-09-10T11:30:00.000Z' }
    await store.write(HEAD_SHA, artifact, manifest())
    expect(await store.readArtifact(HEAD_SHA)).toEqual(artifact)
    expect(await store.readManifest(HEAD_SHA)).toEqual(manifest())
    expect(await store.readIndex()).toEqual({
      canvases: {
        [HEAD_SHA]: {
          prNumber: 42,
          generatedAt: '2026-09-10T11:00:00.000Z',
          source: 'local',
          importedAt: '2026-09-10T11:30:00.000Z',
        },
      },
    })
    expect(await store.findForPr(42, HEAD_SHA)).toEqual({ status: 'ready', headSha: HEAD_SHA })
    // Another head with the same PR number falls back to this canvas; see findForPr's own suite.
    expect(await store.findForPr(42, BASE_SHA)).toEqual({
      status: 'stale',
      headSha: HEAD_SHA,
      relation: 'unrelated',
    })
    expect(store.canvasDir(HEAD_SHA)).toBe(path.join(dir, 'canvases', HEAD_SHA))
    expect(await store.exists(HEAD_SHA)).toBe(true)
    expect(await store.exists(BASE_SHA)).toBe(false)
  })

  it('revises a stored canvas in place, keeping the rest of its index entry, and refuses an unknown one', async () => {
    const store = createCanvasStore(dir, createFakeGit(), null)
    await store.write(HEAD_SHA, syntheticArtifact(), manifest(), 42, { worktree: true })
    const revised = { ...syntheticArtifact(), settled: {}, revisedAt: '2026-09-10T12:00:00.000Z' }
    await store.revise(HEAD_SHA, revised)
    expect(await store.readArtifact(HEAD_SHA)).toEqual(revised)
    expect((await store.readIndex()).canvases[HEAD_SHA]).toEqual({
      prNumber: 42,
      generatedAt: '2026-09-10T11:00:00.000Z',
      revisedAt: '2026-09-10T12:00:00.000Z',
      source: 'local',
      worktree: true,
    })
    await expect(store.revise(BASE_SHA, revised)).rejects.toThrow(/no canvas/)
  })

  it('takes the PR number argument over the manifest and omits it when neither has one', async () => {
    const store = createCanvasStore(dir, createFakeGit(), null)
    await store.write(HEAD_SHA, syntheticArtifact(), manifest(), 7)
    const { prNumber: _ignored, ...noPr } = manifest()
    await store.write(BASE_SHA, syntheticArtifact(), noPr)
    const index = await store.readIndex()
    expect(index.canvases[HEAD_SHA]?.prNumber).toBe(7)
    expect(index.canvases[BASE_SHA]).toEqual({ generatedAt: '2026-09-10T11:00:00.000Z', source: 'local' })
  })

  it('keeps coverage.json beside a canvas, through a revision, and removes it when told', async () => {
    const store = createCanvasStore(dir, createFakeGit(), null)
    const coverage = CanvasCoverageSchema.parse({
      version: 1,
      collectedAt: '2026-09-10T11:00:00.000Z',
      tools: ['lcov'],
      reports: ['lcov.info'],
      files: { 'src/app.ts': { source: 'report', status: 'ok', lines: [2], states: 'c', hits: [1] } },
    })
    await store.write(HEAD_SHA, syntheticArtifact(), manifest())
    expect(await store.readCoverage(HEAD_SHA)).toBeNull()
    await store.writeCoverage(HEAD_SHA, coverage)
    await store.revise(HEAD_SHA, { ...syntheticArtifact(), revisedAt: '2026-09-10T12:00:00.000Z' })
    expect(await store.readCoverage(HEAD_SHA)).toEqual(coverage)
    await store.writeCoverage(HEAD_SHA, null)
    expect(await store.readCoverage(HEAD_SHA)).toBeNull()
    await store.writeCoverage(HEAD_SHA, null)
  })

  it('reads a coverage.json it cannot use as none', async () => {
    const store = createCanvasStore(dir, createFakeGit(), null)
    const file = path.join(store.canvasDir(HEAD_SHA), 'coverage.json')
    await writeTextAtomic(file, '{"version": 2}')
    expect(await store.readCoverage(HEAD_SHA)).toBeNull()
    await writeTextAtomic(file, 'not json')
    expect(await store.readCoverage(HEAD_SHA)).toBeNull()
  })

  it('refuses a sha that is not 40 hex chars', () => {
    expect(() => createCanvasStore(dir, createFakeGit(), null).canvasDir('../etc')).toThrow(
      /not a commit sha/
    )
  })
})

describe('derived-store', () => {
  const DIFF = { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }
  const git = () =>
    createFakeGit({
      refs: { head: HEAD_SHA, base: BASE_SHA },
      diffs: { [`${BASE_SHA}..${HEAD_SHA}`]: SYNTHETIC_DIFF },
      blobs: SYNTHETIC_BLOBS,
    })

  it('builds derived/ from git once and serves it from disk after', async () => {
    const g = git()
    const store = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g, now)
    expect(await store.derivable({ headSha: HEAD_SHA, mergeBaseSha: BASE_SHA })).toBe(true)
    expect(await store.derivable({ headSha: HEAD_SHA, mergeBaseSha: 'c'.repeat(40) })).toBe(false)
    expect(await store.read(DIFF)).toBeNull()
    const first = await store.ensure(DIFF)
    expect(first.files.map(f => f.key)).toEqual([
      'src_app_ts',
      'src_new_ts',
      'src_gone_ts',
      'src_new_name_ts',
      'assets_logo_png',
      'bin_run_sh',
      'src_app_test_ts',
    ])
    expect(Object.keys(first.patches)).toEqual(first.files.map(f => f.key))
    const derived = store.derivedDir(DIFF)
    expect(
      (await readFile(path.join(derived, 'patches', 'src_app_ts.diff'), 'utf8')).split('\n').slice(0, 2)
    ).toEqual(['### hunk src_app_ts#1', '@@ -1,4 +1,5 @@'])
    expect((await stat(path.join(derived, 'head', 'src', 'app.ts'))).isFile()).toBe(true)
    expect((await stat(path.join(derived, 'base', 'src', 'gone.ts'))).isFile()).toBe(true)
    const diffCalls = g.calls.filter(c => c[0] === 'diff').length
    const second = await store.ensure(DIFF)
    expect(second).toEqual(first)
    expect(g.calls.filter(c => c[0] === 'diff').length).toBe(diffCalls)
    expect(await store.read(DIFF)).toEqual(first)
    await rm(path.join(derived, 'files.json'))
    expect(await store.read(DIFF)).toBeNull()
    expect(await store.ensure(DIFF)).toEqual(first)
  })

  it('adopts the diff an earlier version kept directly in derived/, when the merge base is the one asked for', async () => {
    const built = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), git(), now)
    const first = await built.ensure(DIFF)
    const legacy = path.dirname(built.derivedDir(DIFF))
    /** Moves the diff back to the layout earlier versions wrote: the same files, directly in derived/. */
    const toLegacy = async () => {
      for (const entry of await readdir(built.derivedDir(DIFF))) {
        await rename(path.join(built.derivedDir(DIFF), entry), path.join(legacy, entry))
      }
      await rm(built.derivedDir(DIFF), { recursive: true })
    }
    await toLegacy()
    // The commits are gone from this clone, so the stored copy is the only diff there is.
    const store = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), createFakeGit(), now)
    expect(await store.readOrBuild({ ...DIFF, mergeBaseSha: 'c'.repeat(40) })).toBeNull()
    expect(await store.readOrBuild(DIFF)).toEqual(first)
    expect(await store.readLines(DIFF, 'head', 'src/app.ts', 3, 3)).toEqual(['export function run() {'])
    expect(await readdir(legacy)).toEqual([BASE_SHA])
    // A diff the clone can build adopts it the same way, without building it again.
    await toLegacy()
    const g = git()
    const again = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g, now)
    expect(await again.ensure(DIFF)).toEqual(first)
    expect(g.calls.filter(c => c[0] === 'diff')).toEqual([])
    expect(await readdir(legacy)).toEqual([BASE_SHA])
  })

  it('rebuilds a pre-format-2 cache once when a file has no hunks, and skips rebuild when every file has hunks', async () => {
    // Seed a pre-upgrade cache: no `format` in meta.json and no `blobIds` on the binary entry.
    const g1 = git()
    const store1 = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g1, now)
    const built = await store1.ensure(DIFF)
    const derived = store1.derivedDir(DIFF)
    await writeJsonAtomic(
      path.join(derived, 'files.json'),
      built.files.map(({ blobIds: _blobIds, ...rest }) => rest)
    )
    await writeJsonAtomic(path.join(derived, 'meta.json'), {
      headSha: HEAD_SHA,
      mergeBaseSha: BASE_SHA,
      builtAt: now().toISOString(),
    })

    // First transition: ensure() sees the pre-format-2 zero-hunk file, rebuilds once, and populates blobIds.
    const g2 = git()
    const store2 = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g2, now)
    const upgraded = await store2.ensure(DIFF)
    expect(g2.calls.filter(c => c[0] === 'diff')).toHaveLength(1)
    expect(upgraded.files.find(f => f.path === 'assets/logo.png')?.blobIds).toBe('7777777..8888888')

    // Second transition: meta.json now carries format 2, so even though bin/run.sh has no hunks or
    // blobIds, ensure() serves from disk with zero git calls.
    expect(await store2.ensure(DIFF)).toEqual(upgraded)
    expect(g2.calls.filter(c => c[0] === 'diff')).toHaveLength(1)

    // A pre-format-2 cache whose files all have hunks is reused as-is without rebuilding.
    const textOnly = { headSha: HEAD_SHA, mergeBaseSha: 'c'.repeat(40) }
    const g3 = git()
    g3.options.diffs = {
      ...g3.options.diffs,
      [`${textOnly.mergeBaseSha}..${HEAD_SHA}`]: SYNTHETIC_DIFF.split('diff --git a/src/new.ts')[0] ?? '',
    }
    const store3 = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g3, now)
    const textBuilt = await store3.ensure(textOnly)
    await writeJsonAtomic(path.join(store3.derivedDir(textOnly), 'meta.json'), {
      headSha: HEAD_SHA,
      mergeBaseSha: textOnly.mergeBaseSha,
      builtAt: now().toISOString(),
    })
    const diffCallsBefore = g3.calls.filter(c => c[0] === 'diff').length
    expect(await store3.ensure(textOnly)).toEqual(textBuilt)
    expect(g3.calls.filter(c => c[0] === 'diff')).toHaveLength(diffCallsBefore)

    // A pre-format-2 cache with only a mode-change file (no hunks, no blobIds) rebuilds once, not repeatedly.
    const modeOnly = { headSha: HEAD_SHA, mergeBaseSha: 'd'.repeat(40) }
    const g4 = git()
    g4.options.diffs = {
      ...g4.options.diffs,
      [`${modeOnly.mergeBaseSha}..${HEAD_SHA}`]:
        'diff --git a/bin/run.sh b/bin/run.sh\nold mode 100644\nnew mode 100755\n',
    }
    const store4 = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g4, now)
    await store4.ensure(modeOnly)
    await writeJsonAtomic(path.join(store4.derivedDir(modeOnly), 'meta.json'), {
      headSha: HEAD_SHA,
      mergeBaseSha: modeOnly.mergeBaseSha,
      builtAt: now().toISOString(),
    })
    const modeDiffsBefore = g4.calls.filter(c => c[0] === 'diff').length
    await store4.ensure(modeOnly)
    expect(g4.calls.filter(c => c[0] === 'diff')).toHaveLength(modeDiffsBefore + 1)
    await store4.ensure(modeOnly)
    expect(g4.calls.filter(c => c[0] === 'diff')).toHaveLength(modeDiffsBefore + 1)
  })

  it('keeps the diff from each merge base apart, so building one never replaces the other', async () => {
    const g = git()
    const other = { headSha: HEAD_SHA, mergeBaseSha: 'c'.repeat(40) }
    g.options.diffs = {
      ...g.options.diffs,
      [`${other.mergeBaseSha}..${HEAD_SHA}`]: SYNTHETIC_DIFF.split('diff --git a/src/new.ts')[0] ?? '',
    }
    const store = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), g, now)
    const first = await store.ensure(DIFF)
    const rebuilt = await store.ensure(other)
    expect(rebuilt.files.map(f => f.key)).toEqual(['src_app_ts'])
    expect(store.derivedDir(other)).not.toBe(store.derivedDir(DIFF))
    // The first merge base's diff is still on disk, untouched by the second build.
    expect(await store.read(DIFF)).toEqual(first)
    expect(await store.read(other)).toEqual(rebuilt)
    expect(() => store.derivedDir({ headSha: HEAD_SHA, mergeBaseSha: '../x' })).toThrow('not a commit sha')
  })

  it('reads lines from materialized files and refuses traversal', async () => {
    const store = createDerivedStore(createCanvasStore(dir, createFakeGit(), null), git(), now)
    await store.ensure(DIFF)
    expect(await store.readLines(DIFF, 'head', 'src/app.ts', 3, 4)).toEqual([
      'export function run() {',
      '  return a() + b()',
    ])
    expect(await store.readLines(DIFF, 'base', 'src/app.ts', 1, 99)).toEqual([
      "import { a } from './a'",
      'export function run() {',
      '  return a()',
      '}',
    ])
    expect(await store.readLines(DIFF, 'base', 'src/gone.ts', 1, 5)).toEqual([
      'export const old = 1',
      '// bye',
    ])
    expect(await store.readLines(DIFF, 'head', 'src/missing.ts', 1, 2)).toBeNull()
    expect(await store.readLines(DIFF, 'head', '../../package.json', 1, 2)).toBeNull()
  })
})

describe('pr-store and state-store', () => {
  it('caches pr.json and comments.json per PR and lists recent PRs newest first', async () => {
    const prs = createPrStore(dir, null)
    expect(await prs.readPr(42)).toBeNull()
    expect(await prs.readComments(42)).toBeNull()
    expect(await prs.listRecent(5)).toEqual([])
    const pr = syntheticArtifact().pr
    await prs.writePr(42, pr)
    await prs.writePr(7, { ...pr, number: 7, title: 'older' })
    await prs.refreshComments(42, async () => ({
      payload: emptyComments(HEAD_SHA, '2026-09-10T12:00:00.000Z'),
      warnings: [],
    }))
    expect(await prs.readPr(42)).toEqual(pr)
    expect(await prs.readComments(42)).toEqual(emptyComments(HEAD_SHA, '2026-09-10T12:00:00.000Z'))
    await mkdir(path.join(dir, 'prs', 'not-a-number'))
    await mkdir(path.join(dir, 'prs', '99'))
    await writeFile(path.join(dir, 'prs', '99', 'pr.json'), '{"broken":')
    const recent = await prs.listRecent(5)
    expect(recent.map(r => r.number).sort((a, b) => a - b)).toEqual([7, 42])
    expect(recent.every(r => typeof r.updatedAt === 'string' && r.title.length > 0)).toBe(true)
    expect((await prs.listRecent(1)).length).toBe(1)
  })

  it('refuses invalid PR numbers and meta filed under the wrong one', async () => {
    const prs = createPrStore(dir, null)
    expect(() => prs.prDir(0)).toThrow(/not a pull request number/)
    await expect(prs.writePr(7, syntheticArtifact().pr)).rejects.toThrow(/cannot hold the meta of/)
  })

  it('files each local review under its own directory, out of the recent list', async () => {
    const prs = createPrStore(dir, null)
    const pr = { ...syntheticArtifact().pr, number: null, title: 'Uncommitted work on feature' }
    for (const key of LOCAL_KEYS) {
      await prs.writePr(key, { ...pr, title: key })
      await prs.writeLocalTarget(key, { kind: 'local', base: 'origin/main', source: key })
      expect(prs.prDir(key)).toBe(path.join(dir, 'prs', key))
      expect(await prs.readPr(key)).toMatchObject({ title: key })
      expect(await prs.readLocalTarget(key)).toEqual({ kind: 'local', base: 'origin/main', source: key })
    }
    // The two reviews never read each other's files.
    expect(await prs.readPr('branch')).not.toEqual(await prs.readPr('uncommitted'))
    expect(await prs.listRecent(5)).toEqual([])
  })

  it('reads state.json or falls back to defaults for missing, invalid JSON, and old shapes', async () => {
    const prs = createPrStore(dir, null)
    const state = createStateStore(stateFiles(prs), now)
    expect(await state.read(42)).toEqual(emptyState('2026-09-10T12:00:00.000Z'))
    const file = path.join(prs.prDir(42), 'state.json')
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, '{ not json')
    expect(await state.read(42)).toEqual(emptyState('2026-09-10T12:00:00.000Z'))
    await writeFile(
      file,
      JSON.stringify({ version: 1, reviewed: { 'layer:run-path': true }, updatedAt: 'x' })
    )
    expect(await state.read(42)).toEqual(emptyState('2026-09-10T12:00:00.000Z'))
    const good = { ...emptyState('2026-09-01T00:00:00.000Z'), reviewed: { 'layer:run-path': true as const } }
    await writeJsonAtomic(file, good)
    expect(await state.read(42)).toEqual(good)
    await rm(file)
    await mkdir(file)
    await expect(state.read(42)).rejects.toThrow()
  })
})

it('merges comments from independent store instances and leaves an absent cache for a full fetch', async () => {
  const server = createPrStore(dir, null)
  const cli = createPrStore(dir, null)
  const comment = {
    id: 6001,
    author: 'octocat',
    body: 'original',
    url: 'https://github.com/acme/widgets/pull/42#issuecomment-6001',
    createdAt: '2026-09-10T12:00:00Z',
    updatedAt: '2026-09-10T12:00:00Z',
  }
  await cli.postComments(42, async () => ({ result: comment, comments: [{ kind: 'issue', comment }] }))
  expect(await server.readComments(42)).toBeNull()
  await server.refreshComments(42, async () => ({
    payload: { ...emptyComments(HEAD_SHA, comment.createdAt), issueComments: [comment] },
    warnings: [],
  }))
  await Promise.all([
    server.postComments(42, async () => ({
      result: undefined,
      comments: [{ kind: 'issue', comment: { ...comment, id: 6002, body: 'ordinary' } }],
    })),
    cli.postComments(42, async () => ({
      result: undefined,
      comments: [{ kind: 'issue', comment: { ...comment, body: 'updated canvas' } }],
    })),
  ])
  expect((await server.readComments(42))?.issueComments).toEqual([
    { ...comment, body: 'updated canvas' },
    { ...comment, id: 6002, body: 'ordinary' },
  ])
})
