// @ts-check
// @vitest-environment node
import { emptyState } from '../../src/contract/state.js'
import { APP_MARK, RUN_PATH_MARKS, syntheticArtifact } from '../../src/testing/synthetic.js'
import { filesReviewed, isReviewed, layerProgress, marksOf, progressSummary, withMarks } from './progress.js'

describe('progress', () => {
  const artifact = syntheticArtifact()
  const layer = artifact.layers[0]
  if (!layer) {
    throw new Error('no layer')
  }

  it('marks apart two paths with one key and two entries of one path, and nothing for an empty card', () => {
    const files = [
      { path: 'src/a-b.ts', hunks: ['src_a_b_ts#1'] },
      { path: 'src/a_b.ts', hunks: ['src_a_b_ts_2#1'] },
      // The diff of a file replaced by a symbolic link: deleted, then added.
      { path: 'src/a-b.ts', hunks: ['src_a_b_ts_3#1'] },
    ]
    const diff = [
      { key: 'src_a_b_ts', status: /** @type {const} */ ('deleted') },
      { key: 'src_a_b_ts_2', status: /** @type {const} */ ('deleted') },
      { key: 'src_a_b_ts_3', status: /** @type {const} */ ('added') },
    ]
    const state = { reviewed: withMarks({}, marksOf(files.slice(0, 1), diff), true) }
    expect(files.map(f => isReviewed(marksOf([f], diff), state))).toEqual([true, false, false])
    expect(isReviewed(marksOf(files, diff), state)).toBe(false)
    expect(isReviewed(marksOf([], diff), state)).toBe(false)
  })

  it('reports none, partial, and done from the marks of its files', () => {
    const none = emptyState('x')
    expect(layerProgress(layer, artifact.files, none)).toBe('none')
    expect(filesReviewed(layer, artifact.files, none)).toBe(0)
    const partial = { ...none, reviewed: withMarks({}, [APP_MARK], true) }
    expect(layerProgress(layer, artifact.files, partial)).toBe('partial')
    expect(filesReviewed(layer, artifact.files, partial)).toBe(1)
    expect(
      layerProgress(layer, artifact.files, { ...none, reviewed: withMarks({}, RUN_PATH_MARKS, true) })
    ).toBe('done')
  })

  it('counts only non-Other layers in the summary', () => {
    const none = emptyState('x')
    expect(progressSummary(artifact, none)).toEqual({ done: 0, total: 1, percent: 0 })
    const every = marksOf(
      artifact.layers.flatMap(l => l.files),
      artifact.files
    )
    const done = { ...none, reviewed: withMarks({}, every, true) }
    expect(progressSummary(artifact, done)).toEqual({ done: 1, total: 1, percent: 100 })
    expect(
      progressSummary({ ...artifact, layers: artifact.layers.filter(l => l.kind === 'other') }, none)
    ).toEqual({
      done: 0,
      total: 0,
      percent: 0,
    })
  })
})
