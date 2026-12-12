import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../src/git/diff-collector.js'
import { marksFrom } from '../src/review/carry-marks.js'
import { carryMarksCases } from '../src/testing/carry-marks-cases.js'
import { HEAD_SHA, SYNTHETIC_DIFF } from '../src/testing/synthetic.js'
import { browserState } from './review-state.js'

function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  } as unknown as Storage
}

const KEY = 'github/acme/widgets/42@reviewer'

// The local app's cases (src/review/carry-marks.test.ts), on what the browser keeps: earlier visits
// opened the known canvases and wrote the marks; this one opens the head's canvas, and reads each
// diff from GitHub, here from the canvases' own diffs.
describe('marks following a canvas in the browser', () => {
  carryMarksCases(async ({ known, headDiff, stored, artifact }) => {
    const local = memoryStorage()
    const before = browserState(local, memoryStorage())
    for (const canvas of known) await before.learn(canvas)
    await before.write(KEY, stored)

    const now = browserState(local, memoryStorage())
    await now.learn(artifact)
    const diffs: Record<string, string> = { [HEAD_SHA]: headDiff }
    return marksFrom(
      {
        ...now.carry(KEY),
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
  })
})
