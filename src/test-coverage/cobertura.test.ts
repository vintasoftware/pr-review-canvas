// @vitest-environment node
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PACKAGE_ROOT } from '../server/context.js'
import { parseCobertura } from './cobertura.js'
import type { ParsedReport, ParseResult, ReportFile } from './model.js'

const FIXTURES = path.join(PACKAGE_ROOT, '__fixtures__', 'test-coverage')

async function fixture(...name: string[]): Promise<ParseResult> {
  return parseCobertura(await readFile(path.join(FIXTURES, ...name), 'utf8'))
}

function parsed(result: ParseResult): ParsedReport {
  if ('skip' in result) {
    throw new Error(`the report was skipped: ${result.skip}`)
  }
  return result
}

/** A file's data as plain objects, so a test reads as the report would. */
function plain(file: ReportFile) {
  return {
    path: file.path,
    lines: Object.fromEntries([...file.lines].map(([line, data]) => [line, data.hits])),
    branches: Object.fromEntries(file.branches),
    regions: file.regions,
  }
}

/** A one-class report around the given `<line>` and `<method>` elements. */
function report(lines: string, methods = ''): string {
  return `<coverage><packages><package><classes><class filename="a.py"><methods>${methods}</methods><lines>${lines}</lines></class></classes></package></packages></coverage>`
}

describe('parseCobertura', () => {
  it('reads a pytest-cov report: lines, branches, its source folder, and no empty files', async () => {
    const result = parsed(await fixture('pytest', 'cobertura.xml'))
    expect(result.tool).toBe('cobertura')
    expect(result.sources).toEqual(['/home/dev/shop'])
    expect(result.files.map(plain)).toEqual([
      {
        path: 'shop/cart.py',
        lines: {
          4: 1,
          5: 1,
          6: 1,
          8: 1,
          9: 1,
          10: 0,
          11: 1,
          13: 1,
          14: 1,
          15: 1,
          16: 1,
          17: 1,
          18: 0,
          19: 1,
          22: 1,
          23: 1,
          24: 1,
          25: 0,
          28: 1,
          29: 0,
        },
        branches: {
          9: { taken: 1, total: 2 },
          15: { taken: 2, total: 2 },
          17: { taken: 1, total: 2 },
          23: { taken: 1, total: 2 },
        },
        // coverage.py writes `<methods/>` empty, so its Cobertura report has no function extents.
        regions: [],
      },
    ])
  })

  it('reads an Istanbul report behind its bare DOCTYPE; a declaration line alone makes no region', async () => {
    const result = parsed(await fixture('cobertura', 'vitest.xml'))
    expect(result.sources).toEqual(['/home/dev/web'])
    expect(result.files.map(plain)).toEqual([
      {
        path: 'src/auth.ts',
        // The same counts the LCOV report of the same run gives.
        lines: { 2: 2, 3: 1, 5: 1, 9: 0, 13: 1, 16: 1, 17: 1, 19: 0 },
        branches: { 2: { taken: 4, total: 4 }, 5: { taken: 1, total: 2 }, 16: { taken: 1, total: 2 } },
        // Istanbul's <method> holds only the declaration line. Lines 1, 8 and 15 are not executable
        // lines of the class, so they make no region; the one-line constructor on line 13 is.
        regions: [{ kind: 'function', start: 13, end: 13, ran: 1, total: 1 }],
      },
    ])
  })

  it('reads a coverlet report: classes of one file merged, `branch="True"`, and escaped names', async () => {
    const result = parsed(await fixture('cobertura', 'coverlet.xml'))
    expect(result.sources).toEqual(['C:\\src\\Shop\\'])
    expect(result.files.map(plain)).toEqual([
      {
        path: 'Cart.cs',
        // Line 27 is listed by the async state machine (1 hit) and by a lambda (4 hits).
        lines: { 10: 3, 11: 3, 12: 0, 14: 3, 18: 2, 19: 2, 20: 2, 24: 1, 25: 1, 26: 0, 27: 4 },
        branches: { 11: { taken: 1, total: 2 }, 19: { taken: 2, total: 2 }, 25: { taken: 1, total: 4 } },
        regions: [
          { kind: 'function', start: 10, end: 14, ran: 3, total: 4 },
          { kind: 'function', start: 18, end: 20, ran: 3, total: 3 },
          { kind: 'function', start: 24, end: 27, ran: 3, total: 4 },
          { kind: 'function', start: 27, end: 27, ran: 1, total: 1 },
        ],
      },
      {
        path: 'Tax&Fees.cs',
        lines: { 5: 1, 6: 0 },
        branches: {},
        regions: [{ kind: 'function', start: 5, end: 6, ran: 1, total: 2 }],
      },
    ])
  })

  it('reads a PHPUnit report: method lines give each function its extent', async () => {
    const result = parsed(await fixture('cobertura', 'phpunit.xml'))
    expect(result.sources).toEqual(['/home/dev/shop/src'])
    expect(result.files.map(plain)).toEqual([
      {
        path: 'Cart.php',
        lines: { 12: 3, 13: 0, 15: 3, 20: 2, 21: 2, 26: 0, 27: 1 },
        branches: {},
        regions: [
          { kind: 'function', start: 12, end: 15, ran: 2, total: 3 },
          { kind: 'function', start: 20, end: 21, ran: 2, total: 2 },
          { kind: 'function', start: 26, end: 27, ran: 1, total: 2 },
        ],
      },
    ])
  })

  it.each([
    ['billion-laughs.xml', 'unsafe-xml'],
    ['xxe.xml', 'unsafe-xml'],
    ['parameter-entity.xml', 'unsafe-xml'],
    // The parser refuses elements named `__proto__`, `constructor` or `prototype` outright; the
    // report is skipped, never thrown.
    ['proto-names.xml', 'malformed'],
    ['constructor-element.xml', 'malformed'],
  ])('skips the hostile report %s as %s', async (name, reason) => {
    expect(await fixture('cobertura', 'hostile', name)).toEqual({ skip: reason })
    expect(Object.prototype).not.toHaveProperty('polluted')
  })

  it('reads only own data when elements and attributes are named after Object members', async () => {
    const result = parsed(await fixture('cobertura', 'hostile', 'object-member-names.xml'))
    expect(result.files.map(plain)).toEqual([{ path: 'a.py', lines: { 1: 1 }, branches: {}, regions: [] }])
    expect(Object.prototype).not.toHaveProperty('polluted')
  })

  it.each([
    ['another root', '<!DOCTYPE html>'],
    ['two document types', '<!DOCTYPE coverage><!DOCTYPE coverage>'],
    ['an entity with no document type', '<!ENTITY x "y">'],
  ])('skips a report with %s', (_, prolog) => {
    expect(parseCobertura(`${prolog}${report('<line number="1" hits="1"/>')}`)).toEqual({
      skip: 'unsafe-xml',
    })
  })

  it('accepts a bare PUBLIC document type, in any case', () => {
    const prolog = `<!doctype coverage PUBLIC '-//Cobertura//DTD' "coverage-04.dtd">`
    const result = parsed(parseCobertura(`${prolog}${report('<line number="1" hits="1"/>')}`))
    expect(result.files.map(plain)).toEqual([{ path: 'a.py', lines: { 1: 1 }, branches: {}, regions: [] }])
  })

  it('skips text that is not a Cobertura document, and reads an empty one as no files', () => {
    expect(parseCobertura('not xml at all')).toEqual({ skip: 'malformed' })
    expect(parseCobertura('<report><line number="1" hits="1"/></report>')).toEqual({ skip: 'malformed' })
    expect(parsed(parseCobertura('<coverage/>'))).toEqual({ tool: 'cobertura', sources: [], files: [] })
  })

  it('decodes the predefined escapes in paths once, and leaves other references as written', () => {
    const xml =
      '<coverage><sources><source>/r&amp;d/&lt;x&gt;</source><source></source></sources><packages><package><classes>' +
      '<class filename="&quot;q&quot;/&apos;a&apos;&#38;&amp;lt;.py"><lines><line number="1" hits="1"/></lines></class>' +
      '</classes></package></packages></coverage>'
    const result = parsed(parseCobertura(xml))
    expect(result.sources).toEqual(['/r&d/<x>'])
    // Decoded once: `&amp;lt;` is the text `&lt;`, not `<`.
    expect(result.files.map(file => file.path)).toEqual([`"q"/'a'&#38;&lt;.py`])
  })

  it('skips line records that do not read, and classes without a file name', () => {
    const lines = [
      '<line number="0" hits="1"/>',
      '<line number="x" hits="1"/>',
      '<line hits="1"/>',
      '<line number="2" hits="-1"/>',
      '<line number="3"/>',
      '<line number="4" hits="2" branch="true" condition-coverage="garbled"/>',
      '<line number="5" hits="2" branch="true" condition-coverage="300% (3/1)"/>',
      '<line number="6" hits="2" branch="true" condition-coverage="0% (0/0)"/>',
      '<line number="7" hits="2" branch="false" condition-coverage="50% (1/2)"/>',
      '<line number="8" hits="2" branch="true" condition-coverage="50% (1/2)"/>',
    ].join('')
    const line = '<lines><line number="1" hits="1"/></lines>'
    const noName = `<class>${line}</class><class filename="">${line}</class>`
    const xml = report(lines).replace('<classes>', `<classes>${noName}`)
    expect(parsed(parseCobertura(xml)).files.map(plain)).toEqual([
      {
        path: 'a.py',
        lines: { 4: 2, 5: 2, 6: 2, 7: 2, 8: 2 },
        branches: { 8: { taken: 1, total: 2 } },
        regions: [],
      },
    ])
  })

  it('keeps the busiest listing of a line listed twice, and one region per extent', () => {
    const lines = [
      '<line number="1" hits="5"/>',
      '<line number="1" hits="2"/>',
      '<line number="2" hits="1" branch="true" condition-coverage="50% (1/2)"/>',
      '<line number="2" hits="1" branch="true" condition-coverage="25% (1/4)"/>',
      '<line number="2" hits="1" branch="true" condition-coverage="50% (2/4)"/>',
      '<line number="2" hits="1" branch="true" condition-coverage="25% (1/4)"/>',
      '<line number="3" hits="0"/>',
    ].join('')
    const method = '<method><lines><line number="1" hits="1"/><line number="3" hits="0"/></lines></method>'
    const noLines = '<method><lines/></method>'
    const file = parsed(parseCobertura(report(lines, method + method + noLines))).files[0]!
    expect(plain(file)).toMatchObject({
      lines: { 1: 5, 2: 1, 3: 0 },
      branches: { 2: { taken: 2, total: 4 } },
    })
    expect(file.regions).toEqual([{ kind: 'function', start: 1, end: 3, ran: 2, total: 3 }])
  })
})
