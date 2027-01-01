// The cases review marks follow a later canvas by, run against the local app's canvas store
// (src/review/carry-marks.test.ts) and against what the viewer keeps in the browser
// (viewer/carry-marks.test.ts): both sides apply the same rule, so they answer each case the same.
import { isReviewed, marksOf } from '../../static/js/progress.js'
import { hunkId } from '../contract/keys.js'
import type { ReviewArtifact } from '../contract/review-artifact.js'
import { emptyState, type PrState } from '../contract/state.js'
import { parseUnifiedDiff, toFileEntry } from '../git/diff-collector.js'
import type { MarksForCanvas } from '../review/carry-marks.js'
import type { DiffedCommit } from '../store/derived-store.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF, syntheticArtifact } from './synthetic.js'

/** The head's diff when it changes src/app.ts and nothing else. */
export const TOUCHED_APP = SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')

/** Two paths with the same key, which a diff that has both tells apart by their order. */
export const TWINS = ['src/a-b.ts', 'src/a_b.ts'] as const

/** The part of a diff that adds a file. */
export const addedDiff = (file: string): string =>
  [
    `diff --git a/${file} b/${file}`,
    'new file mode 100644',
    'index 0000000..3333333',
    '--- /dev/null',
    // As git ends the line for a name with a space.
    `+++ b/${file}${file.includes(' ') ? '\t' : ''}`,
    '@@ -0,0 +1 @@',
    '+export const twin = 1',
    '',
  ].join('\n')

/** The parts of a diff that replace `a.txt`, which holds `text`, by a symbolic link. */
const deletedDiff = (text: string): string =>
  [
    'diff --git a/a.txt b/a.txt',
    'deleted file mode 100644',
    'index 3333333..0000000',
    '--- a/a.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    `-${text}`,
    '',
  ].join('\n')
const LINK_DIFF = addedDiff('a.txt').replace('100644', '120000')

/**
 * The files of each layer, by its key, each with the chunks of it the layer shows. A path that the diff
 * lists twice goes with a status: `a.txt deleted`.
 */
type Split = Record<string, Record<string, number[]>>

/** How the synthetic canvas splits its diff: `src/app.ts` has a chunk in each layer. */
export const SPLIT = {
  'run-path': { 'src/app.ts': [1], 'src/new-name.ts': [1], 'src/app.test.ts': [1] },
  other: { 'src/app.ts': [2], 'src/new.ts': [1], 'src/gone.ts': [1] },
}

/** The canvas of `headSha`, whose diff is `diff`, split into layers by `split`. */
export function canvasOf(headSha: string, split: Split = SPLIT, diff = SYNTHETIC_DIFF): ReviewArtifact {
  const artifact = syntheticArtifact()
  const layer = artifact.layers[0]!
  const diffFiles = parseUnifiedDiff(diff).map(toFileEntry)
  return {
    ...artifact,
    pr: { ...artifact.pr, headSha },
    files: diffFiles,
    layers: Object.entries(split).map(([key, files]) => ({
      ...layer,
      id: key,
      key,
      kind: key === 'other' ? 'other' : 'layer',
      files: Object.entries(files).map(([name, chunks]) => {
        const file = diffFiles.find(f => f.path === name || `${f.path} ${f.status}` === name)!
        const hunks = chunks.map(n => hunkId(file.key, n))
        return { path: file.path, hunks, isTest: false, annotations: [] }
      }),
    })),
  }
}

/** The marks of cards of a canvas, each named as `<layer>` or `<layer> <path>`. */
export const cardMarks = ({ layers, files }: ReviewArtifact, ...cards: string[]): string[] =>
  layers.flatMap(layer =>
    marksOf(
      layer.files.filter(f => cards.includes(layer.key) || cards.includes(`${layer.key} ${f.path}`)),
      files
    )
  )

/** The cards of `artifact` that `state` shows as reviewed, named as `cardMarks` takes them. */
export const reviewedCards = (artifact: ReviewArtifact, state: PrState): string[] =>
  artifact.layers.flatMap(layer => [
    ...(isReviewed(marksOf(layer.files, artifact.files), state) ? [layer.key] : []),
    ...layer.files
      .filter(f => isReviewed(marksOf([f], artifact.files), state))
      .map(f => `${layer.key} ${f.path}`),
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
   * a canvas split by `from`: OLD's, or of the commit `on`, whose diff is `onDiff`.
   */
  const follow = async (
    cards: string[],
    {
      from = SPLIT,
      to = SPLIT,
      on = OLD,
      onDiff = SYNTHETIC_DIFF,
      headDiff = SYNTHETIC_DIFF,
    }: {
      from?: Split
      to?: Split
      on?: DiffedCommit
      onDiff?: string
      headDiff?: string
    }
  ) => {
    const artifact = canvasOf(HEAD_SHA, to, headDiff)
    const marks = await side({
      diffs: [
        [on, onDiff],
        [HEAD, headDiff],
      ],
      stored: markedOn(on, cardMarks(canvasOf(on.headSha, from, onDiff), ...cards)),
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
    const stored = markedOn(OLD, cardMarks(artifact, APP_TEST))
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

  it('keeps the mark of a file when one whose path has the same key joins the diff, or leaves it', async () => {
    const [alone, both] = [{ twins: { [TWINS[1]]: [1] } }, { twins: { [TWINS[0]]: [1], [TWINS[1]]: [1] } }]
    const [aloneDiff, bothDiff] = [addedDiff(TWINS[1]), TWINS.map(addedDiff).join('')]
    const read = `twins ${TWINS[1]}`
    const joins = await follow([read], { from: alone, onDiff: aloneDiff, to: both, headDiff: bothDiff })
    expect(joins.cards).toEqual([read])
    const leaves = await follow([read], { from: both, onDiff: bothDiff, to: alone, headDiff: aloneDiff })
    expect(leaves.cards).toEqual(['twins', read])
  })

  describe('a file replaced by a symbolic link, its two parts in two layers and only the first read', () => {
    const both = { gone: { 'a.txt deleted': [1] }, link: { 'a.txt added': [1] } }
    const onDiff = deletedDiff('one') + LINK_DIFF
    const later = { from: both, onDiff, on: { ...HEAD, mergeBaseSha: 'c'.repeat(40) } }

    it.each([
      ['on this very diff', { ...later, on: HEAD }],
      ['on another base with the same change', later],
    ])('shows the first alone as reviewed %s', async (_name, input) => {
      const { cards } = await follow(['gone'], { ...input, to: both, headDiff: onDiff })
      expect(cards).toEqual(['gone', 'gone a.txt'])
    })

    it('shows neither when the replaced file has other text on the new base', async () => {
      const headDiff = deletedDiff('two') + LINK_DIFF
      expect((await follow(['gone'], { ...later, to: both, headDiff })).cards).toEqual([])
    })

    it('does not show the link as reviewed when the new base has no such file', async () => {
      const to = { link: both.link }
      expect((await follow(['gone'], { ...later, to, headDiff: LINK_DIFF })).cards).toEqual([])
    })
  })

  it('opens a layer merged from two of which one was read, and keeps the files that were', async () => {
    const from = { read: { 'src/app.test.ts': [1] }, unread: { 'src/new.ts': [1] } }
    const { cards } = await follow(['read'], { from, to: { both: { ...from.read, ...from.unread } } })
    expect(cards).toEqual(['both src/app.test.ts'])
  })
}
