// @ts-check
// @vitest-environment node
import { coverageTotals, decodeCoverage } from './coverage.js'

/** @typedef {import('./contract-types.js').CanvasCoverage} CanvasCoverage */

/** @type {CanvasCoverage} */
const SPEC_EXAMPLE = {
  version: 1,
  collectedAt: '2026-12-08T14:02:11.000Z',
  tools: ['lcov'],
  reports: ['frontend/coverage/lcov.info'],
  tests: ['tests/test_auth.py::test_login', 'tests/test_auth.py::test_logout'],
  testSets: [{ ids: [0, 1] }, { ids: [0], more: 3 }],
  files: {
    'src/auth/login.ts': {
      source: 'report',
      status: 'ok',
      lines: [12, 1, 1, 3, 1],
      states: 'ccpuc',
      hits: [4, 4, 2, 0, 9],
      partial: { 2: 'b1/2' },
      sets: [0, 0, 1, -1, 0],
    },
    'src/auth/session.ts': { source: 'report', status: 'stale' },
    'src/auth/token.py': { source: 'carried', status: 'ok', lines: [5], states: 'c', hits: [-1] },
  },
}

describe('decodeCoverage', () => {
  it('reads each line back by path and new-side line number', () => {
    const both = ['tests/test_auth.py::test_login', 'tests/test_auth.py::test_logout']
    const decoded = decodeCoverage(SPEC_EXAMPLE)
    expect([...decoded.keys()]).toStrictEqual(['src/auth/login.ts', 'src/auth/token.py'])
    expect(decoded.get('src/auth/login.ts')).toStrictEqual(
      new Map([
        [12, { state: 'c', hits: 4, tests: both, more: 0, carried: false }],
        [13, { state: 'c', hits: 4, tests: both, more: 0, carried: false }],
        [14, { state: 'p', hits: 2, partial: 'b1/2', tests: [both[0]], more: 3, carried: false }],
        [17, { state: 'u', hits: 0, more: 0, carried: false }],
        [18, { state: 'c', hits: 9, tests: both, more: 0, carried: false }],
      ])
    )
    expect(decoded.get('src/auth/token.py')).toStrictEqual(
      new Map([[5, { state: 'c', hits: null, more: 0, carried: true }]])
    )
  })

  it('gives no tests to the lines of a copy trimmed of its names', () => {
    const { tests: _tests, testSets: _sets, ...rest } = SPEC_EXAMPLE
    const login = SPEC_EXAMPLE.files['src/auth/login.ts']
    if (login?.status !== 'ok') {
      throw new Error('fixture')
    }
    const { sets: _lineSets, ...withoutSets } = login
    const decoded = decodeCoverage({ ...rest, trimmed: 'tests', files: { 'src/auth/login.ts': withoutSets } })
    expect([...(decoded.get('src/auth/login.ts')?.values() ?? [])].some(line => 'tests' in line)).toBe(false)
  })
})

describe('coverageTotals', () => {
  it('counts the lines covered or partly covered of the lines with a square, and lists stale and carried files', () => {
    expect(coverageTotals(SPEC_EXAMPLE)).toStrictEqual({
      covered: 5,
      total: 6,
      stale: ['src/auth/session.ts'],
      carried: ['src/auth/token.py'],
    })
  })
})
