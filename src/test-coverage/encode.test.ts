import { decodeCoverage } from '../../static/js/coverage.js'
import {
  CanvasCoverageSchema,
  COVERAGE_MAX_BYTES,
  coverageJsonBytes,
  type CanvasCoverage,
} from '../contract/coverage.js'
import type { ClassifiedLine } from './classify.js'
import { encodeCoverage, trimTests, type CoverageInput, type FileInput } from './encode.js'

const BASE = {
  collectedAt: '2026-12-08T14:02:11.000Z',
  tools: ['lcov' as const],
  reports: ['coverage/lcov.info'],
}

function input(files: Record<string, FileInput>): CoverageInput {
  return { ...BASE, files: new Map(Object.entries(files)) }
}

function ok(lines: ClassifiedLine[], source: 'report' | 'carried' = 'report'): FileInput {
  return { source, status: 'ok', lines }
}

function names(count: number, prefix = 't'): Set<string> {
  return new Set(Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(3, '0')}`))
}

function encoded(value: CoverageInput): CanvasCoverage {
  const coverage = encodeCoverage(value)
  expect(coverage).not.toBeNull()
  return CanvasCoverageSchema.parse(coverage)
}

describe('encodeCoverage', () => {
  it('writes the spec example column by column', () => {
    const auth = ['tests/test_auth.py::test_login', 'tests/test_auth.py::test_logout']
    expect(
      encoded(
        input({
          'src/auth/session.ts': { source: 'report', status: 'stale' },
          'src/auth/login.ts': ok([
            { line: 12, state: 'c', hits: 4, tests: new Set(auth) },
            { line: 13, state: 'c', hits: 4, tests: new Set([auth[1]!, auth[0]!]) },
            { line: 14, state: 'p', hits: 2, partial: 'b1/2', tests: new Set([auth[0]!]) },
            { line: 17, state: 'u', hits: 0 },
            { line: 18, state: 'c', hits: 9, tests: new Set(auth) },
          ]),
        })
      )
    ).toStrictEqual({
      ...BASE,
      version: 1,
      tests: auth,
      testSets: [{ ids: [0, 1] }, { ids: [0] }],
      files: {
        'src/auth/login.ts': {
          source: 'report',
          status: 'ok',
          lines: [12, 1, 1, 3, 1],
          states: 'ccpuc',
          hits: [4, 4, 2, 0, 9],
          partial: { '2': 'b1/2' },
          sets: [0, 0, 1, -1, 0],
        },
        'src/auth/session.ts': { source: 'report', status: 'stale' },
      },
    })
  })

  it('sorts files and lines, stores unknown hits as -1, and leaves out what no line has', () => {
    const coverage = encoded(
      input({
        'b.py': ok([
          { line: 9, state: 'c', hits: null },
          { line: 3, state: 'u', hits: 0 },
        ]),
        'a.py': ok([{ line: 1, state: 'c', hits: null }], 'carried'),
        'empty.py': ok([]),
      })
    )
    expect(Object.keys(coverage.files)).toStrictEqual(['a.py', 'b.py'])
    expect(coverage.files['a.py']).toStrictEqual({
      source: 'carried',
      status: 'ok',
      lines: [1],
      states: 'c',
      hits: [-1],
    })
    expect(coverage.files['b.py']).toMatchObject({ lines: [3, 6], states: 'uc', hits: [0, -1] })
    expect(coverage).not.toHaveProperty('tests')
    expect(coverage).not.toHaveProperty('testSets')
  })

  it('shares one set between files, and gives sets only to files with names', () => {
    const shared = new Set(['test_a', 'test_b'])
    const coverage = encoded(
      input({
        'x.py': ok([{ line: 1, state: 'c', hits: 1, tests: shared }]),
        'y.py': ok([{ line: 5, state: 'c', hits: 1, tests: new Set(['test_b', 'test_a']) }]),
        'z.py': ok([{ line: 2, state: 'c', hits: 1, tests: new Set() }]),
      })
    )
    expect(coverage.testSets).toStrictEqual([{ ids: [0, 1] }])
    expect(coverage.files['x.py']).toMatchObject({ sets: [0] })
    expect(coverage.files['y.py']).toMatchObject({ sets: [0] })
    expect(coverage.files['z.py']).not.toHaveProperty('sets')
  })

  it('lists at most 20 tests a line and counts the rest, too-long names included', () => {
    const tests = names(23)
    tests.add('x'.repeat(1001))
    tests.add('')
    tests.add('y'.repeat(1000))
    const coverage = encoded(input({ 'a.py': ok([{ line: 1, state: 'c', hits: 1, tests }]) }))
    expect(coverage.tests).toStrictEqual([...names(20)])
    // 26 names: 20 listed, 3 cut by the cap and 'y'×1000 sorted after them, '' and 'x'×1001 unstored.
    expect(coverage.testSets).toStrictEqual([{ ids: [...Array(20).keys()], more: 6 }])
  })

  it('stores a name of 1000 characters, and tells lines apart by how many they leave out', () => {
    const longest = 'y'.repeat(1000)
    const coverage = encoded(
      input({
        'a.py': ok([
          { line: 1, state: 'c', hits: 1, tests: new Set([longest]) },
          { line: 2, state: 'c', hits: 1, tests: names(21) },
          { line: 3, state: 'c', hits: 1, tests: names(22) },
        ]),
      })
    )
    expect(coverage.tests).toStrictEqual([longest, ...names(20)])
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1)
    expect(coverage.testSets).toStrictEqual([
      { ids: [0] },
      { ids: twenty, more: 1 },
      { ids: twenty, more: 2 },
    ])
  })

  it('adds the tests a line knows only by count to its set', () => {
    const coverage = encoded(
      input({
        'a.py': ok([
          { line: 1, state: 'c', hits: 1, tests: new Set(['t']), more: 3 },
          { line: 2, state: 'c', hits: 1, more: 2 },
        ]),
      })
    )
    expect(coverage.testSets).toStrictEqual([{ ids: [0], more: 3 }])
    expect(coverage.files['a.py']).toMatchObject({ sets: [0, -1] })
  })

  it('names no set for a line whose every name is too long to store', () => {
    const coverage = encoded(
      input({ 'a.py': ok([{ line: 1, state: 'c', hits: 1, tests: new Set(['x'.repeat(1001)]) }]) })
    )
    expect(coverage).not.toHaveProperty('tests')
    expect(coverage.files['a.py']).not.toHaveProperty('sets')
  })

  it('drops test names to fit 512 KB, and gives up when the lines alone do not fit', () => {
    const many = (count: number, withNames: boolean): ClassifiedLine[] =>
      Array.from({ length: count }, (_, i) => ({
        line: i + 1,
        state: 'c',
        hits: 100_000 + i,
        ...(withNames ? { tests: names(20, `tests/test_${i}_`) } : {}),
      }))
    const fits = encoded(input({ 'a.py': ok(many(200, true)) }))
    expect(fits.tests).toHaveLength(4000)

    const trimmed = encoded(input({ 'a.py': ok(many(2000, true)) }))
    expect(trimmed.trimmed).toBe('tests')
    expect(trimmed).not.toHaveProperty('tests')
    expect(trimmed.files['a.py']).not.toHaveProperty('sets')
    expect(coverageJsonBytes(trimmed)).toBeLessThanOrEqual(COVERAGE_MAX_BYTES)

    expect(encodeCoverage(input({ 'a.py': ok(many(60_000, false)) }))).toBeNull()
  })

  it('keeps an index of exactly 512 KB', () => {
    const value = { ...input({ 'a.py': ok([{ line: 1, state: 'c', hits: 1 }]) }), reports: ['r'] }
    const fill = 1 + COVERAGE_MAX_BYTES - coverageJsonBytes(encodeCoverage(value)!)
    expect(coverageJsonBytes(encodeCoverage({ ...value, reports: ['r'.repeat(fill)] })!)).toBe(
      COVERAGE_MAX_BYTES
    )
    expect(encodeCoverage({ ...value, reports: ['r'.repeat(fill + 1)] })).toBeNull()
  })
})

describe('trimTests', () => {
  it('drops names and sets, and leaves everything else as it was', () => {
    const coverage = encoded(
      input({
        'a.py': ok([{ line: 4, state: 'p', hits: 1, partial: 'f1/3', tests: new Set(['t']) }]),
        'b.py': { source: 'carried', status: 'stale' },
      })
    )
    expect(CanvasCoverageSchema.parse(trimTests(coverage))).toStrictEqual({
      ...BASE,
      version: 1,
      trimmed: 'tests',
      files: {
        'a.py': {
          source: 'report',
          status: 'ok',
          lines: [4],
          states: 'p',
          hits: [1],
          partial: { '0': 'f1/3' },
        },
        'b.py': { source: 'carried', status: 'stale' },
      },
    })
    expect(coverage.tests).toStrictEqual(['t'])
  })
})

describe('encode, schema and decode', () => {
  it('give back the lines that went in', () => {
    const tests = names(25)
    const files: Record<string, ClassifiedLine[]> = {
      'src/a.ts': [
        { line: 2, state: 'c', hits: 3, tests: new Set(['t000', 't001']) },
        { line: 3, state: 'p', hits: 1, partial: 'b1/2', tests },
        { line: 40, state: 'u', hits: 0 },
      ],
      'src/b.py': [{ line: 7, state: 'p', hits: null, partial: 'f0/4' }],
    }
    const coverage = encoded(
      input({
        'src/a.ts': ok(files['src/a.ts']!),
        'src/b.py': ok(files['src/b.py']!, 'carried'),
        'src/c.py': { source: 'report', status: 'stale' },
      })
    )
    const decoded = decodeCoverage(coverage)
    expect([...decoded.keys()]).toStrictEqual(['src/a.ts', 'src/b.py'])
    expect(decoded.get('src/a.ts')).toStrictEqual(
      new Map([
        [2, { state: 'c', hits: 3, tests: ['t000', 't001'], more: 0, carried: false }],
        [3, { state: 'p', hits: 1, partial: 'b1/2', tests: [...names(20)], more: 5, carried: false }],
        [40, { state: 'u', hits: 0, more: 0, carried: false }],
      ])
    )
    expect(decoded.get('src/b.py')).toStrictEqual(
      new Map([[7, { state: 'p', hits: null, partial: 'f0/4', more: 0, carried: true }]])
    )
  })
})
