// @vitest-environment node
import { createFakeGit, makeTestContext, type TestContext } from '../testing/fakes.js'
import { SYNTHETIC_BLOBS } from '../testing/synthetic.js'
import { carryMarksCases } from '../testing/carry-marks-cases.js'
import { marksForCanvas } from './carry-marks.js'

describe('marksForCanvas', () => {
  let t: TestContext | undefined
  afterEach(() => t?.cleanup())

  carryMarksCases(async ({ diffs, stored, artifact }) => {
    await t?.cleanup()
    const git = createFakeGit({
      refs: Object.fromEntries(diffs.flatMap(([d]) => [d.headSha, d.mergeBaseSha]).map(sha => [sha, sha])),
      diffs: Object.fromEntries(diffs.map(([d, text]) => [`${d.mergeBaseSha}..${d.headSha}`, text])),
      blobs: SYNTHETIC_BLOBS,
    })
    t = await makeTestContext({ git })
    // As the page does when it shows a canvas.
    for (const [diff] of diffs) await t.ctx.derived.readOrBuild(diff)
    const ran = git.calls.length
    const marks = await marksForCanvas(t.ctx, artifact, artifact.pr, stored)
    expect(git.calls.slice(ran)).toEqual([])
    return marks
  })
})
