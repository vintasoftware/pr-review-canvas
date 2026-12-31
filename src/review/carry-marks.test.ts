// @vitest-environment node
import type { CanvasManifest } from '../contract/canvas-manifest.js'
import { createFakeGit, makeTestContext, type TestContext } from '../testing/fakes.js'
import {
  BASE_SHA,
  HEAD_SHA,
  SYNTHETIC_BLOBS,
  SYNTHETIC_DIFF,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { marksForCanvas } from './carry-marks.js'
import { carryMarksCases, OLD } from '../testing/carry-marks-cases.js'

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

describe('marksForCanvas', () => {
  let t: TestContext | undefined
  afterEach(() => t?.cleanup())

  carryMarksCases(async ({ known, headDiff, stored, artifact }) => {
    await t?.cleanup()
    const git = createFakeGit({
      refs: { head: HEAD_SHA, old: OLD, base: BASE_SHA },
      diffs: { [`${BASE_SHA}..${OLD}`]: SYNTHETIC_DIFF, [`${BASE_SHA}..${HEAD_SHA}`]: headDiff },
      blobs: SYNTHETIC_BLOBS,
    })
    t = await makeTestContext({ git })
    for (const canvas of new Set([...known, artifact])) {
      const manifest = manifestOf(canvas.pr.headSha)
      await t.ctx.canvases.write(canvas.pr.headSha, canvas, manifest, 42)
      // As the page does when it shows a canvas.
      await t.ctx.derived.readOrBuild(manifest)
    }
    const ran = git.calls.length
    const marks = await marksForCanvas(t.ctx, artifact, manifestOf(artifact.pr.headSha), stored)
    expect(git.calls.slice(ran)).toEqual([])
    return marks
  })
})
