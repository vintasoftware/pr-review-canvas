import { emptyState } from '../src/contract/state.js'
import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../src/git/diff-collector.js'
import { marksFrom } from '../src/review/carry-marks.js'
import { canvasOf, carryMarksCases, type MarksSide, OLD, SPLIT } from '../src/testing/carry-marks-cases.js'
import { HEAD_SHA, SYNTHETIC_DIFF } from '../src/testing/synthetic.js'
import { browserState } from './review-state.js'

const KEY = 'github/acme/widgets/42@reviewer'

// The local app's cases (src/review/carry-marks.test.ts), on what the browser keeps: earlier visits
// opened the known canvases and wrote the marks; this one opens the head's canvas, and reads each
// diff from GitHub, here from the canvases' own diffs. `between` changes what is kept between them.
const inBrowser =
  (between: (kept: string) => string = kept => kept): MarksSide =>
  async ({ known, headDiff, stored, artifact }) => {
    const items = new Map<string, string>()
    const local = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    } as unknown as Storage
    const before = browserState(local)
    for (const canvas of known) await before.learn(canvas)
    await before.write(KEY, stored)
    for (const [key, kept] of items) items.set(key, between(kept))

    const now = browserState(local)
    await now.learn(artifact)
    const diffs: Record<string, string> = { [HEAD_SHA]: headDiff }
    return marksFrom(
      {
        markedCanvas: sha => now.markedCanvas(KEY, sha),
        diffOf: commit => {
          const text =
            diffs[commit.headSha] ??
            (known.some(c => c.pr.headSha === commit.headSha) ? SYNTHETIC_DIFF : null)
          if (text === null) return Promise.resolve(null)
          const collected = parseUnifiedDiff(text)
          return Promise.resolve({ files: collected.map(toFileEntry), patches: toPatchMap(collected) })
        },
      },
      artifact,
      { headSha: artifact.pr.headSha, mergeBaseSha: artifact.pr.mergeBaseSha },
      (await now.read(KEY)) ?? stored
    )
  }

describe('marks following a canvas in the browser', () => {
  carryMarksCases(inBrowser())
})

it('follows the marks an older viewer kept, but none on a file that was split across layers', async () => {
  // It kept each file of the marked canvas as the hash of its path, with no chunks.
  const older = inBrowser(kept => {
    const state = JSON.parse(kept)
    for (const [layer, files] of Object.entries<Array<{ path: string }>>(state.marked.layers)) {
      state.marked.layers[layer] = files.map(f => f.path)
    }
    return JSON.stringify(state)
  })
  const followed = async (from: Parameters<typeof canvasOf>[1], marks: string[]) => {
    const { state } = await older({
      known: [canvasOf(OLD, from)],
      headDiff: SYNTHETIC_DIFF,
      stored: {
        ...emptyState('2026-09-10T12:00:00.000Z'),
        reviewed: Object.fromEntries(marks.map(id => [id, true as const])),
        reviewedCanvasSha: OLD,
      },
      artifact: canvasOf(HEAD_SHA),
    })
    return Object.keys(state.reviewed)
  }
  const [layer, app, test] = ['', '/file:src_app_ts', '/file:src_app_test_ts'].map(f => `layer:run-path${f}`)
  expect(await followed(SPLIT, [layer!, app!, test!])).toEqual([test])
  const whole = { 'run-path': { ...SPLIT['run-path'], 'src/app.ts': [1, 2] } }
  expect(await followed(whole, [layer!, app!, test!])).toEqual([app, test, layer])
})
