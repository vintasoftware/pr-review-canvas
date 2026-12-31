// The cases review marks follow a later canvas by, run against the local app's canvas store
// (src/review/carry-marks.test.ts) and against what the viewer keeps in the browser
// (viewer/carry-marks.test.ts): both sides apply the same rule, so they answer each case the same.
import { isReviewed, marksOf } from '../../static/js/progress.js'
import { hunkId, sanitizeKey } from '../contract/keys.js'
import type { ReviewArtifact } from '../contract/review-artifact.js'
import { emptyState, type PrState } from '../contract/state.js'
import type { MarksForCanvas } from '../review/carry-marks.js'
import type { DiffedCommit } from '../store/derived-store.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF, syntheticArtifact } from './synthetic.js'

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

/** The marks of cards of a canvas split by `split`, each named as `<layer>` or `<layer> <path>`. */
export const cardMarks = (split: Split, ...cards: string[]): string[] =>
  canvasOf(HEAD_SHA, split).layers.flatMap(layer =>
    marksOf(layer.files.filter(f => cards.includes(layer.key) || cards.includes(`${layer.key} ${f.path}`)))
  )

/** The cards of `artifact` that `state` shows as reviewed, named as `cardMarks` takes them. */
export const reviewedCards = (artifact: ReviewArtifact, state: PrState): string[] =>
  artifact.layers.flatMap(layer => [
    ...(isReviewed(marksOf(layer.files), state) ? [layer.key] : []),
    ...layer.files.filter(f => isReviewed(marksOf([f]), state)).map(f => `${layer.key} ${f.path}`),
  ])

/**
 * One machine's answer: its reviewer opened the canvases of `diffs`, each a diff and its text, their
 * marks are `stored`, and the page shows `artifact`, the canvas of the head on BASE_SHA.
 */
export type MarksSide = (input: {
  diffs: ReadonlyArray<readonly [DiffedCommit, string]>
  stored: PrState
  artifact: ReviewArtifact
}) => Promise<MarksForCanvas>

const HEAD: DiffedCommit = { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }
const OLD: DiffedCommit = { headSha: 'e'.repeat(40), mergeBaseSha: BASE_SHA }
const APP = 'run-path src/app.ts'
const APP_TEST = 'run-path src/app.test.ts'

export const markedOn = (diff: DiffedCommit, marks: string[]): PrState => ({
  ...emptyState('2026-09-10T12:00:00.000Z'),
  reviewed: Object.fromEntries(marks.map(mark => [mark, true as const])),
  reviewedCanvasSha: diff.headSha,
  reviewedMergeBaseSha: diff.mergeBaseSha,
})

/** Declares the shared cases, each answered by `side`. */
export function carryMarksCases(side: MarksSide): void {
  /**
   * The cards that show as reviewed on the head's canvas, split by `to`, after `cards` were marked on
   * a canvas split by `from`: OLD's, or of the diff `on`.
   */
  const follow = async (
    cards: string[],
    {
      from = SPLIT,
      to = SPLIT,
      on = OLD,
      headDiff = SYNTHETIC_DIFF,
    }: {
      from?: Split
      to?: Split
      on?: DiffedCommit
      headDiff?: string
    }
  ) => {
    const artifact = canvasOf(HEAD_SHA, to)
    const marks = await side({
      diffs: [
        [on, SYNTHETIC_DIFF],
        [HEAD, headDiff],
      ],
      stored: markedOn(on, cardMarks(from, ...cards)),
      artifact,
    })
    return { cards: reviewedCards(artifact, marks.state), ...marks }
  }

  it('leaves the marks alone when they were made on this very diff', async () => {
    const { cards, carriedFrom } = await follow([APP], { on: HEAD })
    expect(cards).toEqual([APP])
    expect(carriedFrom).toBeUndefined()
  })

  it('carries the marks of the files the head leaves untouched, and names their canvas', async () => {
    const { cards, carriedFrom, state } = await follow(['run-path', 'other'], { headDiff: TOUCHED_APP })
    expect(cards).toEqual(['run-path src/new-name.ts', APP_TEST, 'other src/new.ts', 'other src/gone.ts'])
    expect(carriedFrom).toBe(OLD.headSha)
    expect(state).toMatchObject({ reviewedCanvasSha: HEAD_SHA, reviewedMergeBaseSha: BASE_SHA })
  })

  it('carries them onto the same commit diffed from another base, for the same files', async () => {
    const moved = { headSha: HEAD_SHA, mergeBaseSha: 'c'.repeat(40) }
    const { cards, carriedFrom } = await follow([APP, APP_TEST], { on: moved, headDiff: TOUCHED_APP })
    expect(cards).toEqual([APP_TEST])
    expect(carriedFrom).toBe(HEAD_SHA)
  })

  it('drops the marks when this machine cannot read the diff they were made on', async () => {
    const artifact = canvasOf(HEAD_SHA)
    const stored = markedOn(OLD, cardMarks(SPLIT, APP_TEST))
    const marks = await side({ diffs: [[HEAD, SYNTHETIC_DIFF]], stored, artifact })
    expect(marks.state.reviewed).toEqual({})
    expect(marks.carriedFrom).toBeUndefined()
  })

  it('reports no carry when the head changed every file the reviewer had marked', async () => {
    const { state, carriedFrom } = await follow([APP], { headDiff: TOUCHED_APP })
    expect(state.reviewed).toEqual({})
    expect(carriedFrom).toBeUndefined()
  })

  const WHOLE_APP = { 'run-path': { ...SPLIT['run-path'], 'src/app.ts': [1, 2] } }

  it.each([
    ['another commit', OLD],
    ['the same commit', HEAD],
  ])('opens a card that a chunk nobody read moved into, on a canvas of %s', async (_name, on) => {
    const read = ['run-path src/new-name.ts', APP_TEST]
    expect((await follow(['run-path'], { on, to: WHOLE_APP })).cards).toEqual(read)
    // The other way, every chunk the cards still show was read.
    expect((await follow(['run-path'], { on, from: WHOLE_APP })).cards).toEqual([
      'run-path',
      APP,
      ...read,
      'other src/app.ts',
    ])
  })

  it('keeps the mark of a file that moved to another layer', async () => {
    const { 'src/app.test.ts': moved, ...rest } = SPLIT['run-path']
    const to = { 'run-path': rest, other: { ...SPLIT.other, 'src/app.test.ts': moved } }
    const { cards } = await follow(['run-path'], { to })
    expect(cards).toEqual(['run-path', APP, 'run-path src/new-name.ts', 'other src/app.test.ts'])
  })

  it('keeps the marks of a layer that has another key now', async () => {
    const { cards } = await follow(['run-path'], { to: { renamed: SPLIT['run-path'], other: SPLIT.other } })
    expect(cards).toEqual([
      'renamed',
      'renamed src/app.ts',
      'renamed src/new-name.ts',
      'renamed src/app.test.ts',
    ])
  })

  it('opens a layer merged from two of which one was read, and keeps the files that were', async () => {
    const from = { read: { 'src/app.test.ts': [1] }, unread: { 'src/new.ts': [1] } }
    const { cards } = await follow(['read'], { from, to: { both: { ...from.read, ...from.unread } } })
    expect(cards).toEqual(['both src/app.test.ts'])
  })
}
