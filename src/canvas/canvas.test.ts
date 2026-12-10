// @vitest-environment node
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import type { CanvasManifest } from '../contract/canvas-manifest.js'
import { type CanvasCoverage, COVERAGE_MAX_BYTES } from '../contract/coverage.js'
import { LIMITS, type ReviewArtifact } from '../contract/review-artifact.js'
import { AppError } from '../server/errors.js'
import { createFakeGit, makeTempDir, makeTestContext, TEST_REPO, type TestContext } from '../testing/fakes.js'
import {
  BASE_SHA,
  HEAD_SHA,
  SYNTHETIC_DIFF,
  SYNTHETIC_DIFF_MOVED_BY_BASE,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { defaultExportDir, exportCanvas, resolveOutPath } from './export.js'
import { importCanvas } from './import.js'
import { buildCanvasZipName, parseCanvasZipName, repoSlug } from './name.js'
import {
  buildCanvasZip,
  CANVAS_ZIP_MAX_BYTES,
  CanvasZipError,
  COVERAGE_ENTRY,
  MANIFEST_ENTRY,
  REVIEW_ENTRY,
  readCanvasZip,
} from './zip.js'

const OTHER_SHA = 'c'.repeat(40)
const CARRIED_SHA = 'e'.repeat(40)
/** The pull request sitting at the commit the canvas was generated for. */
const AT_HEAD = { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }

function manifest(over: Partial<CanvasManifest> = {}): CanvasManifest {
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
    ...over,
  }
}

function artifact(over: Partial<ReviewArtifact> = {}): ReviewArtifact {
  return { ...syntheticArtifact(), generatedAt: '2026-09-10T11:00:00.000Z', ...over }
}

/** A manifest of a canvas generated before the pull request was opened. */
function beforeThePr(over: Partial<CanvasManifest> = {}): CanvasManifest {
  const { prNumber: _none, ...rest } = manifest(over)
  return rest
}

function coverage(): CanvasCoverage {
  return {
    version: 1,
    collectedAt: '2026-09-10T11:00:00.000Z',
    tools: ['lcov'],
    reports: ['lcov.info'],
    tests: ['adds two numbers'],
    testSets: [{ ids: [0] }],
    files: {
      'src/app.ts': { source: 'report', status: 'ok', lines: [2], states: 'c', hits: [1], sets: [0] },
    },
  }
}

/** A canvas zip whose coverage.json holds these bytes. */
function zipWithCoverage(entry: Uint8Array): Uint8Array {
  return zipSync({
    [MANIFEST_ENTRY]: strToU8(JSON.stringify(manifest())),
    [REVIEW_ENTRY]: strToU8(JSON.stringify(artifact())),
    [COVERAGE_ENTRY]: entry,
  })
}

function prWithoutNumber(): ReviewArtifact['pr'] {
  return { ...artifact().pr, number: null }
}

describe('canvas zip name', () => {
  it('builds and parses the PR form and the pre-PR form', () => {
    const withPr = buildCanvasZipName({
      repo: TEST_REPO,
      generatedAt: manifest().generatedAt,
      headSha: HEAD_SHA,
      prNumber: 42,
    })
    const withoutPr = buildCanvasZipName({
      repo: TEST_REPO,
      generatedAt: manifest().generatedAt,
      headSha: HEAD_SHA,
    })
    expect(withPr).toBe('pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip')
    expect(withoutPr).toBe('ref-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip')
    expect(parseCanvasZipName(withPr, TEST_REPO)).toEqual({ prNumber: 42, shaPrefix: 'aaaaaaaa' })
    expect(parseCanvasZipName(withoutPr, TEST_REPO)).toEqual({ shaPrefix: 'aaaaaaaa' })
  })

  it('normalizes generation time to UTC seconds and sorts by time before commit hash', () => {
    const opts = { repo: TEST_REPO, headSha: HEAD_SHA, prNumber: 42 }
    const normalized = buildCanvasZipName({ ...opts, generatedAt: '2026-09-10T08:00:00.987-03:00' })
    expect(normalized).toBe('pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip')
    const times = ['2027-01-01T00:00:00Z', '2026-12-31T23:59:59Z', '2026-09-10T11:00:01Z']
    const names = times.map((generatedAt, i) =>
      buildCanvasZipName({
        ...opts,
        generatedAt,
        headSha: String(i).repeat(40),
      })
    )
    expect([...names].sort()).toEqual([...names].reverse())
  })

  it('slugs characters a file name should not carry', () => {
    const repo = { owner: 'Vinta.Software', name: 'building_blocks' }
    expect(repoSlug(repo)).toBe('vinta-software-building-blocks')
    const name = buildCanvasZipName({
      repo,
      generatedAt: manifest().generatedAt,
      headSha: HEAD_SHA,
      prNumber: 7,
    })
    expect(name).toBe('pr-7-20260910T110000Z-aaaaaaaa-vinta-software-building-blocks-canvas.zip')
    expect(parseCanvasZipName(name, repo)).toEqual({ prNumber: 7, shaPrefix: 'aaaaaaaa' })
  })

  it('refuses a name for another repo, another tool, a bad sha, or another extension', () => {
    expect(parseCanvasZipName('pr-42-20260910T110000Z-aaaaaaaa-other-repo-canvas.zip', TEST_REPO)).toBeNull()
    expect(parseCanvasZipName('logs-acme-widgets-pr42-aaaaaaa.zip', TEST_REPO)).toBeNull()
    expect(
      parseCanvasZipName('pr-42-20260910T110000Z-zzzzzzzz-acme-widgets-canvas.zip', TEST_REPO)
    ).toBeNull()
    expect(
      parseCanvasZipName('pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.tar', TEST_REPO)
    ).toBeNull()
    expect(parseCanvasZipName('ref-20260910T110000Z-aaaaaaaaa-acme-widgets-canvas.zip', TEST_REPO)).toBeNull()
  })
})

describe('canvas zip codec', () => {
  it('round-trips the manifest and the artifact', () => {
    const bytes = buildCanvasZip(manifest(), artifact())
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04])
    expect(readCanvasZip(bytes)).toEqual({ manifest: manifest(), artifact: artifact(), prNumber: 42 })
  })

  it('round-trips coverage.json, written compact', () => {
    const bytes = buildCanvasZip(manifest(), artifact(), coverage())
    expect(readCanvasZip(bytes)).toEqual({
      manifest: manifest(),
      artifact: artifact(),
      prNumber: 42,
      coverage: coverage(),
    })
    expect(new TextDecoder().decode(unzipSync(bytes)[COVERAGE_ENTRY])).toBe(JSON.stringify(coverage()))
    expect(Object.keys(unzipSync(buildCanvasZip(manifest(), artifact(), null)))).toEqual([
      MANIFEST_ENTRY,
      REVIEW_ENTRY,
    ])
  })

  it('reads a zip carrying coverage with the filter of a reader that predates it', () => {
    const entries = unzipSync(buildCanvasZip(manifest(), artifact(), coverage()), {
      filter: file => file.name === MANIFEST_ENTRY || file.name === REVIEW_ENTRY,
    })
    expect(Object.keys(entries).sort()).toEqual([MANIFEST_ENTRY, REVIEW_ENTRY])
    const read = (name: string) => JSON.parse(new TextDecoder().decode(entries[name])) as unknown
    expect([read(MANIFEST_ENTRY), read(REVIEW_ENTRY)]).toEqual([manifest(), artifact()])
  })

  it('leaves out a coverage.json it cannot use, naming none of its content, and reads the canvas', () => {
    const secret = 'patient 12345'
    const cases = [
      strToU8(`{"${secret}"`),
      strToU8(JSON.stringify({ ...coverage(), version: 2, tests: [secret] })),
    ]
    for (const entry of cases) {
      const read = readCanvasZip(zipWithCoverage(entry))
      expect(read.artifact).toEqual(artifact())
      expect(read.coverage).toBeUndefined()
      expect(read.coverageWarning).toBe('coverage.json was left out because it is not valid coverage')
    }
    const big = strToU8(JSON.stringify({ ...coverage(), reports: ['x'.repeat(COVERAGE_MAX_BYTES)] }))
    const read = readCanvasZip(zipWithCoverage(big))
    expect([read.coverage, read.coverageWarning]).toEqual([
      undefined,
      `coverage.json was left out because it is over ${COVERAGE_MAX_BYTES} bytes`,
    ])
    const exact = JSON.stringify(coverage())
    const padded = `${exact}${' '.repeat(COVERAGE_MAX_BYTES - exact.length)}`
    expect(readCanvasZip(zipWithCoverage(strToU8(padded))).coverage).toEqual(coverage())
  })

  it('accepts ten background topics in a canvas zip and refuses an eleventh', () => {
    const background = Array.from({ length: LIMITS.maxBackgroundTopics }, (_, i) => ({
      topic: `Topic ${i + 1}`,
      kind: 'concept' as const,
      explanation: 'See [the run path](#layer:run-path).',
    }))
    const zip = () => buildCanvasZip(manifest(), artifact({ background }))
    expect(readCanvasZip(zip()).artifact.background).toEqual(background)
    background.push({ ...background[0]!, topic: 'One too many' })
    expect(catchZip(() => readCanvasZip(zip())).issues).toEqual([
      expect.stringContaining('review.json: background'),
    ])
  })

  it('refuses a file that is not a zip', () => {
    const err = catchZip(() => readCanvasZip(strToU8('not a zip at all')))
    expect(err.code).toBe('CANVAS_INVALID')
    expect(err.issues).toEqual(['the file does not start with the zip signature'])
  })

  it('refuses a zip above the size cap before reading it', () => {
    const bytes = new Uint8Array(CANVAS_ZIP_MAX_BYTES + 1)
    bytes.set([0x50, 0x4b, 0x03, 0x04])
    const err = catchZip(() => readCanvasZip(bytes))
    expect(err.code).toBe('CANVAS_TOO_LARGE')
  })

  it('refuses a zip missing an entry, and ignores names with a directory part', () => {
    const nested = zipSync({
      'canvas/manifest.json': strToU8(JSON.stringify(manifest())),
      '../review.json': strToU8(JSON.stringify(artifact())),
      'manifest.json': strToU8(JSON.stringify(manifest())),
    })
    const err = catchZip(() => readCanvasZip(nested))
    expect(err.code).toBe('CANVAS_INVALID')
    expect(err.issues).toEqual(['review.json is missing from the zip'])
  })

  it('refuses entries that are not JSON, and entries that fail their schema', () => {
    const notJson = zipSync({ 'manifest.json': strToU8('{'), 'review.json': strToU8('{') })
    expect(catchZip(() => readCanvasZip(notJson)).issues).toEqual([
      'manifest.json is not valid JSON',
      'review.json is not valid JSON',
    ])
    const badSchema = zipSync({
      'manifest.json': strToU8(JSON.stringify({ ...manifest(), headSha: 'nope' })),
      'review.json': strToU8(JSON.stringify({ ...artifact(), version: 2 })),
    })
    const issues = catchZip(() => readCanvasZip(badSchema)).issues
    expect(issues.some(i => i.startsWith('manifest.json: headSha'))).toBe(true)
    expect(issues.some(i => i.startsWith('review.json: version'))).toBe(true)
  })

  it('inflates each entry once and stops when the two together pass the cap', () => {
    // Two entries that each fit but together inflate past the cap. Trailing spaces keep the
    // first one valid JSON, so only the size decides what is read.
    const padding = ' '.repeat(11 * 1024 * 1024)
    const bomb = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest()) + padding),
      'review.json': strToU8(JSON.stringify(artifact()) + padding),
    })
    // review.json alone fits, but the pair would inflate past the cap, so it is left out.
    expect(catchZip(() => readCanvasZip(bomb)).issues).toEqual(['review.json is missing from the zip'])
  }, 15_000)

  it('inflates no more than an entry claims, so an understated size cannot expand in memory', () => {
    // fflate reads the declared uncompressed size and stops there, which is what the entry
    // budget above relies on: a header that lies produces a truncated entry, not a huge one.
    // A zip that reads fine untampered: only the forged size makes review.json unreadable.
    const padded = `${JSON.stringify(artifact())}${' '.repeat(200_000)}`
    const zip = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest())),
      'review.json': strToU8(padded),
    })
    expect(
      readCanvasZip(
        zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest())), 'review.json': strToU8(padded) })
      ).artifact
    ).toEqual(artifact())
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    const text = new TextDecoder('latin1').decode(zip)
    for (let i = 0; i < zip.length - 4; i++) {
      // The central directory record of review.json: its name sits 46 bytes past the signature.
      const isRecord = zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x01 && zip[i + 3] === 0x02
      if (isRecord && text.startsWith('review.json', i + 46)) {
        view.setUint32(i + 24, 10, true)
      }
    }
    expect(catchZip(() => readCanvasZip(zip)).issues).toEqual(['review.json is not valid JSON'])
  })

  it('names nothing from the file it rejects, whatever the file claims', () => {
    const sentinel = 'PRIVATE-SENTINEL-9f3a'
    const bad = zipSync({
      'manifest.json': strToU8(JSON.stringify({ ...manifest(), formatVersion: sentinel })),
      'review.json': strToU8(
        JSON.stringify({
          ...artifact(),
          generator: { ...artifact().generator, harness: sentinel },
          summary: sentinel,
        })
      ),
    })
    const err = catchZip(() => readCanvasZip(bad))
    expect(err.issues.length).toBeGreaterThan(0)
    expect(err.issues.join(' ')).not.toContain(sentinel)
    expect(err.message).not.toContain(sentinel)
  })

  it('reads a canvas written before the pull request carried an edit time', () => {
    const older = artifact()
    const { updatedAt: _dropped, ...prWithoutEditTime } = older.pr
    const zip = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest())),
      'review.json': strToU8(JSON.stringify({ ...older, pr: prWithoutEditTime })),
    })
    expect(readCanvasZip(zip).artifact.pr.updatedAt).toBeUndefined()
  })

  it('refuses a zip whose central directory is damaged', () => {
    const bytes = buildCanvasZip(manifest(), artifact())
    bytes.fill(0, bytes.length - 40)
    const err = catchZip(() => readCanvasZip(bytes))
    expect(err.code).toBe('CANVAS_INVALID')
    expect(err.issues).toHaveLength(1)
  })

  it('refuses a zip whose two entries name different pull requests', () => {
    const mismatched = buildCanvasZip(manifest({ prNumber: 7 }), artifact())
    expect(catchZip(() => readCanvasZip(mismatched)).issues).toEqual([
      'review.json is for #42 while manifest.json says #7',
    ])
  })

  it('reports the one pull request the entries agree on, and none when neither names it', () => {
    expect(readCanvasZip(buildCanvasZip(manifest(), artifact())).prNumber).toBe(42)
    // A canvas generated before the pull request existed carries the number on the manifest only,
    // and review.json carries it alone in a canvas written before the manifest had the field.
    expect(
      readCanvasZip(buildCanvasZip(manifest({ prNumber: 7 }), artifact({ pr: prWithoutNumber() }))).prNumber
    ).toBe(7)
    expect(readCanvasZip(buildCanvasZip(beforeThePr(), artifact())).prNumber).toBe(42)
    expect(
      readCanvasZip(buildCanvasZip(beforeThePr(), artifact({ pr: prWithoutNumber() }))).prNumber
    ).toBeUndefined()
  })

  it('refuses a zip whose two entries name different commits', () => {
    const mismatched = buildCanvasZip(manifest({ headSha: OTHER_SHA, mergeBaseSha: BASE_SHA }), artifact())
    expect(catchZip(() => readCanvasZip(mismatched)).issues).toEqual([
      'review.json is for aaaaaaa while manifest.json says ccccccc',
    ])
  })
})

function catchZip(fn: () => unknown): CanvasZipError {
  try {
    fn()
  } catch (err) {
    if (err instanceof CanvasZipError) {
      return err
    }
    throw err
  }
  throw new Error('expected a CanvasZipError')
}

async function catchApp(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn()
  } catch (err) {
    if (err instanceof AppError) {
      return err
    }
    throw err
  }
  throw new Error('expected an AppError')
}

describe('importCanvas', () => {
  let t: TestContext
  afterEach(async () => {
    await t?.cleanup()
  })

  /** A clone that has both commits of the canvas, so derived/ can be rebuilt. */
  function contextWithCommits(): Promise<TestContext> {
    return makeTestContext({
      git: createFakeGit({
        refs: { head: HEAD_SHA, base: BASE_SHA, other: OTHER_SHA, carried: CARRIED_SHA },
        mergeBases: { [`${BASE_SHA}..${HEAD_SHA}`]: BASE_SHA },
        diffs: {
          [`${BASE_SHA}..${HEAD_SHA}`]: SYNTHETIC_DIFF,
          // The later head changed the same files differently, so it is not carried over.
          [`${BASE_SHA}..${OTHER_SHA}`]: SYNTHETIC_DIFF_MOVED_BY_BASE,
          // This one merged the base branch in without touching them, so its diff is identical.
          [`${BASE_SHA}..${CARRIED_SHA}`]: SYNTHETIC_DIFF,
        },
        ancestors: { [`${HEAD_SHA}..${OTHER_SHA}`]: true },
        counts: { [`${HEAD_SHA}..${OTHER_SHA}`]: 3 },
      }),
    })
  }

  it('stores a canvas for the current head as ready, with its diffs rebuilt', async () => {
    t = await contextWithCommits()
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      prNumber: 42,
      currentHead: AT_HEAD,
    })
    expect(result).toEqual({
      status: 'ready',
      headSha: HEAD_SHA,
      currentHeadSha: HEAD_SHA,
      derivable: true,
      warnings: [],
    })
    const stored = await t.ctx.canvases.readArtifact(HEAD_SHA)
    expect(stored?.source).toBe('import')
    expect(stored?.importedAt).toBe('2026-09-10T12:00:00.000Z')
    expect((await t.ctx.canvases.readIndex()).canvases[HEAD_SHA]?.prNumber).toBe(42)
    expect((await t.ctx.derived.read(AT_HEAD))?.files.length).toBeGreaterThan(0)
  })

  it('stores a canvas of an earlier commit as current when the head has the identical diff', async () => {
    t = await contextWithCommits()
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      prNumber: 42,
      currentHead: { headSha: CARRIED_SHA, mergeBaseSha: BASE_SHA },
    })
    // The same answer the page gives: the CLI never calls this canvas stale.
    expect(result).toEqual({
      status: 'ready',
      headSha: HEAD_SHA,
      currentHeadSha: CARRIED_SHA,
      derivable: true,
      warnings: [],
    })
  })

  it('reports a canvas for an ancestor of the head as stale with the distance', async () => {
    t = await contextWithCommits()
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      prNumber: 42,
      currentHead: { headSha: OTHER_SHA, mergeBaseSha: BASE_SHA },
    })
    expect(result).toEqual({
      status: 'stale',
      headSha: HEAD_SHA,
      currentHeadSha: OTHER_SHA,
      relation: 'ancestor',
      commitsBehind: 3,
      derivable: true,
      warnings: [],
    })
  })

  it('reports a canvas from a discarded branch as unrelated', async () => {
    t = await contextWithCommits()
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      currentHead: { headSha: 'd'.repeat(40), mergeBaseSha: BASE_SHA },
    })
    expect(result).toMatchObject({ status: 'stale', relation: 'unrelated' })
    expect(result).not.toHaveProperty('commitsBehind')
  })

  it('keeps the stored canvas when the zip is not newer, and takes it when it is', async () => {
    t = await contextWithCommits()
    const first = buildCanvasZip(beforeThePr(), artifact({ summary: 'first', pr: prWithoutNumber() }))
    await importCanvas(t.ctx, { bytes: first, currentHead: AT_HEAD })
    const same = await importCanvas(t.ctx, { bytes: first, prNumber: 9, currentHead: AT_HEAD })
    expect(same.status).toBe('exists')
    expect((await t.ctx.canvases.readArtifact(HEAD_SHA))?.summary).toBe('first')
    // The PR number is still recorded, which is how a pre-PR export joins its pull request.
    expect((await t.ctx.canvases.readIndex()).canvases[HEAD_SHA]?.prNumber).toBe(9)
    const newer = buildCanvasZip(
      manifest({ generatedAt: '2026-09-11T09:00:00.000Z' }),
      artifact({ summary: 'second', generatedAt: '2026-09-11T09:00:00.000Z' })
    )
    const replaced = await importCanvas(t.ctx, { bytes: newer, currentHead: AT_HEAD })
    expect(replaced.status).toBe('ready')
    expect((await t.ctx.canvases.readArtifact(HEAD_SHA))?.summary).toBe('second')
  })

  it('takes the author’s revision of the same generation, and keeps it over the original', async () => {
    t = await contextWithCommits()
    const original = buildCanvasZip(manifest(), artifact())
    await importCanvas(t.ctx, { bytes: original, currentHead: AT_HEAD })
    const settled = { 'fp-2': { reason: 'Covered by e2e.', at: '2026-09-10T12:00:00.000Z' } }
    const revised = buildCanvasZip(manifest(), artifact({ settled, revisedAt: '2026-09-10T12:00:00.000Z' }))
    expect((await importCanvas(t.ctx, { bytes: revised, currentHead: AT_HEAD })).status).toBe('ready')
    expect((await t.ctx.canvases.readArtifact(HEAD_SHA))?.settled).toEqual(settled)
    expect((await importCanvas(t.ctx, { bytes: original, currentHead: AT_HEAD })).status).toBe('exists')
    expect((await t.ctx.canvases.readArtifact(HEAD_SHA))?.settled).toEqual(settled)
  })

  it('reports exists for a second import that names no pull request', async () => {
    t = await contextWithCommits()
    const zip = buildCanvasZip(manifest(), artifact())
    await importCanvas(t.ctx, { bytes: zip, currentHead: AT_HEAD })
    const again = await importCanvas(t.ctx, { bytes: zip, currentHead: AT_HEAD })
    expect(again.status).toBe('exists')
    expect((await t.ctx.canvases.readIndex()).canvases[HEAD_SHA]?.prNumber).toBe(42)
  })

  it('refuses a canvas dated in the future, or with a date that is not an ISO time', async () => {
    t = await contextWithCommits()
    // The test clock reads 2026-09-10T12:00Z. A day ahead is another machine's clock; more is not.
    for (const over of [
      { generatedAt: '2099-01-01T00:00:00.000Z' },
      { revisedAt: '2026-09-12T00:00:00.000Z' },
    ]) {
      const err = await catchApp(() =>
        importCanvas(t.ctx, { bytes: buildCanvasZip(manifest(), artifact(over)), currentHead: AT_HEAD })
      )
      expect([err.code, err.message]).toEqual(['CANVAS_INVALID', 'this canvas is dated in the future'])
    }
    expect(await t.ctx.canvases.exists(HEAD_SHA)).toBe(false)
    const ahead = artifact({ revisedAt: '2026-09-11T11:00:00.000Z' })
    const taken = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), ahead),
      currentHead: AT_HEAD,
    })
    expect(taken.status).toBe('ready')
    // A date that sorts after every real one as text, one no date at all, and a real time in a
    // shape `toISOString` never writes, which would sort out of order against one it does.
    for (const generatedAt of ['~', 'tomorrow', '2026-09-10T11:00:00Z']) {
      const err = await catchApp(() =>
        importCanvas(t.ctx, {
          bytes: buildCanvasZip(manifest({ generatedAt }), artifact({ generatedAt })),
          currentHead: AT_HEAD,
        })
      )
      // The manifest's `generatedAt` is a copy of the canvas's: only the canvas's is judged.
      expect(err.code).toBe('CANVAS_INVALID')
      expect(err.issues).toEqual(['review.json: generatedAt Invalid ISO datetime'])
    }
  })

  it.each([
    ['dated a century ahead', { revisedAt: '2099-01-01T00:00:00.000Z' }],
    ['dated with no time at all', { generatedAt: '~' }],
    // A real time in a shape pr-review never wrote, which its manifest would now be refused for.
    ['dated without milliseconds', { generatedAt: '2026-09-10T11:00:00Z' }],
  ] as Array<[string, Pick<ReviewArtifact, 'generatedAt'> | Pick<ReviewArtifact, 'revisedAt'>]>)(
    'replaces a canvas an earlier version stored %s, then compares as usual',
    async (_case, dates) => {
      t = await contextWithCommits()
      // What an earlier version's import stored, before it checked the dates a canvas states.
      const stored = { ...manifest(), ...('generatedAt' in dates ? dates : {}) }
      await t.ctx.canvases.write(HEAD_SHA, { ...artifact(), ...dates }, stored, 42)
      const first = await importCanvas(t.ctx, {
        bytes: buildCanvasZip(manifest(), artifact({ summary: 'first' })),
        prNumber: 42,
        currentHead: AT_HEAD,
      })
      expect(first.status).toBe('ready')
      expect((await t.ctx.canvases.readArtifact(HEAD_SHA))?.summary).toBe('first')
      // The stored copy now has a time to trust: an older copy is kept out, a newer one taken.
      const older = artifact({ summary: 'older', generatedAt: '2026-09-09T11:00:00.000Z' })
      expect(
        (
          await importCanvas(t.ctx, {
            bytes: buildCanvasZip(manifest(), older),
            prNumber: 42,
            currentHead: AT_HEAD,
          })
        ).status
      ).toBe('exists')
      const newer = artifact({ summary: 'newer', revisedAt: '2026-09-10T11:30:00.000Z' })
      expect(
        (
          await importCanvas(t.ctx, {
            bytes: buildCanvasZip(manifest(), newer),
            prNumber: 42,
            currentHead: AT_HEAD,
          })
        ).status
      ).toBe('ready')
      expect((await t.ctx.canvases.readArtifact(HEAD_SHA))?.summary).toBe('newer')
    }
  )

  it('refuses a canvas from another repository unless force is passed', async () => {
    t = await contextWithCommits()
    const foreign = buildCanvasZip(manifest({ repo: { owner: 'other', name: 'repo' } }), artifact())
    const err = await catchApp(() => importCanvas(t.ctx, { bytes: foreign, currentHead: AT_HEAD }))
    expect(err.code).toBe('CANVAS_REPO_MISMATCH')
    expect(err.status).toBe(400)
    const forced = await importCanvas(t.ctx, {
      bytes: foreign,
      currentHead: AT_HEAD,
      force: true,
    })
    expect(forced.status).toBe('ready')
    expect(forced.warnings).toEqual(['imported a canvas exported from other/repo'])
  })

  it('refuses a canvas exported for another pull request, and force does not open it', async () => {
    t = await contextWithCommits()
    const zip = buildCanvasZip(manifest(), artifact())
    const err = await catchApp(() => importCanvas(t.ctx, { bytes: zip, prNumber: 7, currentHead: AT_HEAD }))
    expect([err.code, err.status]).toEqual(['CANVAS_PR_MISMATCH', 400])
    expect(err.message).toBe('this canvas was exported for #42, and it is being imported for #7')
    expect(err.hint).toBe('import it without --pr to store it under #42, or generate a canvas for #7')
    expect(await t.ctx.canvases.exists(HEAD_SHA)).toBe(false)
    // Forcing would only write an index entry that contradicts the zip, so there is no way past.
    const forced = await catchApp(() =>
      importCanvas(t.ctx, { bytes: zip, prNumber: 7, currentHead: AT_HEAD, force: true })
    )
    expect(forced.code).toBe('CANVAS_PR_MISMATCH')
    expect(await t.ctx.canvases.exists(HEAD_SHA)).toBe(false)
  })

  it('stores a canvas of another pull request under its own number when no PR is named', async () => {
    t = await contextWithCommits()
    const imported = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      currentHead: AT_HEAD,
    })
    expect(imported.status).toBe('ready')
    expect((await t.ctx.canvases.readIndex()).canvases[HEAD_SHA]?.prNumber).toBe(42)
  })

  it('reads the pull request from review.json when the manifest names none', async () => {
    t = await contextWithCommits()
    const zip = buildCanvasZip(beforeThePr(), artifact())
    const err = await catchApp(() => importCanvas(t.ctx, { bytes: zip, prNumber: 7, currentHead: AT_HEAD }))
    expect(err.code).toBe('CANVAS_PR_MISMATCH')
  })

  it('takes a canvas exported before the pull request existed, and one imported without a PR', async () => {
    t = await contextWithCommits()
    const prePr = buildCanvasZip(beforeThePr(), artifact({ pr: prWithoutNumber() }))
    const joined = await importCanvas(t.ctx, { bytes: prePr, prNumber: 7, currentHead: AT_HEAD })
    expect([joined.status, joined.warnings]).toEqual(['ready', []])
    expect((await t.ctx.canvases.readIndex()).canvases[HEAD_SHA]?.prNumber).toBe(7)
    // `pr-review import <zip>` without --pr has no pull request to disagree with.
    const anyPr = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(
        manifest({ generatedAt: '2026-09-11T09:00:00.000Z' }),
        artifact({ generatedAt: '2026-09-11T09:00:00.000Z' })
      ),
      currentHead: AT_HEAD,
    })
    expect(anyPr.status).toBe('ready')
  })

  it('stores the coverage of the canvas it takes, and replaces or removes the stored one', async () => {
    t = await contextWithCommits()
    const bytes = (generatedAt: string, cov: CanvasCoverage | null) =>
      buildCanvasZip(manifest({ generatedAt }), artifact({ generatedAt }), cov)
    await importCanvas(t.ctx, { bytes: bytes('2026-09-10T11:00:00.000Z', coverage()), prNumber: 42 })
    expect(await t.ctx.canvases.readCoverage(HEAD_SHA)).toEqual(coverage())
    // An older copy is not taken, so the stored coverage stays.
    await importCanvas(t.ctx, { bytes: bytes('2026-09-10T10:00:00.000Z', null), prNumber: 42 })
    expect(await t.ctx.canvases.readCoverage(HEAD_SHA)).toEqual(coverage())
    const newer = { ...coverage(), tools: ['cobertura' as const] }
    await importCanvas(t.ctx, { bytes: bytes('2026-09-10T11:10:00.000Z', newer), prNumber: 42 })
    expect(await t.ctx.canvases.readCoverage(HEAD_SHA)).toEqual(newer)
    await importCanvas(t.ctx, { bytes: bytes('2026-09-10T11:20:00.000Z', null), prNumber: 42 })
    expect(await t.ctx.canvases.readCoverage(HEAD_SHA)).toBeNull()
  })

  it('imports a canvas whose coverage.json is invalid without it, with a warning', async () => {
    t = await contextWithCommits()
    const result = await importCanvas(t.ctx, { bytes: zipWithCoverage(strToU8('{')), prNumber: 42 })
    expect(result.status).toBe('ready')
    expect(result.warnings).toEqual(['coverage.json was left out because it is not valid coverage'])
    expect(await t.ctx.canvases.readArtifact(HEAD_SHA)).not.toBeNull()
    expect(await t.ctx.canvases.readCoverage(HEAD_SHA)).toBeNull()
  })

  it('reports the zip errors as the HTTP envelope', async () => {
    t = await makeTestContext()
    const invalid = await catchApp(() =>
      importCanvas(t.ctx, { bytes: strToU8('nope'), currentHead: AT_HEAD })
    )
    expect([invalid.code, invalid.status]).toEqual(['CANVAS_INVALID', 400])
    const big = new Uint8Array(CANVAS_ZIP_MAX_BYTES + 1)
    big.set([0x50, 0x4b, 0x03, 0x04])
    const large = await catchApp(() => importCanvas(t.ctx, { bytes: big }))
    expect([large.code, large.status]).toEqual(['CANVAS_TOO_LARGE', 413])
  })

  it('fetches the missing commits from origin before giving up on the diffs', async () => {
    const git = createFakeGit({
      fetchable: [HEAD_SHA, BASE_SHA],
      diffs: { [`${BASE_SHA}..${HEAD_SHA}`]: SYNTHETIC_DIFF },
    })
    t = await makeTestContext({ git })
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      currentHead: AT_HEAD,
    })
    expect(result.derivable).toBe(true)
    expect(git.calls.some(c => c[0] === 'fetch' && c.includes(HEAD_SHA))).toBe(true)
  })

  it('reports derivable false when rebuilding the diffs fails', async () => {
    // Both commits are there, but the diff between them is not: the canvas is stored anyway.
    t = await makeTestContext({
      git: createFakeGit({ refs: { head: HEAD_SHA, base: BASE_SHA } }),
    })
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      currentHead: AT_HEAD,
    })
    expect(result.derivable).toBe(false)
    expect(result.warnings[0]).toContain('could not be rebuilt')
    expect(await t.ctx.canvases.exists(HEAD_SHA)).toBe(true)
  })

  it('stores the canvas and reports derivable false when the commits stay out of reach', async () => {
    t = await makeTestContext({ git: createFakeGit() })
    const result = await importCanvas(t.ctx, {
      bytes: buildCanvasZip(manifest(), artifact()),
      prNumber: 42,
      currentHead: AT_HEAD,
    })
    expect(result.derivable).toBe(false)
    expect(result.warnings).toEqual(['aaaaaaa is not in this clone, so the diffs are not available'])
    expect(await t.ctx.canvases.exists(HEAD_SHA)).toBe(true)
  })
})

describe('exportCanvas', () => {
  let t: TestContext
  afterEach(async () => {
    await t?.cleanup()
  })

  it('writes the zip to the data dir and stamps the PR number', async () => {
    t = await makeTestContext()
    const { prNumber: _ignored, ...noPr } = manifest()
    await t.ctx.canvases.write(HEAD_SHA, artifact(), noPr)
    const result = await exportCanvas(t.ctx, { headSha: HEAD_SHA, prNumber: 42 })
    expect(result).toEqual({
      status: 'exported',
      path: path.join(defaultExportDir(t.ctx), 'pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip'),
      name: 'pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip',
      headSha: HEAD_SHA,
      prNumber: 42,
    })
    const read = readCanvasZip(new Uint8Array(await readFile(result.path)))
    expect(read.manifest.prNumber).toBe(42)
    expect(read.artifact).toEqual(artifact())
  })

  it('carries the stored coverage, whole, in the zip', async () => {
    t = await makeTestContext()
    await t.ctx.canvases.write(HEAD_SHA, artifact(), manifest())
    expect(
      readCanvasZip(new Uint8Array(await readFile((await exportCanvas(t.ctx, { headSha: HEAD_SHA })).path)))
        .coverage
    ).toBeUndefined()
    await t.ctx.canvases.writeCoverage(HEAD_SHA, coverage())
    const result = await exportCanvas(t.ctx, { headSha: HEAD_SHA })
    expect(readCanvasZip(new Uint8Array(await readFile(result.path))).coverage).toEqual(coverage())
  })

  it('uses the ref prefix when there is no PR yet', async () => {
    t = await makeTestContext()
    const { prNumber: _ignored, ...noPr } = manifest()
    await t.ctx.canvases.write(HEAD_SHA, artifact(), noPr)
    const result = await exportCanvas(t.ctx, { headSha: HEAD_SHA })
    expect(result.name).toBe('ref-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip')
    expect(result.prNumber).toBeUndefined()
  })

  it('answers CANVAS_NOT_FOUND for a head with no canvas', async () => {
    t = await makeTestContext()
    const err = await catchApp(() => exportCanvas(t.ctx, { headSha: OTHER_SHA }))
    expect([err.code, err.status]).toEqual(['CANVAS_NOT_FOUND', 404])
  })

  it('reads --out as a file, as a directory, and as a new path', async () => {
    const dir = await makeTempDir()
    expect(await resolveOutPath(undefined, dir, 'a.zip')).toBe(path.join(dir, 'a.zip'))
    expect(await resolveOutPath(path.join(dir, 'b.zip'), dir, 'a.zip')).toBe(path.join(dir, 'b.zip'))
    expect(await resolveOutPath(dir, dir, 'a.zip')).toBe(path.join(dir, 'a.zip'))
    expect(await resolveOutPath(path.join(dir, 'nested'), dir, 'a.zip')).toBe(path.join(dir, 'nested'))
  })
})
