// @vitest-environment node
import { mergeReports } from './merge.js'
import type { ReportFile, ReportLine, ReportRegion } from './model.js'

function file(
  filePath: string,
  lines: [number, ReportLine][],
  branches: [number, { taken: number; total: number }][] = [],
  regions: ReportRegion[] = []
): ReportFile {
  return { path: filePath, lines: new Map(lines), branches: new Map(branches), regions }
}

function region(
  start: number,
  end: number,
  ran: number,
  total: number,
  kind: ReportRegion['kind'] = 'function'
) {
  return { kind, start, end, ran, total }
}

describe('mergeReports', () => {
  it('keeps one file per path, in path order, untouched when only one report has it', () => {
    const b = file('src/b.ts', [[1, { hits: 1 }]])
    const a = file('src/a.ts', [[2, { hits: 0 }]])
    const merged = mergeReports([b, a])
    expect(merged.map(f => f.path)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(merged[0]).toBe(a)
    expect(mergeReports([])).toEqual([])
  })

  it('merges two reports of one file line by line, the highest count winning', () => {
    const unit = file('a.py', [
      [1, { hits: 0 }],
      [2, { hits: 3 }],
      [3, { hits: null }],
      [5, { hits: 0 }],
    ])
    const integration = file('a.py', [
      [4, { hits: 1 }],
      [1, { hits: 2 }],
      [2, { hits: 1 }],
      [3, { hits: 0 }],
      [5, { hits: null }],
    ])
    const [merged] = mergeReports([unit, integration])
    // A known count beats "ran, count unknown" (null), even a count of 0.
    expect([...merged!.lines]).toStrictEqual([
      [1, { hits: 2 }],
      [2, { hits: 3 }],
      [3, { hits: 0 }],
      [4, { hits: 1 }],
      [5, { hits: 0 }],
    ])
  })

  it('keeps a line null only when every report leaves its count unknown', () => {
    const [merged] = mergeReports([file('a.py', [[1, { hits: null }]]), file('a.py', [[1, { hits: null }]])])
    expect(merged!.lines.get(1)).toStrictEqual({ hits: null })
  })

  it('joins the test names of a line, and keeps them when one report has none', () => {
    const [merged] = mergeReports([
      file('a.py', [
        [1, { hits: null, tests: new Set(['t::a', 't::b']) }],
        [2, { hits: null, tests: new Set(['t::a']) }],
        [3, { hits: 1 }],
      ]),
      file('a.py', [
        [1, { hits: null, tests: new Set(['t::b', 't::c']) }],
        [2, { hits: 4 }],
        [3, { hits: null, tests: new Set(['t::d']) }],
      ]),
    ])
    expect([...merged!.lines]).toEqual([
      [1, { hits: null, tests: new Set(['t::a', 't::b', 't::c']) }],
      [2, { hits: 4, tests: new Set(['t::a']) }],
      [3, { hits: 1, tests: new Set(['t::d']) }],
    ])
  })

  it('takes the larger taken and total of each branch line', () => {
    const [merged] = mergeReports([
      file(
        'a.ts',
        [[1, { hits: 1 }]],
        [
          [1, { taken: 1, total: 4 }],
          [2, { taken: 1, total: 2 }],
          [5, { taken: 2, total: 2 }],
        ]
      ),
      file(
        'a.ts',
        [[1, { hits: 1 }]],
        [
          [1, { taken: 2, total: 2 }],
          [2, { taken: 0, total: 4 }],
          [3, { taken: 0, total: 2 }],
        ]
      ),
    ])
    expect([...merged!.branches]).toEqual([
      [1, { taken: 2, total: 4 }],
      [2, { taken: 1, total: 4 }],
      [3, { taken: 0, total: 2 }],
      [5, { taken: 2, total: 2 }],
    ])
  })

  it('keeps regions from whichever report has them, the fuller one when both do', () => {
    const lines: [number, ReportLine][] = [[1, { hits: 1 }]]
    const [merged] = mergeReports([
      file('a.py', lines, [], [region(10, 20, 1, 3), region(1, 30, 2, 9, 'class'), region(40, 45, 2, 2)]),
      file('a.py', lines),
      file(
        'a.py',
        lines,
        [],
        [
          region(10, 20, 2, 3),
          region(1, 30, 1, 10, 'class'),
          region(1, 5, 0, 1),
          region(10, 20, 2, 3, 'class'),
        ]
      ),
      file('a.py', lines, [], [region(40, 45, 1, 2)]),
    ])
    expect(merged!.regions).toEqual([
      region(1, 5, 0, 1),
      region(1, 30, 1, 10, 'class'),
      region(10, 20, 2, 3),
      region(10, 20, 2, 3, 'class'),
      region(40, 45, 2, 2),
    ])
  })
})
