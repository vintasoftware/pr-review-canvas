import { CanvasCoverageSchema, type CanvasCoverage } from '../contract/coverage.js'
import { createFakeGit } from '../testing/fakes.js'
import { carryCoverage } from './carry.js'
import { encodeCoverage, type FileInput } from './encode.js'

const BASIS = 'b'.repeat(40)
const HEAD = 'h'.repeat(40)

const names = (count: number) =>
  new Set(Array.from({ length: count }, (_, i) => `t${String(i).padStart(2, '0')}`))

function basisCoverage(files: Record<string, FileInput>): CanvasCoverage {
  return CanvasCoverageSchema.parse(
    encodeCoverage({
      collectedAt: '2026-12-01T10:00:00.000Z',
      tools: ['coverage.py'],
      reports: ['coverage.json'],
      files: new Map(Object.entries(files)),
    })
  )
}

const SAME = 'def f():\n    return 1\n'
const git = createFakeGit({
  blobs: {
    [`${BASIS}:same.py`]: SAME,
    [`${HEAD}:same.py`]: SAME,
    [`${BASIS}:edited.py`]: 'x = 1\n',
    [`${HEAD}:edited.py`]: 'x = 2\n',
    [`${BASIS}:gone.py`]: SAME,
    [`${BASIS}:measured.py`]: SAME,
    [`${HEAD}:measured.py`]: SAME,
    [`${BASIS}:stale.py`]: SAME,
    [`${HEAD}:stale.py`]: SAME,
  },
})

const coverage = basisCoverage({
  'same.py': {
    source: 'report',
    status: 'ok',
    lines: [
      { line: 1, state: 'p', hits: null, partial: 'f0/1', tests: names(22) },
      { line: 2, state: 'u', hits: 0 },
    ],
  },
  'edited.py': { source: 'report', status: 'ok', lines: [{ line: 1, state: 'c', hits: 2 }] },
  'gone.py': { source: 'report', status: 'ok', lines: [{ line: 1, state: 'c', hits: 2 }] },
  'measured.py': { source: 'report', status: 'ok', lines: [{ line: 1, state: 'u', hits: 0 }] },
  'stale.py': { source: 'report', status: 'stale' },
  'unknown.py': { source: 'report', status: 'ok', lines: [{ line: 1, state: 'c', hits: 2 }] },
})

describe('carryCoverage', () => {
  it('carries a file the basis measured and the head leaves as it was, names and counts kept', async () => {
    const files = await carryCoverage(git, HEAD, { headSha: BASIS, coverage }, ['same.py'], new Map())
    expect(files).toStrictEqual(
      new Map([
        [
          'same.py',
          {
            source: 'carried',
            status: 'ok',
            lines: [
              { line: 1, state: 'p', hits: null, partial: 'f0/1', tests: names(20), more: 2 },
              { line: 2, state: 'u', hits: 0 },
            ],
          },
        ],
      ])
    )
    const again = basisCoverage(Object.fromEntries(files))
    expect(again.files['same.py']).toStrictEqual({ ...coverage.files['same.py'], source: 'carried' })
    expect(again.testSets).toStrictEqual(coverage.testSets)
  })

  it('carries no file the head changed or removed, git cannot find, or the basis did not measure', async () => {
    const files = await carryCoverage(
      git,
      HEAD,
      { headSha: BASIS, coverage },
      ['edited.py', 'gone.py', 'stale.py', 'unknown.py', 'unlisted.py'],
      new Map()
    )
    expect(files).toStrictEqual(new Map())
  })

  it('lets an entry from the reports read now win, even a stale one', async () => {
    const measured = new Map<string, FileInput>([
      ['measured.py', { source: 'report', status: 'ok', lines: [{ line: 1, state: 'c', hits: 5 }] }],
      ['same.py', { source: 'report', status: 'stale' }],
    ])
    const files = await carryCoverage(
      git,
      HEAD,
      { headSha: BASIS, coverage },
      ['measured.py', 'same.py'],
      measured
    )
    expect(files).toStrictEqual(measured)
    expect(files).not.toBe(measured)
  })

  it('gives back what was measured when there is no basis coverage', async () => {
    const measured = new Map<string, FileInput>([['a.py', { source: 'report', status: 'stale' }]])
    expect(await carryCoverage(git, HEAD, null, ['a.py', 'same.py'], measured)).toStrictEqual(measured)
  })
})
