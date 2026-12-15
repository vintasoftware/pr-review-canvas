// @vitest-environment node
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PACKAGE_ROOT } from '../server/context.js'
import { parseLcov } from './lcov.js'
import type { ParsedReport, ReportFile } from './model.js'

const FIXTURES = path.join(PACKAGE_ROOT, '__fixtures__', 'test-coverage', 'lcov')

async function fixture(name: string): Promise<ParsedReport> {
  return parseLcov(await readFile(path.join(FIXTURES, name), 'utf8'))
}

/** A file's data as plain objects, so a test reads as the report would. */
function plain(file: ReportFile | undefined) {
  if (file === undefined) {
    throw new Error('the report has no such file')
  }
  return {
    path: file.path,
    lines: Object.fromEntries([...file.lines].map(([line, data]) => [line, data.hits])),
    branches: Object.fromEntries(file.branches),
    regions: file.regions,
  }
}

describe('parseLcov', () => {
  it('reads a Vitest report: hits per line and branches per line, and no function extents', async () => {
    const report = await fixture('vitest.info')
    expect(report.tool).toBe('lcov')
    expect(report.sources).toEqual([])
    expect(report.files.map(plain)).toEqual([
      {
        path: 'src/auth.ts',
        lines: { 2: 2, 3: 1, 5: 1, 9: 0, 13: 1, 16: 1, 17: 1, 19: 0 },
        branches: { 2: { taken: 4, total: 4 }, 5: { taken: 1, total: 2 }, 16: { taken: 1, total: 2 } },
        // Istanbul writes `FN:<line>,<name>`: without an end line no region can be judged.
        regions: [],
      },
    ])
    expect(report.files[0]!.lines.get(2)).toEqual({ hits: 2 })
  })

  it('reads lcov 2 records: function extents, branch flags, and one file spread over sections', async () => {
    const report = await fixture('lcov2.info')
    expect(report.files.map(plain)).toEqual([
      {
        path: '/work/repo/src/parse.c',
        // The two sections of the file add up, as lcov merges them.
        lines: { 3: 4, 4: 4, 5: 4, 6: 2, 8: 5, 12: 0, 13: 0, 14: 1 },
        branches: {
          4: { taken: 2, total: 2 },
          // Two branch names that differ only after a comma stay two branches.
          5: { taken: 1, total: 2 },
          // The exception branch counts: `-` (never evaluated) in one section, taken in the other.
          // The unreachable branch does not count.
          6: { taken: 1, total: 1 },
        },
        // The function both sections name counts once.
        regions: [
          { kind: 'function', start: 3, end: 9, ran: 5, total: 5 },
          { kind: 'function', start: 12, end: 15, ran: 1, total: 3 },
        ],
      },
      {
        path: 'src/old.c',
        lines: { 2: 1, 3: 1, 5: 0, 10: 1 },
        branches: {},
        // The old `FN:<start>,<end>,<name>` form gives an extent; a name with commas does not.
        regions: [{ kind: 'function', start: 2, end: 6, ran: 2, total: 3 }],
      },
    ])
  })

  it('skips records it cannot read, and data outside any section', () => {
    const report = parseLcov(
      [
        'DA:1,1',
        'SF:src/a.ts',
        'DA:x,1',
        'DA:0,3',
        'DA:2',
        'DA:3,-4',
        'DA:4,1,checksum',
        'BRDA:4,0',
        'BRDA:x,0,0,1',
        'BRDA:4,z,0,1',
        'BRDA:4,0,0,many',
        'FN:9',
        'FNL:0,abc',
        'FNL:1,7,5',
        'end_of_record',
        'end_of_record',
        'DA:5,1',
      ].join('\n')
    )
    expect(report.files.map(plain)).toEqual([
      { path: 'src/a.ts', lines: { 3: 0, 4: 1 }, branches: {}, regions: [] },
    ])
  })

  it('reads CRLF line ends, and keeps a section the file ends without closing', () => {
    const report = parseLcov('SF:src/a.ts\r\nDA:1,1\r\nend_of_record\r\nSF:src/b.ts\r\nDA:2,0\r\n')
    expect(report.files.map(plain)).toEqual([
      { path: 'src/a.ts', lines: { 1: 1 }, branches: {}, regions: [] },
      { path: 'src/b.ts', lines: { 2: 0 }, branches: {}, regions: [] },
    ])
  })

  it('leaves out a region with no executable line, and a file with nothing measured', () => {
    const report = parseLcov(
      'SF:src/a.ts\nFNL:0,1,2\nDA:5,1\nend_of_record\nSF:src/empty.ts\nend_of_record\n'
    )
    expect(report.files.map(plain)).toEqual([
      { path: 'src/a.ts', lines: { 5: 1 }, branches: {}, regions: [] },
    ])
  })
})
