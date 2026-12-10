// @vitest-environment node
// How much coverage the canvas comment carries at GitHub's 65,536-character limit: all of it, all
// but the test names, none, or none after the comment came out too large with it.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { deflateSync } from 'fflate'
import type { CanvasManifest } from '../contract/canvas-manifest.js'
import { type CanvasCoverage, CanvasCoverageSchema } from '../contract/coverage.js'
import { trimTests } from '../test-coverage/encode.js'
import { makeTestContext, TEST_REPO, type TestContext } from '../testing/fakes.js'
import { BASE_SHA, HEAD_SHA, syntheticArtifact } from '../testing/synthetic.js'
import { readCanvasComment } from './comment.js'
import { fitCoverage, shareCanvasOnPr, sharedCoverageChars } from './share.js'
import { readCanvasZip } from './zip.js'

const GITHUB_LIMIT = 65_536
const TRIMMED_NOTE =
  "Test names were left out of this canvas's coverage because they didn't fit the comment size limit."
const DROPPED_NOTE = "Test coverage was left out of this canvas because it didn't fit the comment size limit."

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

/** Hex that deflate cannot shrink much, so sizes grow with the counts asked for. */
function noise(seed: string): string {
  return createHash('sha256').update(seed).digest('hex')
}

/** Coverage of `files` changed files, whose lines name `tests` tests in sets of 20. */
function coverage(opts: { tests: number; files: number }): CanvasCoverage {
  const tests = Array.from({ length: opts.tests }, (_, i) => `test_${noise(`test ${i}`)}`)
  const testSets: Array<{ ids: number[] }> = []
  for (let i = 0; i < tests.length; i += 20) {
    testSets.push({ ids: Array.from({ length: Math.min(20, tests.length - i) }, (_, k) => i + k) })
  }
  const files: Record<string, unknown> = {}
  for (let f = 0; f < opts.files; f++) {
    files[`src/${noise(`file ${f}`)}.ts`] = {
      source: 'report',
      status: 'ok',
      lines: [1],
      states: 'c',
      hits: [1],
      sets: [f % testSets.length],
    }
  }
  return CanvasCoverageSchema.parse({
    version: 1,
    collectedAt: '2026-09-10T11:00:00.000Z',
    tools: ['lcov'],
    reports: ['lcov.info'],
    tests,
    testSets,
    files,
  })
}

const SMALL = coverage({ tests: 1, files: 1 })
/** Over a quarter of the limit with its test names, well under it without them. */
const MANY_NAMES = coverage({ tests: 1000, files: 1 })
/** Over the whole limit even without test names. */
const MANY_FILES = coverage({ tests: 1, files: 2000 })

let t: TestContext
let bodies: string[]

async function setUp(stored: CanvasCoverage | null, limit = GITHUB_LIMIT): Promise<void> {
  t = await makeTestContext()
  bodies = []
  await t.ctx.canvases.write(HEAD_SHA, syntheticArtifact(), manifest())
  await t.ctx.canvases.writeCoverage(HEAD_SHA, stored)
  t.ctx.config.host = {
    ...t.ctx.config.host,
    canvasCommentLimit: limit,
    shareCanvas: async (_client, _repo, _number, body) => {
      bodies.push(body)
      return {
        id: 1,
        author: 'octocat',
        body,
        createdAt: '2026-09-10T12:00:00.000Z',
        updatedAt: '2026-09-10T12:00:00.000Z',
        url: 'https://github.com/acme/widgets/pull/42#issuecomment-1',
      }
    },
  }
}

afterEach(async () => {
  await t?.cleanup()
})

/** The coverage the posted comment's zip carries. */
function sharedCoverage(body: string): CanvasCoverage | undefined {
  return readCanvasZip(readCanvasComment(body)!.bytes).coverage
}

describe('fitCoverage', () => {
  it('keeps coverage that takes at most a quarter of the limit', () => {
    const chars = sharedCoverageChars(SMALL)
    expect(fitCoverage(SMALL, chars * 4)).toEqual({ coverage: SMALL, shared: 'full' })
    expect(fitCoverage(SMALL, chars * 4 - 1).shared).not.toBe('full')
  })

  it('keeps the copy without test names when that takes at most a quarter, and none past that', () => {
    const chars = sharedCoverageChars(trimTests(MANY_NAMES))
    expect(fitCoverage(MANY_NAMES, chars * 4)).toEqual({ coverage: trimTests(MANY_NAMES), shared: 'trimmed' })
    expect(fitCoverage(MANY_NAMES, chars * 4 - 1)).toEqual({ coverage: null, shared: 'dropped' })
    expect(fitCoverage(MANY_FILES, GITHUB_LIMIT)).toEqual({ coverage: null, shared: 'dropped' })
  })

  it('measures coverage as the base64 of its compressed JSON', () => {
    for (const value of [SMALL, MANY_NAMES]) {
      const deflated = deflateSync(new TextEncoder().encode(JSON.stringify(value)), { level: 6 })
      const base64 = Buffer.from(deflated).toString('base64').replace(/=+$/, '').length
      expect(Math.abs(sharedCoverageChars(value) - base64)).toBeLessThan(1)
    }
  })
})

describe('shareCanvasOnPr with coverage', () => {
  it('shares all of the coverage that fits, with no note', async () => {
    await setUp(SMALL)
    const sharing = await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)
    expect(sharing).toEqual({
      status: 'shared',
      url: 'https://github.com/acme/widgets/pull/42#issuecomment-1',
      coverage: 'full',
    })
    expect(sharedCoverage(bodies[0]!)).toEqual(SMALL)
    expect(bodies[0]!.endsWith('-->')).toBe(true)
  })

  it('says nothing about coverage for a canvas that has none', async () => {
    await setUp(null)
    expect(await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)).toEqual({
      status: 'shared',
      url: 'https://github.com/acme/widgets/pull/42#issuecomment-1',
    })
    expect(sharedCoverage(bodies[0]!)).toBeUndefined()
  })

  it('leaves the test names out when only they make the coverage too large', async () => {
    await setUp(MANY_NAMES)
    expect(await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)).toMatchObject({ coverage: 'trimmed' })
    const shared = sharedCoverage(bodies[0]!)
    expect(shared?.trimmed).toBe('tests')
    expect(shared?.tests).toBeUndefined()
    expect(shared?.files).toEqual({
      [Object.keys(MANY_NAMES.files)[0]!]: expect.not.objectContaining({ sets: expect.anything() }),
    })
    expect(bodies[0]!.endsWith(`-->\n\n${TRIMMED_NOTE}`)).toBe(true)
    // The canvas keeps its whole coverage; only the comment's copy is trimmed.
    expect(await t.ctx.canvases.readCoverage(HEAD_SHA)).toEqual(MANY_NAMES)
  })

  it('leaves the coverage out when it is too large even without test names', async () => {
    await setUp(MANY_FILES)
    expect(await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)).toMatchObject({ coverage: 'dropped' })
    expect(sharedCoverage(bodies[0]!)).toBeUndefined()
    expect(bodies[0]!.endsWith(`-->\n\n${DROPPED_NOTE}`)).toBe(true)
    expect(bodies[0]!.length).toBeLessThanOrEqual(GITHUB_LIMIT)
  })

  it('leaves the coverage out when the canvas and the coverage together pass the limit', async () => {
    await setUp(SMALL, 1_000_000)
    await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)
    const withCoverage = bodies[0]!.length
    await setUp(SMALL, withCoverage - 1)
    expect(await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)).toMatchObject({
      status: 'shared',
      coverage: 'dropped',
    })
    expect(sharedCoverage(bodies[0]!)).toBeUndefined()
    expect(bodies[0]!.endsWith(DROPPED_NOTE)).toBe(true)
  })

  it('fails as before when the canvas does not fit even without coverage', async () => {
    await setUp(SMALL, 10)
    const sharing = await shareCanvasOnPr(t.ctx, HEAD_SHA, 42)
    expect(sharing).toMatchObject({ status: 'failed', warning: expect.stringContaining('host limit is 10') })
    expect(bodies).toEqual([])
  })

  it('shares the whole coverage with keepCoverage, and exports it when the comment is too large', async () => {
    await setUp(MANY_NAMES)
    expect(await shareCanvasOnPr(t.ctx, HEAD_SHA, 42, { keepCoverage: true })).toMatchObject({
      coverage: 'full',
    })
    expect(sharedCoverage(bodies[0]!)).toEqual(MANY_NAMES)
    expect(bodies[0]!.endsWith('-->')).toBe(true)

    await setUp(MANY_FILES)
    const sharing = await shareCanvasOnPr(t.ctx, HEAD_SHA, 42, { keepCoverage: true })
    expect(sharing.status).toBe('failed')
    if (sharing.status !== 'failed') throw new Error('expected the export fallback')
    expect(readCanvasZip(await readFile(sharing.zipPath)).coverage).toEqual(MANY_FILES)
    expect(bodies).toEqual([])
  })
})
