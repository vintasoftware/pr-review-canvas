// The cases review marks follow an incremental canvas by, run against the local app's canvas store
// (src/review/carry-marks.test.ts) and against what the viewer keeps in the browser
// (viewer/carry-marks.test.ts): both sides apply the same rules, so they answer each case the same.
import { reviewedId } from '../contract/keys.js'
import type { ReviewArtifact } from '../contract/review-artifact.js'
import { emptyState, type PrState } from '../contract/state.js'
import type { MarksForCanvas } from '../review/carry-marks.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF, syntheticArtifact } from './synthetic.js'

export const OLD = 'e'.repeat(40)
/** The head's diff when it changes src/app.ts and nothing else. */
export const TOUCHED_APP = SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')

/** The canvas of `headSha`, generated from `basisCanvasSha` when one is named. */
export function canvasOf(headSha: string, basisCanvasSha?: string): ReviewArtifact {
  const artifact = syntheticArtifact()
  const next: ReviewArtifact = { ...artifact, pr: { ...artifact.pr, headSha } }
  if (basisCanvasSha !== undefined) {
    next.basisCanvasSha = basisCanvasSha
  }
  return next
}

/**
 * One machine's answer: it has the canvases `known` (OLD's diff is SYNTHETIC_DIFF and the head's is
 * `headDiff`), the reviewer's marks are `stored`, and the page shows `artifact`, the head's canvas.
 */
export type MarksSide = (input: {
  known: ReviewArtifact[]
  headDiff: string
  stored: PrState
  artifact: ReviewArtifact
}) => Promise<MarksForCanvas>

const APP = reviewedId('run-path', 'src/app.ts')
const APP_TEST = reviewedId('run-path', 'src/app.test.ts')
const RUN_PATH = reviewedId('run-path')
const OTHER = reviewedId('other')

const stateOn = (canvasSha: string, reviewed: Record<string, true>): PrState => ({
  ...emptyState('2026-09-10T12:00:00.000Z'),
  reviewed,
  reviewedCanvasSha: canvasSha,
})

/** Declares the shared cases, each answered by `side`. */
export function carryMarksCases(side: MarksSide): void {
  const both = [canvasOf(OLD), canvasOf(HEAD_SHA, OLD)]

  it('leaves the marks alone when they were made on this very canvas', async () => {
    const stored = stateOn(HEAD_SHA, { [APP]: true })
    const marks = await side({
      known: both,
      headDiff: TOUCHED_APP,
      stored,
      artifact: canvasOf(HEAD_SHA, OLD),
    })
    expect(marks.state.reviewed).toEqual({ [APP]: true })
    expect(marks.carriedFrom).toBeUndefined()
  })

  it("drops the marks made on the commit's canvas of another merge base, which it replaced", async () => {
    const stored = { ...stateOn(HEAD_SHA, { [APP_TEST]: true }), reviewedMergeBaseSha: 'c'.repeat(40) }
    const marks = await side({
      known: both,
      headDiff: TOUCHED_APP,
      stored,
      artifact: canvasOf(HEAD_SHA, OLD),
    })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })

  it('carries the marks of the basis canvas that the head leaves untouched, and names it', async () => {
    const marks = await side({
      known: both,
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, { [APP]: true, [APP_TEST]: true, [RUN_PATH]: true, [OTHER]: true }),
      artifact: canvasOf(HEAD_SHA, OLD),
    })
    expect(marks.carriedFrom).toBe(OLD)
    expect(marks.state.reviewed).toEqual({ [APP_TEST]: true })
    expect(marks.state).toMatchObject({ reviewedCanvasSha: HEAD_SHA, reviewedMergeBaseSha: BASE_SHA })
  })

  it('carries marks along a line of canvases the reviewer marked nothing on', async () => {
    const middle = 'f'.repeat(40)
    const marks = await side({
      known: [canvasOf(OLD), canvasOf(middle, OLD), canvasOf(HEAD_SHA, middle)],
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, { [APP_TEST]: true }),
      artifact: canvasOf(HEAD_SHA, middle),
    })
    expect(marks.carriedFrom).toBe(OLD)
    expect(marks.state.reviewed).toEqual({ [APP_TEST]: true })
  })

  it('drops the marks when the canvas names no basis, or another one', async () => {
    const stored = stateOn(OLD, { [APP_TEST]: true })
    for (const artifact of [canvasOf(HEAD_SHA), canvasOf(HEAD_SHA, 'c'.repeat(40))]) {
      const marks = await side({ known: [canvasOf(OLD), artifact], headDiff: TOUCHED_APP, stored, artifact })
      expect(marks.state.reviewed).toEqual({})
      expect(marks.carriedFrom).toBeUndefined()
    }
  })

  it('drops the marks when this machine has no basis canvas to check against', async () => {
    const marks = await side({
      known: [canvasOf(HEAD_SHA, OLD)],
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, { [APP_TEST]: true }),
      artifact: canvasOf(HEAD_SHA, OLD),
    })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })

  it('reports no carry when the head moved every file the reviewer had marked', async () => {
    const marks = await side({
      known: both,
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, { [APP]: true }),
      artifact: canvasOf(HEAD_SHA, OLD),
    })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })
}
