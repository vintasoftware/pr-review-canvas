// @vitest-environment node
import type { CanvasManifest } from '../contract/canvas-manifest.js'
import { createFakeGit, type FakeGitOptions, makeTestContext, type TestContext } from '../testing/fakes.js'
import {
  BASE_SHA,
  HEAD_SHA,
  SYNTHETIC_BLOBS,
  SYNTHETIC_DIFF,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { carriedMarks, marksForCanvas } from './carry-marks.js'
import { reviewedId } from '../contract/keys.js'
import { fileDelta } from './file-delta.js'
import { canvasOf, carryMarksCases, OLD, TOUCHED_APP } from '../testing/carry-marks-cases.js'
import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../git/diff-collector.js'
import type { Derived } from '../store/derived-store.js'

function derivedOf(diff: string): Derived {
  const collected = parseUnifiedDiff(diff)
  return { files: collected.map(toFileEntry), patches: toPatchMap(collected) }
}

function manifestOf(headSha: string): CanvasManifest {
  return {
    formatVersion: 1,
    tool: { name: 'pr-review', version: '0.5.0' },
    repo: syntheticArtifact().pr.repo,
    prNumber: 42,
    headSha,
    mergeBaseSha: BASE_SHA,
    baseRef: 'main',
    headRef: 'feat/b',
    generatedAt: '2026-09-10T11:00:00.000Z',
    generator: { agent: 'claude', harness: 'claude-code', attempts: 1 },
  }
}

function history(headDiff: string): FakeGitOptions {
  return {
    refs: { head: HEAD_SHA, old: OLD, base: BASE_SHA },
    ancestors: { [`${OLD}..${HEAD_SHA}`]: true },
    diffs: { [`${BASE_SHA}..${OLD}`]: SYNTHETIC_DIFF, [`${BASE_SHA}..${HEAD_SHA}`]: headDiff },
    blobs: SYNTHETIC_BLOBS,
  }
}

const APP = reviewedId('run-path', 'src/app.ts')
const APP_TEST = reviewedId('run-path', 'src/app.test.ts')
const RUN_PATH = reviewedId('run-path')

describe('carriedMarks', () => {
  const basis = syntheticArtifact()

  it('follows a file mark only where the patch is byte-identical', () => {
    const unchanged = new Set(fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(TOUCHED_APP)).unchanged)
    const carried = carriedMarks(basis, canvasOf(HEAD_SHA), unchanged, {
      [APP]: true,
      [APP_TEST]: true,
    })
    expect(carried).toEqual({ [APP_TEST]: true })
  })

  it('follows a layer mark only when the layer holds the same files and the head touched none', () => {
    const all = new Set(basis.files.map(f => f.path))
    expect(carriedMarks(basis, canvasOf(HEAD_SHA), all, { [RUN_PATH]: true })).toEqual({
      [RUN_PATH]: true,
    })
    // One file of the layer moved: the mark claimed the whole layer was read, so it stays behind.
    const partial = new Set([...all].filter(p => p !== 'src/app.ts'))
    expect(carriedMarks(basis, canvasOf(HEAD_SHA), partial, { [RUN_PATH]: true })).toEqual({})
  })

  it('leaves a layer mark behind when the layer gained or lost a file, untouched though they are', () => {
    const next = canvasOf(HEAD_SHA)
    const layer = next.layers[0]
    if (layer === undefined) {
      throw new Error('no layer')
    }
    next.layers = [
      { ...layer, files: [...layer.files, { ...layer.files[0]!, path: 'src/new.ts' }] },
      ...next.layers.slice(1),
    ]
    const all = new Set([...basis.files.map(f => f.path), 'src/new.ts'])
    expect(carriedMarks(basis, next, all, { [RUN_PATH]: true })).toEqual({})
  })

  it('leaves behind the marks of a layer key the new canvas does not have', () => {
    const next = canvasOf(HEAD_SHA)
    next.layers = next.layers.map(l => (l.key === 'run-path' ? { ...l, key: 'renamed', id: 'renamed' } : l))
    const all = new Set(basis.files.map(f => f.path))
    expect(carriedMarks(basis, next, all, { [RUN_PATH]: true, [APP]: true })).toEqual({})
  })
})

describe('marksForCanvas', () => {
  let t: TestContext | undefined
  afterEach(() => t?.cleanup())

  carryMarksCases(async ({ known, headDiff, stored, artifact }) => {
    await t?.cleanup()
    t = await makeTestContext({ git: createFakeGit(history(headDiff)) })
    for (const canvas of known) {
      await t.ctx.canvases.write(canvas.pr.headSha, canvas, manifestOf(canvas.pr.headSha), 42)
    }
    return marksForCanvas(t.ctx, artifact, { headSha: artifact.pr.headSha, mergeBaseSha: BASE_SHA }, stored)
  })
})
