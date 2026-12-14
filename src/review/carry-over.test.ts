// @vitest-environment node
import type { Pr } from '../contract/review-artifact.js'
import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../git/diff-collector.js'
import { DEFAULT_PROJECT_CONFIG, type ProjectConfig } from '../project-config.js'
import type { Derived } from '../store/derived-store.js'
import {
  createFakeGit,
  type FakeGit,
  type FakeGitOptions,
  makeTestContext,
  type TestContext,
} from '../testing/fakes.js'
import {
  BASE_SHA,
  HEAD_SHA,
  SYNTHETIC_BLOBS,
  SYNTHETIC_DIFF,
  SYNTHETIC_DIFF_MOVED_BY_BASE,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { samePatches } from '../../static/js/diff-identity.js'
import { lookupCanvas, standsForHead } from './carry-over.js'

/** The commit the canvas describes; the pull request moved on to HEAD_SHA afterwards. */
const OLD = 'e'.repeat(40)
const FORCE_PUSHED = 'f'.repeat(40)
const STRICT: ProjectConfig = {
  ...DEFAULT_PROJECT_CONFIG,
  canvas: { keepForIdenticalDiff: false, incremental: true },
}
const PR: Pr = { ...syntheticArtifact().pr, headSha: HEAD_SHA }
const CANVAS = { headSha: OLD, mergeBaseSha: BASE_SHA }

/** The derived diffs as the store builds them from a unified diff. */
function derivedOf(diff: string): Derived {
  const collected = parseUnifiedDiff(diff)
  return { files: collected.map(toFileEntry), patches: toPatchMap(collected) }
}

/** OLD changed SYNTHETIC_DIFF; the head's diff is `headDiff`. Both commits are in the clone. */
function history(headDiff: string): FakeGitOptions {
  return {
    refs: { head: HEAD_SHA, old: OLD, base: BASE_SHA },
    ancestors: { [`${OLD}..${HEAD_SHA}`]: true },
    counts: { [`${OLD}..${HEAD_SHA}`]: 3 },
    diffs: { [`${BASE_SHA}..${OLD}`]: SYNTHETIC_DIFF, [`${BASE_SHA}..${HEAD_SHA}`]: headDiff },
    blobs: SYNTHETIC_BLOBS,
  }
}

describe('samePatches', () => {
  it('is identity: the same changed lines in moved hunks are another diff', () => {
    const canvas = derivedOf(SYNTHETIC_DIFF)
    expect(samePatches(canvas, derivedOf(SYNTHETIC_DIFF))).toBe(true)
    expect(samePatches(canvas, derivedOf(SYNTHETIC_DIFF_MOVED_BY_BASE))).toBe(false)
    expect(samePatches(canvas, derivedOf(SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')))).toBe(
      false
    )
  })

  it('reads the paths, so a file renamed to a name with the same key is another diff', () => {
    // The file the change adds, under another name: `src/new.ts` and `src/new-ts` share the key `src_new_ts`.
    const renamed = derivedOf(SYNTHETIC_DIFF.replaceAll('src/new.ts', 'src/new-ts'))
    expect(Object.keys(renamed.patches)).toEqual(Object.keys(derivedOf(SYNTHETIC_DIFF).patches))
    expect(samePatches(derivedOf(SYNTHETIC_DIFF), renamed)).toBe(false)
  })

  it('reads the patches, so a file the diff no longer touches is another diff', () => {
    const canvas = derivedOf(SYNTHETIC_DIFF)
    // The same diff without its first file, as after a commit that puts that file back.
    const [dropped, ...files] = canvas.files
    const { [dropped!.key]: _patch, ...patches } = canvas.patches
    const fewer: Derived = { files, patches }
    expect(samePatches(canvas, fewer)).toBe(false)
    expect(samePatches(fewer, canvas)).toBe(false)
  })

  it('reads binary blob ids, so replacing a binary file is another diff and missing ids never match', () => {
    const canvas = derivedOf(SYNTHETIC_DIFF)
    const replaced = derivedOf(SYNTHETIC_DIFF.replace('index 7777777..8888888', 'index 7777777..9999999'))
    expect(samePatches(canvas, replaced)).toBe(false)
    // A binary entry cached before blobIds existed cannot be proved identical.
    const withoutIds: Derived = {
      files: canvas.files.map(({ blobIds: _blobIds, ...rest }) => rest),
      patches: canvas.patches,
    }
    expect(samePatches(withoutIds, canvas)).toBe(false)
    expect(samePatches(withoutIds, withoutIds)).toBe(false)
  })
})

describe('standsForHead and lookupCanvas', () => {
  let t: TestContext
  let git: FakeGit
  afterEach(() => t?.cleanup())

  async function context(options: FakeGitOptions, config = DEFAULT_PROJECT_CONFIG): Promise<TestContext> {
    git = createFakeGit(options)
    t = await makeTestContext({ git, projectConfig: { config, warnings: [], source: null } })
    return t
  }

  it('the head stands for itself whatever the setting says', async () => {
    await context(history(SYNTHETIC_DIFF_MOVED_BY_BASE), STRICT)
    expect(await standsForHead(t.ctx, PR, { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA })).toBe(true)
    expect(git.calls).toEqual([])
  })

  it('reads the head from another merge base like any other diff: current only when identical', async () => {
    const RETARGETED = '9'.repeat(40)
    const moved = { ...PR, mergeBaseSha: RETARGETED }
    await context(history(SYNTHETIC_DIFF))
    Object.assign(git.options.refs ?? {}, { release: RETARGETED })
    git.options.diffs = { ...git.options.diffs, [`${RETARGETED}..${HEAD_SHA}`]: SYNTHETIC_DIFF_MOVED_BY_BASE }
    expect(await standsForHead(t.ctx, moved, { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA })).toBe(false)
    await t.ctx.canvases.write(HEAD_SHA, syntheticArtifact(), manifestOf(HEAD_SHA), 42)
    expect(await lookupCanvas(t.ctx, 42, moved)).toEqual({
      status: 'stale',
      headSha: HEAD_SHA,
      relation: 'other-base',
      canvasMergeBaseSha: BASE_SHA,
      currentMergeBaseSha: RETARGETED,
    })
    expect(await lookupCanvas(t.ctx, 42, PR)).toEqual({ status: 'ready', headSha: HEAD_SHA })
    // A new base that leaves the diff byte for byte the same keeps the canvas, as a push would.
    const SAME_DIFF = '8'.repeat(40)
    Object.assign(git.options.refs ?? {}, { renamed: SAME_DIFF })
    git.options.diffs = { ...git.options.diffs, [`${SAME_DIFF}..${HEAD_SHA}`]: SYNTHETIC_DIFF }
    expect(await lookupCanvas(t.ctx, 42, { ...PR, mergeBaseSha: SAME_DIFF })).toEqual({
      status: 'ready',
      headSha: HEAD_SHA,
    })
    await t.cleanup()
    await context(history(SYNTHETIC_DIFF), STRICT)
    expect(await standsForHead(t.ctx, moved, { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA })).toBe(false)
    expect(git.calls).toEqual([])
  })

  it('another commit stands for the head when the diffs are identical, whatever lies between them', async () => {
    await context(history(SYNTHETIC_DIFF))
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(true)
    // The diffs were built from the clone; ancestry and commit counts were never asked for.
    expect(git.calls.map(c => c[0])).not.toContain('merge-base')
    expect(git.calls.map(c => c[0])).not.toContain('rev-list')
  })

  it('keeps the strict reading for a diff that differs, the setting off, or a commit not in the clone', async () => {
    await context(history(SYNTHETIC_DIFF_MOVED_BY_BASE))
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(false)
    await t.cleanup()
    await context(history(SYNTHETIC_DIFF), STRICT)
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(false)
    expect(git.calls).toEqual([])
    await t.cleanup()
    // The canvas's commit is not in the clone, so its diff cannot be built.
    await context({ ...history(SYNTHETIC_DIFF), refs: { head: HEAD_SHA, base: BASE_SHA } })
    expect(await standsForHead(t.ctx, PR, { headSha: FORCE_PUSHED, mergeBaseSha: BASE_SHA })).toBe(false)
  })

  it('does not carry a canvas over to a head whose commit messages settle other decisions', async () => {
    const DECIDED = 'd'.repeat(40)
    const REBASED = 'c'.repeat(40)
    const decision = (sha: string) => ({
      sha,
      authorEmail: 'a@example.com',
      date: '2026-11-24',
      values: ['src/a.ts:1 Keep it.'],
    })
    // A commit after the canvas's, changing no code, added the line: the canvas does not show it.
    await context({
      ...history(SYNTHETIC_DIFF),
      keyedLines: { [`${BASE_SHA}..${HEAD_SHA}`]: [decision(DECIDED)] },
    })
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(false)
    // The line came before the canvas's commit, so both ranges list it.
    Object.assign(git.options.keyedLines ?? {}, { [`${BASE_SHA}..${OLD}`]: [decision(DECIDED)] })
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(true)
    // A canvas of the history before a rebase: the same line under another commit still matches.
    Object.assign(git.options.refs ?? {}, { rebased: REBASED })
    Object.assign(git.options.diffs ?? {}, { [`${BASE_SHA}..${REBASED}`]: SYNTHETIC_DIFF })
    Object.assign(git.options.keyedLines ?? {}, { [`${BASE_SHA}..${REBASED}`]: [decision(REBASED)] })
    expect(await standsForHead(t.ctx, PR, { headSha: REBASED, mergeBaseSha: BASE_SHA })).toBe(true)
    // The clone lost the commits: the diffs built earlier are still read, the messages cannot be.
    git.commitExists = async () => false
    expect(await t.ctx.derived.readOrBuild(CANVAS)).not.toBeNull()
    git.commitKeyedLines = async () => Promise.reject(new Error('fatal: bad revision'))
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(false)
  })

  it('builds the head diff against its current merge base, so a base that advanced is seen', async () => {
    await context(history(SYNTHETIC_DIFF))
    // The clone still holds the head diff built against BASE_SHA, identical to the canvas's.
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(true)
    // The base advanced under the same head: against the new merge base the hunks moved.
    const advanced = '9'.repeat(40)
    Object.assign(git.options.refs ?? {}, { base: advanced })
    Object.assign(git.options.diffs ?? {}, { [`${advanced}..${HEAD_SHA}`]: SYNTHETIC_DIFF_MOVED_BY_BASE })
    expect(await standsForHead(t.ctx, { ...PR, mergeBaseSha: advanced }, CANVAS)).toBe(false)
  })

  it('does not carry a canvas over on two empty change sets, which match by having nothing to compare', async () => {
    await context({
      refs: { head: HEAD_SHA, old: OLD, base: BASE_SHA },
      diffs: { [`${BASE_SHA}..${OLD}`]: '', [`${BASE_SHA}..${HEAD_SHA}`]: '' },
    })
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(false)
    // The head still stands for itself: the rule only ever compares two different commits.
    expect(await standsForHead(t.ctx, PR, { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA })).toBe(true)
  })

  it('reads a canvas that stands for the head as ready, and names both commits', async () => {
    await context(history(SYNTHETIC_DIFF))
    await t.ctx.canvases.write(OLD, syntheticArtifact(), manifestOf(OLD), 42)
    expect(await lookupCanvas(t.ctx, 42, PR)).toEqual({
      status: 'ready',
      headSha: OLD,
      carriedOver: { canvasHeadSha: OLD, currentHeadSha: HEAD_SHA, commitsBehind: 3 },
    })
    await t.cleanup()
    await context(history(SYNTHETIC_DIFF_MOVED_BY_BASE))
    await t.ctx.canvases.write(OLD, syntheticArtifact(), manifestOf(OLD), 42)
    expect(await lookupCanvas(t.ctx, 42, PR)).toEqual({
      status: 'stale',
      headSha: OLD,
      relation: 'ancestor',
      commitsBehind: 3,
    })
  })

  it('carries a canvas over to a head that does not contain its commit, such as after a rebase', async () => {
    await context({
      ...history(SYNTHETIC_DIFF),
      refs: { head: HEAD_SHA, rebased: FORCE_PUSHED, base: BASE_SHA },
    })
    git.options.diffs = { ...git.options.diffs, [`${BASE_SHA}..${FORCE_PUSHED}`]: SYNTHETIC_DIFF }
    await t.ctx.canvases.write(FORCE_PUSHED, syntheticArtifact(), manifestOf(FORCE_PUSHED), 42)
    expect(await lookupCanvas(t.ctx, 42, PR)).toEqual({
      status: 'ready',
      headSha: FORCE_PUSHED,
      carriedOver: { canvasHeadSha: FORCE_PUSHED, currentHeadSha: HEAD_SHA },
    })
  })

  it('takes a branch review’s canvas off the head’s line only when it stands for the head', async () => {
    // A branch reviewed, rebased, then opened as the pull request: the identical diff carries over.
    // Another diff is any local branch's canvas, not an outdated one of this pull request.
    for (const [diff, expected] of [
      [
        SYNTHETIC_DIFF,
        {
          status: 'ready',
          headSha: FORCE_PUSHED,
          carriedOver: { canvasHeadSha: FORCE_PUSHED, currentHeadSha: HEAD_SHA },
        },
      ],
      [SYNTHETIC_DIFF_MOVED_BY_BASE, { status: 'missing' }],
    ] as const) {
      await context({
        ...history(SYNTHETIC_DIFF),
        refs: { head: HEAD_SHA, rebased: FORCE_PUSHED, base: BASE_SHA },
      })
      git.options.diffs = { ...git.options.diffs, [`${BASE_SHA}..${FORCE_PUSHED}`]: diff }
      const { prNumber: _none, ...branchReview } = manifestOf(FORCE_PUSHED)
      await t.ctx.canvases.write(FORCE_PUSHED, syntheticArtifact(), branchReview)
      expect(await lookupCanvas(t.ctx, 42, PR)).toEqual(expected)
      await t.cleanup()
    }
  })

  it('does not carry a canvas over when a commit only replaces a binary file', async () => {
    const replacedBinary = SYNTHETIC_DIFF.replace('index 7777777..8888888', 'index 7777777..9999999')
    await context(history(replacedBinary))
    expect(await standsForHead(t.ctx, PR, CANVAS)).toBe(false)
    await t.ctx.canvases.write(OLD, syntheticArtifact(), manifestOf(OLD), 42)
    expect(await lookupCanvas(t.ctx, 42, PR)).toEqual({
      status: 'stale',
      headSha: OLD,
      relation: 'ancestor',
      commitsBehind: 3,
    })
  })
})

function manifestOf(headSha: string) {
  return {
    formatVersion: 1 as const,
    tool: { name: 'pr-review', version: '0.1.0' },
    repo: syntheticArtifact().pr.repo,
    prNumber: 42,
    headSha,
    mergeBaseSha: BASE_SHA,
    baseRef: 'main',
    headRef: 'feat/b',
    generatedAt: '2026-09-10T11:00:00.000Z',
    generator: { agent: 'claude', harness: 'claude-code' as const, attempts: 1 },
  }
}
