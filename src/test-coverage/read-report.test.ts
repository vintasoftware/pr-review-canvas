// @vitest-environment node
import { mkdir, rm, truncate, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { makeTempDir } from '../testing/fakes.js'
import { detectFormat, readReport, REPORT_MAX_BYTES } from './read-report.js'

const LCOV = 'TN:\nSF:src/a.ts\nDA:1,1\nend_of_record\n'
const COBERTURA =
  '<?xml version="1.0" ?>\n<coverage version="7.6.1" line-rate="1"><sources><source>/repo</source></sources></coverage>\n'
const COVERAGE_PY = '{"meta": {"format": 3, "version": "7.6.1"}, "files": {}, "totals": {}}'

describe('detectFormat', () => {
  it('tells the three formats apart by their content', () => {
    expect(detectFormat(LCOV)).toBe('lcov')
    expect(detectFormat('SF:src/a.ts\nDA:1,0\nend_of_record\n')).toBe('lcov')
    expect(detectFormat(COBERTURA)).toBe('cobertura')
    expect(detectFormat('<coverage line-rate="0.5"></coverage>')).toBe('cobertura')
    expect(detectFormat(COVERAGE_PY)).toBe('coverage.py')
  })

  it('skips a byte order mark and leading blank lines', () => {
    expect(detectFormat(`﻿\n\n${LCOV}`)).toBe('lcov')
    expect(detectFormat(`﻿  ${COBERTURA}`)).toBe('cobertura')
  })

  it('names no format for anything else', () => {
    for (const text of [
      '',
      'hello',
      '{"files": {}}',
      '{"meta": {}}',
      '[1, 2]',
      '<html><body>coverage</body></html>',
      '<report name="jacoco"></report>',
      'mode: set\ngithub.com/x/y.go:1.1,2.2 1 1\n',
    ]) {
      expect(detectFormat(text), text).toBeNull()
    }
  })
})

describe('readReport', () => {
  let dir: string
  beforeEach(async () => {
    dir = await makeTempDir()
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function file(name: string, text: string): Promise<string> {
    const full = path.join(dir, name)
    await writeFile(full, text)
    return full
  }

  it('reads a report and names its format', async () => {
    expect(await readReport(await file('lcov.info', LCOV))).toEqual({ format: 'lcov', text: LCOV })
    expect(await readReport(await file('coverage.json', COVERAGE_PY))).toEqual({
      format: 'coverage.py',
      text: COVERAGE_PY,
    })
  })

  it('names the format from the content, whatever the file is called', async () => {
    expect(await readReport(await file('coverage.json', LCOV))).toEqual({ format: 'lcov', text: LCOV })
  })

  it('skips a missing file, a folder, an empty file, and an unknown format', async () => {
    expect(await readReport(path.join(dir, 'absent.info'))).toEqual({ skip: 'unreadable' })
    await mkdir(path.join(dir, 'coverage.xml'))
    expect(await readReport(path.join(dir, 'coverage.xml'))).toEqual({ skip: 'unreadable' })
    expect(await readReport(await file('empty.info', '  \n'))).toEqual({ skip: 'empty' })
    expect(await readReport(await file('notes.txt', 'nothing here'))).toEqual({ skip: 'unknown-format' })
  })

  it(`skips a report over ${REPORT_MAX_BYTES / 1024 / 1024} MB before reading it`, async () => {
    const big = await file('lcov.info', LCOV)
    await truncate(big, REPORT_MAX_BYTES + 1)
    expect(await readReport(big)).toEqual({ skip: 'too-large' })
    await truncate(big, REPORT_MAX_BYTES)
    expect(await readReport(big)).toMatchObject({ format: 'lcov' })
  })
})
