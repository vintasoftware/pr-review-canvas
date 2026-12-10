// @vitest-environment node
import { addedLines, classifyLines } from './classify.js'
import type { ReportBranches, ReportFile, ReportLine, ReportRegion } from './model.js'

function report(
  lines: Record<number, ReportLine>,
  branches: Record<number, ReportBranches> = {},
  regions: ReportRegion[] = []
): ReportFile {
  return {
    path: 'a.py',
    lines: new Map(Object.entries(lines).map(([line, data]) => [Number(line), data])),
    branches: new Map(Object.entries(branches).map(([line, data]) => [Number(line), data])),
    regions,
  }
}

const fn = (start: number, end: number, ran: number, total: number): ReportRegion => ({
  kind: 'function',
  start,
  end,
  ran,
  total,
})

describe('addedLines', () => {
  it('numbers the added lines on the new side, across hunks, skipping deleted and context lines', () => {
    const patch = [
      'diff --git a/a.py b/a.py',
      '@@ -1,4 +1,5 @@',
      ' one',
      '-two',
      '+TWO',
      '+two and a half',
      ' three',
      '-four',
      '+FOUR',
      '@@ -20,2 +21,3 @@ def tail():',
      ' twenty',
      '+twenty-one',
      ' twenty-two',
      '\\ No newline at end of file',
      '+twenty-three',
    ].join('\n')
    expect(addedLines(patch)).toEqual([2, 3, 5, 22, 24])
  })

  it('has no added lines for an empty patch or a pure deletion', () => {
    expect(addedLines('')).toEqual([])
    expect(addedLines('@@ -1,2 +0,0 @@\n-a\n-b')).toEqual([])
  })
})

describe('classifyLines', () => {
  it.each([
    ['not covered: no hits', { hits: 0 }, {}, [], { state: 'u', hits: 0 }],
    [
      'not covered even with branch data',
      { hits: 0 },
      { 5: { taken: 0, total: 2 } },
      [],
      { state: 'u', hits: 0 },
    ],
    ['covered: ran', { hits: 3 }, {}, [], { state: 'c', hits: 3 }],
    ['covered: ran, count unknown', { hits: null }, {}, [], { state: 'c', hits: null }],
    ['covered: every branch ran', { hits: 3 }, { 5: { taken: 2, total: 2 } }, [], { state: 'c', hits: 3 }],
    [
      'partly: a branch never ran',
      { hits: 3 },
      { 5: { taken: 1, total: 2 } },
      [],
      { state: 'p', hits: 3, partial: 'b1/2' },
    ],
    [
      'partly: no branch ran',
      { hits: 1 },
      { 5: { taken: 0, total: 2 } },
      [],
      { state: 'p', hits: 1, partial: 'b0/2' },
    ],
    [
      'partly: header of a partly run region',
      { hits: 1 },
      {},
      [fn(5, 9, 2, 3)],
      { state: 'p', hits: 1, partial: 'f2/3' },
    ],
    // A def line runs on import; a body that never ran is still only partly covered, not uncovered.
    [
      'partly: header of a region that never ran',
      { hits: null },
      {},
      [fn(5, 9, 0, 3)],
      { state: 'p', hits: null, partial: 'f0/3' },
    ],
    ['covered: header of a fully run region', { hits: 1 }, {}, [fn(5, 9, 3, 3)], { state: 'c', hits: 1 }],
    ['covered: inside a partly run region', { hits: 1 }, {}, [fn(4, 9, 2, 3)], { state: 'c', hits: 1 }],
    [
      'partly: the branch detail wins',
      { hits: 1 },
      { 5: { taken: 1, total: 4 } },
      [fn(5, 9, 2, 3)],
      { state: 'p', hits: 1, partial: 'b1/4' },
    ],
    [
      'partly: the partial region of two on one header',
      { hits: 1 },
      {},
      [fn(5, 9, 3, 3), { ...fn(5, 20, 4, 6), kind: 'class' as const }],
      { state: 'p', hits: 1, partial: 'f4/6' },
    ],
  ])('%s', (_, data, branches, regions, expected) => {
    const file = report(
      { 5: data as ReportLine },
      branches as Record<number, ReportBranches>,
      regions as ReportRegion[]
    )
    expect(classifyLines(file, [5])).toStrictEqual([{ line: 5, ...expected }])
  })

  it('judges only added lines the report lists, in the order given', () => {
    const file = report({ 1: { hits: 1 }, 2: { hits: 0 }, 4: { hits: 2 }, 7: { hits: 0 } })
    // 3 is added but not executable; 1 and 7 are listed but not added (context or deleted lines).
    expect(classifyLines(file, [2, 3, 4])).toStrictEqual([
      { line: 2, state: 'u', hits: 0 },
      { line: 4, state: 'c', hits: 2 },
    ])
  })

  it('keeps the test names of each line', () => {
    const names = new Set(['t::a'])
    const file = report(
      { 1: { hits: null, tests: names }, 2: { hits: 0, tests: new Set(['t::b']) } },
      { 1: { taken: 1, total: 2 } }
    )
    expect(classifyLines(file, [1, 2])).toStrictEqual([
      { line: 1, state: 'p', hits: null, partial: 'b1/2', tests: names },
      { line: 2, state: 'u', hits: 0, tests: new Set(['t::b']) },
    ])
  })
})
