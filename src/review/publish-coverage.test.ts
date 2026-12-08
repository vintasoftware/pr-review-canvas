// @vitest-environment node
// `publish` reading coverage reports from a checkout on disk: what it stores as coverage.json, what
// its JSON result and its stderr line say, and that the canvas is published whatever the reports
// hold. The clone is the fake git of PR #42, whose head blobs the checkout's files match.
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { runPublish, type CliIo } from '../commands.js'
import { CanvasCoverageSchema } from '../contract/coverage.js'
import { makeTempDir, makeTestContext, type TestContext } from '../testing/fakes.js'
import {
  ghFor42,
  gitFor42,
  HEAD_SHA,
  SYNTHETIC_BLOBS,
  SYNTHETIC_DIFF,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { artifactToModelOutput } from './normalize.js'
import { prepare } from './prepare.js'

const BASIS_SHA = 'c'.repeat(40)
const APP = SYNTHETIC_BLOBS[`${HEAD_SHA}:src/app.ts`]!
/** When the tests ran, in seconds: an hour ago, after the checkout's files were last written. */
const TESTS_RAN = Math.floor(Date.now() / 1000) - 3600
const TEST_NAME = 'tests/test_app.py::test_run_adds_b'

/** A coverage.py report for src/app.ts, whose added lines are 2, 4 and 12. */
const COVERAGE_PY = JSON.stringify({
  meta: { format: 3, version: '7.18.0', show_contexts: true },
  files: {
    'src/app.ts': {
      executed_lines: [1, 2, 3, 4],
      missing_lines: [12],
      excluded_lines: [],
      contexts: { '2': [`${TEST_NAME}|run`], '4': [`${TEST_NAME}|run`] },
    },
  },
})

let t: TestContext
let checkout: string
let canvasDir: string

async function put(rel: string, content: string, seconds = TESTS_RAN - 60): Promise<void> {
  const file = path.join(checkout, rel)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
  await utimes(file, seconds, seconds)
}

async function setUp(blobs: Record<string, string> = {}): Promise<void> {
  checkout = await makeTempDir('pr-review-publish-coverage-')
  t = await makeTestContext({
    git: gitFor42({ diff: SYNTHETIC_DIFF, blobs: { ...SYNTHETIC_BLOBS, ...blobs } }),
    gh: ghFor42(),
  })
  canvasDir = (await prepare(t.ctx, { kind: 'pr', number: 42 }, { force: false, log: () => undefined }))
    .canvasDir
  t.ctx.config.repoRoot = checkout
  await writeFile(
    path.join(canvasDir, 'model.json'),
    JSON.stringify(artifactToModelOutput(syntheticArtifact()))
  )
  await put('src/app.ts', APP)
}

afterEach(async () => {
  await t?.cleanup()
  await rm(checkout, { recursive: true, force: true })
})

async function published(...flags: string[]): Promise<{ json: Record<string, unknown>; err: string[] }> {
  const out: string[] = []
  const err: string[] = []
  const io: CliIo = { stdout: line => out.push(line), stderr: line => err.push(line), json: true }
  const argv = [canvasDir, '--agent', 'claude', '--harness', 'claude-code', ...flags]
  expect(await runPublish(t.ctx, argv, io)).toBe(0)
  const json = JSON.parse(out.at(-1)!) as Record<string, unknown>
  expect(json['status']).toBe('published')
  return { json, err }
}

/** Makes the prepared canvas an incremental one, built on the canvas of BASIS_SHA. */
async function builtOnBasis(): Promise<void> {
  const contextFile = path.join(canvasDir, 'context.json')
  const context = JSON.parse(await readFile(contextFile, 'utf8')) as Record<string, unknown>
  context['basis'] = {
    canvasSha: BASIS_SHA,
    reviewJsonPath: path.join(t.ctx.canvases.canvasDir(BASIS_SHA), 'review.json'),
    files: { unchanged: ['src/app.ts'], changed: [], added: [], removed: [] },
    layers: [],
    points: [],
  }
  await writeFile(contextFile, JSON.stringify(context))
}

async function stored(): Promise<unknown> {
  return t.ctx.canvases.readCoverage(HEAD_SHA)
}

describe('publish with coverage reports', () => {
  it('stores the coverage of a fresh report, and prints counts but no test name', async () => {
    await setUp()
    await put('coverage.json', COVERAGE_PY, TESTS_RAN)
    const { json, err } = await published()
    expect(json['coverage']).toStrictEqual({ files: 1, stale: 0, carried: 0, tools: ['coverage.py'] })
    expect(err[0]).toBe('coverage: 1 file from coverage.py')
    expect(err.join('\n')).not.toContain('test_run_adds_b')
    expect(await stored()).toStrictEqual({
      version: 1,
      collectedAt: '2026-09-10T12:00:00.000Z',
      tools: ['coverage.py'],
      reports: ['coverage.json'],
      tests: [TEST_NAME],
      testSets: [{ ids: [0] }],
      files: {
        'src/app.ts': {
          source: 'report',
          status: 'ok',
          lines: [2, 2, 8],
          states: 'ccu',
          hits: [-1, -1, 0],
          sets: [0, 0, -1],
        },
      },
    })
    // Stored compact: the size on disk is the size the 512 KB limit counts.
    const text = await readFile(path.join(t.ctx.canvases.canvasDir(HEAD_SHA), 'coverage.json'), 'utf8')
    expect(text).toBe(JSON.stringify(CanvasCoverageSchema.parse(JSON.parse(text))))
  })

  it('marks a file edited since the tests ran as stale', async () => {
    await setUp()
    await put('coverage.json', COVERAGE_PY, TESTS_RAN)
    await put('src/app.ts', `${APP}// edited\n`, TESTS_RAN + 60)
    const { json, err } = await published()
    expect(json['coverage']).toStrictEqual({
      files: 1,
      stale: 1,
      carried: 0,
      tools: [],
      reason: 'every file is stale',
    })
    expect(err[0]).toBe('coverage: 1 file (1 stale); every file is stale')
    expect(await stored()).toMatchObject({ files: { 'src/app.ts': { source: 'report', status: 'stale' } } })
  })

  it('carries the coverage of the basis canvas over to a file the head left as it was', async () => {
    await setUp({ [`${BASIS_SHA}:src/app.ts`]: APP })
    await builtOnBasis()
    const basis = CanvasCoverageSchema.parse({
      version: 1,
      collectedAt: '2026-09-01T12:00:00.000Z',
      tools: ['lcov'],
      reports: ['coverage/lcov.info'],
      files: { 'src/app.ts': { source: 'report', status: 'ok', lines: [2], states: 'c', hits: [3] } },
    })
    await t.ctx.canvases.writeCoverage(BASIS_SHA, basis)
    const { json, err } = await published()
    expect(json['coverage']).toStrictEqual({ files: 1, stale: 0, carried: 1, tools: [] })
    expect(err[0]).toBe('coverage: 1 file (1 carried)')
    expect(await stored()).toMatchObject({
      files: { 'src/app.ts': { source: 'carried', status: 'ok', lines: [2], states: 'c', hits: [3] } },
    })
  })

  it('stores none, and says why, when the checkout has no report', async () => {
    await setUp()
    const { json, err } = await published()
    expect(json['coverage']).toStrictEqual({ files: 0, reason: 'no report found' })
    expect(err[0]).toBe('coverage: none (no report found)')
    expect(await stored()).toBeNull()
  })

  it('reads no report when the project turns coverage off', async () => {
    await setUp()
    await put('coverage.json', COVERAGE_PY, TESTS_RAN)
    const { projectConfig } = t.ctx
    t.ctx.projectConfig = {
      ...projectConfig,
      config: { ...projectConfig.config, coverage: { enabled: false } },
    }
    const { json } = await published()
    expect(json['coverage']).toStrictEqual({ files: 0, reason: 'disabled' })
    expect(await stored()).toBeNull()
  })

  it('skips a report it may not parse, and still publishes', async () => {
    await setUp()
    await put(
      'coverage.xml',
      '<?xml version="1.0"?><!DOCTYPE coverage [<!ENTITY x "y">]><coverage version="1"></coverage>',
      TESTS_RAN
    )
    const { json, err } = await published()
    expect(json['coverage']).toStrictEqual({
      files: 0,
      reason: 'every report was skipped',
      skipped: ['coverage.xml (XML with a document type or entities)'],
    })
    expect(err[0]).toBe(
      'coverage: none (every report was skipped); skipped coverage.xml (XML with a document type or entities)'
    )
  })

  it('removes the coverage an earlier publish of the commit stored when the report is gone', async () => {
    await setUp()
    await put('coverage.json', COVERAGE_PY, TESTS_RAN)
    await published()
    expect(await stored()).not.toBeNull()
    await rm(path.join(checkout, 'coverage.json'))
    await published()
    expect(await stored()).toBeNull()
  })

  it('reports how much coverage the comment carries, and shares all of it with --keep-coverage', async () => {
    await setUp()
    await put('coverage.json', COVERAGE_PY, TESTS_RAN)
    const bodies: string[] = []
    t.ctx.config.host = {
      ...t.ctx.config.host,
      canvasCommentLimit: 1_000_000,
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
    expect((await published()).json['coverage']).toMatchObject({ files: 1, shared: 'full' })
    // One character short of the comment with its coverage: the comment goes without it.
    t.ctx.config.host.canvasCommentLimit = bodies[0]!.length - 1
    const dropped = await published()
    expect(dropped.json['coverage']).toMatchObject({ files: 1, shared: 'dropped' })
    expect(dropped.err[0]).toBe(
      "coverage: 1 file from coverage.py; not shared: it didn't fit the comment size limit"
    )
    const kept = await published('--keep-coverage')
    expect(kept.json['sharing']).toMatchObject({ status: 'failed' })
    expect(kept.json['coverage']).toStrictEqual({ files: 1, stale: 0, carried: 0, tools: ['coverage.py'] })
    expect(bodies).toHaveLength(2)
  })

  it('carries nothing from a basis canvas that has no coverage, or one it cannot read', async () => {
    await setUp({ [`${BASIS_SHA}:src/app.ts`]: APP })
    await builtOnBasis()
    expect((await published()).json['coverage']).toStrictEqual({ files: 0, reason: 'no report found' })
    await mkdir(path.join(t.ctx.canvases.canvasDir(BASIS_SHA), 'coverage.json'), { recursive: true })
    expect((await published()).json['coverage']).toStrictEqual({ files: 0, reason: 'no report found' })
  })
})
