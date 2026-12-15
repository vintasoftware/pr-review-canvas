// @vitest-environment node
import {
  type CanvasCoverage,
  CanvasCoverageSchema,
  COVERAGE_MAX_BYTES,
  COVERAGE_MAX_TESTS_PER_SET,
  coverageJsonBytes,
  type MeasuredFileCoverage,
} from './coverage.js'

/** The example from the spec: one measured file with names, one file whose code changed. */
function example(): CanvasCoverage {
  return {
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
        partial: { '2': 'b1/2' },
        sets: [0, 0, 1, -1, 0],
      },
      'src/auth/session.ts': { source: 'report', status: 'stale' },
    },
  }
}

/** The example's measured file, typed as one. */
function measured(value: CanvasCoverage): MeasuredFileCoverage {
  const file = value.files['src/auth/login.ts']
  if (file?.status !== 'ok') {
    throw new Error('the example measures src/auth/login.ts')
  }
  return file
}

/** The issues of a failed parse, as `path: message` lines, so a test names where it broke. */
function issuesOf(value: unknown): string[] {
  const result = CanvasCoverageSchema.safeParse(value)
  return result.success ? [] : result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`)
}

/** A copy of the example with the measured file changed by `edit`. */
function withLogin(edit: (file: Record<string, unknown>) => void): unknown {
  const value = structuredClone(example()) as unknown as {
    files: Record<string, Record<string, unknown>>
  }
  edit(value.files['src/auth/login.ts']!)
  return value
}

describe('CanvasCoverageSchema', () => {
  it('accepts the spec example as it is', () => {
    expect(CanvasCoverageSchema.parse(example())).toEqual(example())
  })

  it('accepts a report without test names, and a canvas whose files are all carried', () => {
    const value = example()
    delete value.tests
    delete value.testSets
    delete measured(value).sets
    measured(value).source = 'carried'
    value.tools = []
    value.reports = []
    expect(issuesOf(value)).toEqual([])
  })

  it('keeps only the source and status of a stale file', () => {
    const value = structuredClone(example()) as unknown as { files: Record<string, unknown> }
    value.files['src/auth/session.ts'] = { source: 'report', status: 'stale', lines: [3], states: 'c' }
    expect(CanvasCoverageSchema.parse(value).files['src/auth/session.ts']).toEqual({
      source: 'report',
      status: 'stale',
    })
  })

  it('refuses another version, and a time the canvas schema would refuse', () => {
    expect(issuesOf({ ...example(), version: 2 })).not.toEqual([])
    expect(issuesOf({ ...example(), collectedAt: 'yesterday' })).not.toEqual([])
  })

  it('refuses per-line columns of different lengths', () => {
    expect(issuesOf(withLogin(f => (f['states'] = 'ccpu')))).toContain(
      'files.src/auth/login.ts.states: has 4 entries for 5 lines'
    )
    expect(issuesOf(withLogin(f => (f['hits'] = [4, 4, 2, 0])))).toContain(
      'files.src/auth/login.ts.hits: has 4 entries for 5 lines'
    )
    expect(issuesOf(withLogin(f => (f['sets'] = [0, 0])))).toContain(
      'files.src/auth/login.ts.sets: has 2 entries for 5 lines'
    )
  })

  it('refuses a file with no lines, a state other than c, p or u, and a line before line 1', () => {
    expect(
      issuesOf(withLogin(f => Object.assign(f, { lines: [], states: '', hits: [], sets: [] })))
    ).not.toEqual([])
    expect(issuesOf(withLogin(f => (f['states'] = 'ccpxc')))).not.toEqual([])
    expect(issuesOf(withLogin(f => (f['lines'] = [0, 1, 1, 3, 1])))).toContain(
      'files.src/auth/login.ts.lines.0: line numbers start at 1'
    )
  })

  it('refuses line steps that do not move forward', () => {
    expect(issuesOf(withLogin(f => (f['lines'] = [12, 1, 0, 3, 1])))).toContain(
      'files.src/auth/login.ts.lines.2: each step after the first is at least 1'
    )
  })

  it('refuses hit counts that contradict the state', () => {
    expect(issuesOf(withLogin(f => (f['hits'] = [4, 4, 2, 7, 9])))).toContain(
      'files.src/auth/login.ts.hits.3: a line that is not covered has 0 hits'
    )
    expect(issuesOf(withLogin(f => (f['hits'] = [0, 4, 2, 0, 9])))).toContain(
      'files.src/auth/login.ts.hits.0: a line that ran has hits above 0, or -1 when unknown'
    )
  })

  it('refuses a partial detail that is out of range, not on a partly covered line, or malformed', () => {
    expect(issuesOf(withLogin(f => (f['partial'] = { '9': 'b1/2' })))).toContain(
      'files.src/auth/login.ts.partial.9: names no line'
    )
    expect(issuesOf(withLogin(f => (f['partial'] = { '0': 'b1/2' })))).toContain(
      'files.src/auth/login.ts.partial.0: is on a line that is not partly covered'
    )
    for (const detail of ['b2/2', 'b3/2', 'x1/2', 'b1/0', 'b-1/2']) {
      expect(issuesOf(withLogin(f => (f['partial'] = { '2': detail })))).not.toEqual([])
    }
    expect(issuesOf(withLogin(f => (f['partial'] = { '2': 'f4/6' })))).toEqual([])
  })

  it('refuses test-set indexes that point nowhere', () => {
    expect(issuesOf(withLogin(f => (f['sets'] = [0, 0, 2, -1, 0])))).toContain(
      'files.src/auth/login.ts.sets.2: names no test set'
    )
    expect(issuesOf({ ...example(), testSets: [{ ids: [0, 5] }, { ids: [0] }] })).toContain(
      'testSets.0.ids.1: names no test'
    )
  })

  it('refuses names split from their sets', () => {
    const noSets = example()
    delete noSets.testSets
    expect(issuesOf(noSets)).toContain('testSets: tests and testSets come together')
    const noLookup = example()
    delete noLookup.tests
    delete noLookup.testSets
    expect(issuesOf(noLookup)).toContain('files.src/auth/login.ts.sets: names test sets the file has none of')
  })

  it(`keeps at most ${COVERAGE_MAX_TESTS_PER_SET} tests in a set, and counts the rest`, () => {
    const many = Array.from({ length: COVERAGE_MAX_TESTS_PER_SET + 1 }, (_, i) => `t${i}`)
    const tooMany = { ...example(), tests: many, testSets: [{ ids: many.map((_, i) => i) }, { ids: [0] }] }
    expect(issuesOf(tooMany)).not.toEqual([])
    expect(issuesOf({ ...example(), testSets: [{ ids: [0, 1], more: 0 }, { ids: [0] }] })).not.toEqual([])
  })

  it('refuses names in a copy trimmed for size', () => {
    expect(issuesOf({ ...example(), trimmed: 'tests' })).toContain(
      'trimmed: a copy without test names has none'
    )
    const trimmed = example()
    delete trimmed.tests
    delete trimmed.testSets
    delete measured(trimmed).sets
    expect(issuesOf({ ...trimmed, trimmed: 'tests' })).toEqual([])
  })

  /** The example with one file under `key`, built from JSON text as a zip entry is read. */
  function fromJsonWithKey(key: string): unknown {
    const file = JSON.stringify(example().files['src/auth/login.ts'])
    const text = JSON.stringify({ ...example(), files: {} })
    return JSON.parse(text.replace('"files":{}', `"files":{${JSON.stringify(key)}:${file}}`))
  }

  it('refuses file keys that are not repo-relative paths', () => {
    for (const key of [
      '/etc/passwd',
      '../outside.ts',
      'src/../../x.ts',
      'C:\\x.ts',
      'C:/x.ts',
      '',
      'a/constructor',
    ]) {
      expect(issuesOf(fromJsonWithKey(key)), key).not.toEqual([])
    }
  })

  it('drops a __proto__ file key without touching any prototype', () => {
    const parsed = CanvasCoverageSchema.parse(fromJsonWithKey('__proto__'))
    expect(Object.keys(parsed.files)).toEqual([])
    expect(Object.getPrototypeOf(parsed.files)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>)['status']).toBeUndefined()
  })
})

describe('coverageJsonBytes', () => {
  it('counts the UTF-8 bytes of the JSON the store writes', () => {
    const value = example()
    value.tests = ['tests/test_ü.py::test_ok', 'tests/b.py::t']
    expect(coverageJsonBytes(value)).toBe(new TextEncoder().encode(JSON.stringify(value)).length)
    expect(COVERAGE_MAX_BYTES).toBe(512 * 1024)
  })
})
