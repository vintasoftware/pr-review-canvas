// @vitest-environment node
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PACKAGE_ROOT } from '../server/context.js'
import { parseCoveragePy } from './coveragepy.js'
import type { ParsedReport, ParseResult, ReportFile } from './model.js'

const FIXTURES = path.join(PACKAGE_ROOT, '__fixtures__', 'test-coverage', 'pytest')

async function fixture(name: string): Promise<ParsedReport> {
  return parsed(parseCoveragePy(await readFile(path.join(FIXTURES, name), 'utf8')))
}

function parsed(result: ParseResult): ParsedReport {
  if ('skip' in result) {
    throw new Error(`the report was skipped: ${result.skip}`)
  }
  return result
}

/** One file of an inline report, built from its coverage.py JSON entry. */
function onlyFile(entry: unknown): ReportFile | undefined {
  return parsed(parseCoveragePy(JSON.stringify({ meta: { format: 3 }, files: { 'a.py': entry } }))).files[0]
}

/** A file's lines, branches and regions as plain objects, so a test reads as the report would. */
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

function tests(file: ReportFile | undefined) {
  return Object.fromEntries(
    [...(file?.lines ?? [])]
      .filter(([, data]) => data.tests !== undefined)
      .map(([line, data]) => [line, [...data.tests!].sort()])
  )
}

const CART = {
  path: 'shop/cart.py',
  // coverage.py says whether a line ran, not how often.
  lines: {
    4: null,
    5: null,
    6: null,
    8: null,
    9: null,
    10: 0,
    11: null,
    13: null,
    14: null,
    15: null,
    16: null,
    17: null,
    18: 0,
    19: null,
    22: null,
    23: null,
    24: null,
    25: 0,
    28: null,
    29: 0,
  },
  branches: {
    9: { taken: 1, total: 2 },
    15: { taken: 2, total: 2 },
    17: { taken: 1, total: 2 },
    23: { taken: 1, total: 2 },
  },
  // Each region starts on its `def` or `class` line, which ran on import. Line 30 is excluded
  // (`# pragma: no cover`): it extends never_called but is not counted.
  regions: [
    { kind: 'class', start: 4, end: 19, ran: 8, total: 10 },
    { kind: 'function', start: 5, end: 6, ran: 1, total: 1 },
    { kind: 'function', start: 8, end: 11, ran: 2, total: 3 },
    { kind: 'function', start: 13, end: 19, ran: 5, total: 6 },
    { kind: 'function', start: 22, end: 25, ran: 2, total: 3 },
    { kind: 'function', start: 28, end: 30, ran: 0, total: 1 },
  ],
}

describe('parseCoveragePy', () => {
  it('reads a pytest-cov report: lines, branch pairs per line, function and class regions', async () => {
    const report = await fixture('coverage.json')
    expect(report.tool).toBe('coverage.py')
    expect(report.sources).toEqual([])
    // shop/__init__.py has no executable line, so it is left out.
    expect(report.files.map(plain)).toEqual([CART])
    expect(tests(report.files[0])).toEqual({})
  })

  it('lists lines, branches and regions in line order, whatever order the report gives', () => {
    const file = onlyFile({
      executed_lines: [9, 2],
      missing_lines: [5, 1],
      executed_branches: [[9, 10]],
      missing_branches: [[2, 3]],
      functions: { g: { start_line: 8, executed_lines: [9] }, f: { start_line: 1, executed_lines: [2] } },
      classes: { C: { start_line: 4, missing_lines: [5] } },
    })
    expect([...file!.lines.keys()]).toEqual([1, 2, 5, 9])
    expect([...file!.branches.keys()]).toEqual([2, 9])
    expect(file!.regions.map(region => region.start)).toEqual([1, 4, 8])
  })

  it('reads only own fields of the report, even when Object.prototype has been polluted', () => {
    // oxlint-disable-next-line no-extend-native -- plants the pollution this test guards against
    Object.defineProperty(Object.prototype, 'start_line', { value: 1, configurable: true })
    try {
      const file = onlyFile({ executed_lines: [2], functions: { f: { executed_lines: [2] } } })
      expect(file?.regions).toEqual([])
    } finally {
      delete (Object.prototype as { start_line?: number }).start_line
    }
  })

  it('reads the tests that ran each line from a report with contexts', async () => {
    const report = await fixture('coverage-contexts.json')
    expect(report.files.map(plain)).toEqual([CART])
    const total = 'tests/test_cart.py::test_total'
    const half = 'tests/test_cart.py::test_half'
    const empty = 'tests/test_cart.py::test_describe_empty'
    // A fixture's setup counts as its test. Lines run only on import (4, 5, 8, …) name no test.
    expect(tests(report.files[0])).toEqual({
      6: [empty, half, total],
      9: [half, total],
      11: [half, total],
      14: [half, total],
      15: [half, total],
      16: [half],
      17: [total],
      19: [half, total],
      23: [empty],
      24: [empty],
    })
  })

  it('skips text that is not a coverage.py report', () => {
    expect(parseCoveragePy('{"meta": {"format": 3}, "files": ')).toEqual({ skip: 'malformed' })
    expect(parseCoveragePy('{"meta": {"format": 3}}')).toEqual({ skip: 'malformed' })
    expect(parseCoveragePy('{"meta": {"format": 3}, "files": []}')).toEqual({ skip: 'malformed' })
  })

  it('leaves out files that are not objects or have no executable line, and keeps own keys only', () => {
    const text = JSON.stringify({
      files: {
        '': { missing_lines: [1] },
        'b.py': [],
        'c.py': { excluded_lines: [1] },
        'd.py': { missing_lines: [2] },
      },
    }).replace('"d.py"', '"__proto__": {"executed_lines": [1]}, "d.py"')
    expect(parsed(parseCoveragePy(text)).files.map(plain)).toEqual([
      { path: '__proto__', lines: { 1: null }, branches: {}, regions: [] },
      { path: 'd.py', lines: { 2: 0 }, branches: {}, regions: [] },
    ])
    expect(Object.prototype).not.toHaveProperty('executed_lines')
  })

  it('skips line numbers and branch pairs that do not read', () => {
    const file = onlyFile({
      executed_lines: [0, -1, 1.5, '3', 4],
      missing_lines: 'none',
      executed_branches: [[4, 5], [4], [0, 5], [4, 'x'], 'x', [4, -2]],
      missing_branches: [[4, 6]],
    })
    expect(plain(file).lines).toEqual({ 4: null })
    expect(plain(file).branches).toEqual({ 4: { taken: 2, total: 3 } })
  })

  it('makes no region without a header line, for the code outside them, or without executable lines', () => {
    const file = onlyFile({
      executed_lines: [2, 3, 6],
      functions: {
        '': { start_line: 1, executed_lines: [2, 3, 6] },
        old: { executed_lines: [2, 3] },
        zero: { start_line: 0, executed_lines: [2] },
        empty: { start_line: 5, executed_lines: [], missing_lines: [], excluded_lines: [6] },
        f: { start_line: 1, executed_lines: [3, 2] },
      },
      classes: [],
    })
    expect(file?.regions).toEqual([{ kind: 'function', start: 1, end: 3, ran: 2, total: 2 }])
  })

  it('names each test once, cuts pytest-cov phases only at the end, and ignores bad contexts', () => {
    const file = onlyFile({
      executed_lines: [1, 2, 3, 4],
      contexts: {
        1: ['t::a|setup', 't::a|run', 't::a|teardown', 't::b', 't::c|run|x', 7, ''],
        2: 't::a',
        3: [''],
      },
    })
    expect(tests(file)).toEqual({ 1: ['t::a', 't::b', 't::c|run|x'] })
  })
})
