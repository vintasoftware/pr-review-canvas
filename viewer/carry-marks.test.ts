import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../src/git/diff-collector.js'
import { marksFrom } from '../src/review/carry-marks.js'
import { carryMarksCases } from '../src/testing/carry-marks-cases.js'
import { browserState } from './review-state.js'

const KEY = 'github/acme/widgets/42@reviewer'

// The local app's cases (src/review/carry-marks.test.ts), on what the browser keeps: an earlier visit
// wrote the marks; this one opens the head's canvas, and reads each diff from GitHub.
describe('marks following a canvas in the browser', () => {
  carryMarksCases(async ({ diffs, stored, artifact }) => {
    const items = new Map<string, string>()
    const local = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    } as unknown as Storage
    await browserState(local).write(KEY, stored)

    const now = browserState(local)
    await now.learn(artifact)
    return marksFrom(
      commit => {
        const text = diffs.find(
          ([d]) => d.headSha === commit.headSha && d.mergeBaseSha === commit.mergeBaseSha
        )?.[1]
        if (text === undefined) return Promise.resolve(null)
        const collected = parseUnifiedDiff(text)
        return Promise.resolve({ files: collected.map(toFileEntry), patches: toPatchMap(collected) })
      },
      artifact,
      artifact.pr,
      (await now.read(KEY))!
    )
  })
})
