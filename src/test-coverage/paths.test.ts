// @vitest-environment node
import type { ParsedReport, ReportFile } from './model.js'
import { resolveReportPaths } from './paths.js'

const ROOTS = ['/home/dev/repo', '/private/home/dev/repo/']

function file(filePath: string): ReportFile {
  return { path: filePath, lines: new Map([[1, { hits: 1 }]]), branches: new Map(), regions: [] }
}

/** The repo-relative path each report path resolves to, or null when it is left out. */
function resolve(
  paths: string[],
  changed: string[],
  options: { report?: string; sources?: string[] } = {}
): Record<string, string | null> {
  const report: ParsedReport = { tool: 'lcov', sources: options.sources ?? [], files: paths.map(file) }
  const resolved = resolveReportPaths(report, options.report ?? 'lcov.info', ROOTS, new Set(changed))
  // Each file keeps its own lines map, which tells which report file a result came from.
  return Object.fromEntries(
    report.files.map(original => [
      original.path,
      resolved.find(r => r.lines === original.lines)?.path ?? null,
    ])
  )
}

describe('resolveReportPaths', () => {
  it('strips an absolute path under either root of the repository', () => {
    expect(
      resolve(
        ['/home/dev/repo/src/a.ts', '/private/home/dev/repo/src/b.ts', '/home/dev/repo/src/../src/c.ts'],
        ['src/a.ts', 'src/b.ts', 'src/c.ts']
      )
    ).toEqual({
      '/home/dev/repo/src/a.ts': 'src/a.ts',
      '/private/home/dev/repo/src/b.ts': 'src/b.ts',
      '/home/dev/repo/src/../src/c.ts': 'src/c.ts',
    })
  })

  it('leaves out an absolute path elsewhere, even when its tail names a changed file', () => {
    expect(
      resolve(
        [
          '/ci/build/src/a.ts',
          'C:\\ci\\src\\a.ts',
          '/home/dev/repository/src/a.ts',
          '/home/dev/repo/../other/a.ts',
        ],
        ['src/a.ts', 'other/a.ts']
      )
    ).toEqual({
      '/ci/build/src/a.ts': null,
      'C:\\ci\\src\\a.ts': null,
      '/home/dev/repository/src/a.ts': null,
      '/home/dev/repo/../other/a.ts': null,
    })
  })

  it('tries a relative path from the report folder up to the root, nearest first', () => {
    const changed = ['frontend/src/a.ts', 'src/a.ts', 'frontend/coverage/x.ts', 'src/b.ts']
    expect(
      resolve(['src/a.ts', 'x.ts', 'src/b.ts'], changed, { report: 'frontend/coverage/lcov.info' })
    ).toEqual({
      // Vitest in frontend/ writes paths relative to frontend/, beside its coverage/ folder.
      'src/a.ts': 'frontend/src/a.ts',
      'x.ts': 'frontend/coverage/x.ts',
      'src/b.ts': 'src/b.ts',
    })
  })

  it('tries each Cobertura source after the report folders and before the root', () => {
    const changed = ['backend/src/Cart.cs', 'Cart.cs', 'lib/Tax.cs', 'api/Order.cs', 'Order.cs']
    const sources = ['C:\\ci\\Shop\\', '/home/dev/repo/backend/src/', '..\\lib', '/home/dev/repo']
    expect(
      resolve(['Cart.cs', 'Tax.cs', 'Order.cs'], changed, { report: 'api/coverage.xml', sources })
    ).toEqual({
      'Cart.cs': 'backend/src/Cart.cs',
      // A relative source is relative to the report's folder.
      'Tax.cs': 'lib/Tax.cs',
      // The report's own folder comes first.
      'Order.cs': 'api/Order.cs',
    })
  })

  it('takes a source that is the repository root in its turn, before later sources', () => {
    const sources = ['/home/dev/repo', '/home/dev/repo/backend']
    expect(resolve(['Cart.cs'], ['Cart.cs', 'backend/Cart.cs'], { report: 'coverage.xml', sources })).toEqual(
      {
        'Cart.cs': 'Cart.cs',
      }
    )
    // A report at the root tries its sources before the root itself.
    const backend = ['/home/dev/repo/backend']
    expect(
      resolve(['Cart.cs'], ['Cart.cs', 'backend/Cart.cs'], { report: 'coverage.xml', sources: backend })
    ).toEqual({
      'Cart.cs': 'backend/Cart.cs',
    })
  })

  it('skips a source outside the repository rather than reading it as the root', () => {
    const sources = ['/ci/build', '/home/dev/repo/lib']
    expect(resolve(['Tax.cs'], ['Tax.cs', 'lib/Tax.cs'], { report: 'coverage.xml', sources })).toEqual({
      'Tax.cs': 'lib/Tax.cs',
    })
  })

  it('reads `\\` as a separator and ignores a source that leaves the repository', () => {
    expect(
      resolve(['src\\Shop\\Cart.cs', 'Tax.cs'], ['src/Shop/Cart.cs', 'Tax.cs'], {
        sources: ['../../outside', '/etc'],
      })
    ).toEqual({ 'src\\Shop\\Cart.cs': 'src/Shop/Cart.cs', 'Tax.cs': 'Tax.cs' })
  })

  it('normalizes `./`, and leaves out paths that leave the repository or name no changed file', () => {
    expect(
      resolve(['./src/a.ts', '../outside/a.ts', 'src/unchanged.ts', '.'], ['src/a.ts', 'outside/a.ts'])
    ).toEqual({
      './src/a.ts': 'src/a.ts',
      '../outside/a.ts': null,
      'src/unchanged.ts': null,
      '.': null,
    })
  })

  it('keeps the coverage data of each resolved file', () => {
    const report: ParsedReport = { tool: 'lcov', sources: [], files: [file('/home/dev/repo/a.ts')] }
    const [resolved] = resolveReportPaths(report, 'lcov.info', ROOTS, new Set(['a.ts']))
    expect(resolved).toEqual({ ...report.files[0], path: 'a.ts' })
    expect(resolved!.lines).toBe(report.files[0]!.lines)
  })
})
