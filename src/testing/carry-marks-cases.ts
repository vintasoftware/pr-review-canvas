// The cases review marks follow a later canvas by, run against the local app's canvas store
// (src/review/carry-marks.test.ts) and against what the viewer keeps in the browser
// (viewer/carry-marks.test.ts): both sides apply the same rules, so they answer each case the same.
import { hunkId, reviewedId, sanitizeKey } from '../contract/keys.js'
import type { ReviewArtifact } from '../contract/review-artifact.js'
import { emptyState, type PrState } from '../contract/state.js'
import type { MarksForCanvas } from '../review/carry-marks.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF, syntheticArtifact } from './synthetic.js'

export const OLD = 'e'.repeat(40)
/** The head's diff when it changes src/app.ts and nothing else. */
export const TOUCHED_APP = SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')

/** The files of each layer, by its key, each with the chunks of it the layer shows. */
type Split = Record<string, Record<string, number[]>>

/** How the synthetic canvas splits its diff: `src/app.ts` has a chunk in each layer. */
export const SPLIT = {
  'run-path': { 'src/app.ts': [1], 'src/new-name.ts': [1], 'src/app.test.ts': [1] },
  other: { 'src/app.ts': [2], 'src/new.ts': [1], 'src/gone.ts': [1] },
}

/** The canvas of `headSha`, its diff split into layers by `split`. */
export function canvasOf(headSha: string, split: Split = SPLIT): ReviewArtifact {
  const artifact = syntheticArtifact()
  const layer = artifact.layers[0]!
  return {
    ...artifact,
    pr: { ...artifact.pr, headSha },
    layers: Object.entries(split).map(([key, files]) => ({
      ...layer,
      id: key,
      key,
      kind: key === 'other' ? 'other' : 'layer',
      files: Object.entries(files).map(([path, chunks]) => ({
        path,
        hunks: chunks.map(n => hunkId(sanitizeKey(path), n)),
        isTest: false,
        annotations: [],
      })),
    })),
  }
}

/**
 * One machine's answer: its reviewer opened the canvases `known` (OLD's diff is SYNTHETIC_DIFF and
 * the head's is `headDiff`), their marks are `stored`, and the page shows `artifact`, the head's canvas.
 */
export type MarksSide = (input: {
  known: ReviewArtifact[]
  headDiff: string
  stored: PrState
  artifact: ReviewArtifact
}) => Promise<MarksForCanvas>

const APP = reviewedId('run-path', 'src/app.ts')
const APP_TEST = reviewedId('run-path', 'src/app.test.ts')
const NEW_NAME = reviewedId('run-path', 'src/new-name.ts')
const RUN_PATH = reviewedId('run-path')
const OTHER = reviewedId('other')

const stateOn = (canvasSha: string, ids: string[]): PrState => ({
  ...emptyState('2026-09-10T12:00:00.000Z'),
  reviewed: Object.fromEntries(ids.map(id => [id, true as const])),
  reviewedCanvasSha: canvasSha,
})

/** Declares the shared cases, each answered by `side`. */
export function carryMarksCases(side: MarksSide): void {
  /** The marks that follow from OLD's canvas onto the head's, each split into layers its own way. */
  const followed = async (marks: string[], from: Split, to: Split, headDiff = SYNTHETIC_DIFF) => {
    const { state } = await side({
      known: [canvasOf(OLD, from)],
      headDiff,
      stored: stateOn(OLD, marks),
      artifact: canvasOf(HEAD_SHA, to),
    })
    return Object.keys(state.reviewed)
  }

  it('leaves the marks alone when they were made on this very canvas', async () => {
    const marks = await side({
      known: [canvasOf(OLD), canvasOf(HEAD_SHA)],
      headDiff: TOUCHED_APP,
      stored: stateOn(HEAD_SHA, [APP]),
      artifact: canvasOf(HEAD_SHA),
    })
    expect(marks.state.reviewed).toEqual({ [APP]: true })
    expect(marks.carriedFrom).toBeUndefined()
  })

  it("drops the marks made on the commit's canvas of another merge base, which it replaced", async () => {
    const marks = await side({
      known: [canvasOf(OLD), canvasOf(HEAD_SHA)],
      headDiff: TOUCHED_APP,
      stored: { ...stateOn(HEAD_SHA, [APP_TEST]), reviewedMergeBaseSha: 'c'.repeat(40) },
      artifact: canvasOf(HEAD_SHA),
    })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })

  it('carries the marks of the files the head leaves untouched, and names their canvas', async () => {
    const marks = await side({
      known: [canvasOf(OLD)],
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, [APP, APP_TEST, RUN_PATH, OTHER]),
      artifact: canvasOf(HEAD_SHA),
    })
    expect(marks.carriedFrom).toBe(OLD)
    expect(marks.state.reviewed).toEqual({ [APP_TEST]: true })
    expect(marks.state).toMatchObject({ reviewedCanvasSha: HEAD_SHA, reviewedMergeBaseSha: BASE_SHA })
  })

  it('drops the marks when this machine does not have the canvas they were made on', async () => {
    const marks = await side({
      known: [canvasOf(HEAD_SHA)],
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, [APP_TEST]),
      artifact: canvasOf(HEAD_SHA),
    })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })

  it('reports no carry when the head changed every file the reviewer had marked', async () => {
    const marks = await side({
      known: [canvasOf(OLD)],
      headDiff: TOUCHED_APP,
      stored: stateOn(OLD, [APP]),
      artifact: canvasOf(HEAD_SHA),
    })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })

  it('carries every mark onto a canvas with the same layers of the same diff', async () => {
    const all = [APP, NEW_NAME, APP_TEST, RUN_PATH, OTHER]
    expect(await followed(all, SPLIT, SPLIT)).toEqual(all)
  })

  it('drops the marks a chunk moved into, of its file and of its layer', async () => {
    const whole = { 'run-path': { ...SPLIT['run-path'], 'src/app.ts': [1, 2] } }
    expect(await followed([APP, APP_TEST, RUN_PATH], SPLIT, whole)).toEqual([APP_TEST])
    // The other way, every chunk the layer still shows was read.
    expect(await followed([APP, APP_TEST, RUN_PATH], whole, SPLIT)).toEqual([APP, APP_TEST, RUN_PATH])
  })

  it('counts the chunks of a file together when its layer lists the file twice', async () => {
    const artifact = canvasOf(HEAD_SHA, { 'run-path': { 'src/app.ts': [1, 2] } })
    const layer = artifact.layers[0]!
    layer.files = layer.files.flatMap(f => f.hunks.map(hunk => ({ ...f, hunks: [hunk] })))
    const followedFrom = async (chunks: number[]) => {
      const known = [canvasOf(OLD, { 'run-path': { 'src/app.ts': chunks } })]
      const { state } = await side({ known, headDiff: SYNTHETIC_DIFF, stored: stateOn(OLD, [APP]), artifact })
      return Object.keys(state.reviewed)
    }
    expect(await followedFrom([1])).toEqual([])
    expect(await followedFrom([1, 2])).toEqual([APP])
  })

  it('drops the mark of a file that moved to another layer, and of both layers', async () => {
    const { 'src/app.test.ts': moved, ...rest } = SPLIT['run-path']
    const to = { 'run-path': rest, other: { ...SPLIT.other, 'src/app.test.ts': moved } }
    expect(await followed([APP, APP_TEST, RUN_PATH, OTHER], SPLIT, to)).toEqual([APP])
  })

  it('drops the marks of a layer that has another key now', async () => {
    const to = { renamed: SPLIT['run-path'], other: SPLIT.other }
    expect(await followed([APP, RUN_PATH, OTHER], SPLIT, to)).toEqual([OTHER])
  })
}
