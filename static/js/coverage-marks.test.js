// @ts-check
// @vitest-environment happy-dom
import { toPatchMap } from '../../src/git/diff-collector.js'
import { SYNTHETIC_FILES } from '../../src/testing/synthetic.js'
import {
  applyCoverageMarks,
  applyShowCoverage,
  applyShowCoveredLines,
  coveragePillHtml,
  coverageSpoken,
  coverageTitle,
  isShowingCoverage,
} from './coverage-marks.js'
import { setDrawnDiffLayout } from './diff-layouts.js'
import { renderDiff } from './diff-renderer.js'
import { lineRefFromEvent } from './selection.js'

/** @typedef {import('./coverage.js').CoverageLine} CoverageLine */

const KEY = 'src_app_ts'
const PATH = 'src/app.ts'

/**
 * @param {Partial<CoverageLine>} over
 * @returns {CoverageLine}
 */
function line(over = {}) {
  return { state: 'c', hits: null, more: 0, carried: false, ...over }
}

function draw() {
  const entry = SYNTHETIC_FILES.find(f => f.path === PATH)
  const patch = toPatchMap(SYNTHETIC_FILES)[KEY] ?? ''
  document.body.innerHTML = `<div id="card">${renderDiff({ key: KEY, path: PATH, lang: entry?.lang }, patch)}</div>`
  return /** @type {HTMLElement} */ (document.getElementById('card'))
}

/** The new-side number cell of line `n`, in either layout. */
function numberCell(/** @type {number} */ n) {
  const row = document.getElementById(`L-${KEY}-new-${n}`)
  return row?.querySelector('td.ln[data-side="new"]') ?? row?.querySelectorAll('td.ln')[1] ?? null
}

/** The new-side code cell of line `n`, in either layout. */
function codeCell(/** @type {number} */ n) {
  const row = document.getElementById(`L-${KEY}-new-${n}`)
  return row?.querySelector('td.code[data-side="new"]') ?? row?.querySelector('td.code') ?? null
}

describe('coverageTitle', () => {
  it.each([
    [line({ hits: 4 }), 'Covered by tests: ran 4 times'],
    [line({ hits: 1 }), 'Covered by tests: ran 1 time'],
    [line(), 'Covered by tests'],
    [line({ state: 'p', partial: 'b1/2' }), 'Partly covered: 1 of 2 branches ran'],
    [line({ state: 'p', partial: 'f4/6' }), 'Partly covered: 4 of 6 lines in this function ran'],
    [line({ state: 'p', partial: 'f0/1' }), 'Partly covered: 0 of 1 line in this function ran'],
    [line({ state: 'p' }), 'Partly covered'],
    [line({ state: 'u', hits: 0 }), 'Not covered by any test'],
    [line({ hits: 2, carried: true }), "Covered by tests: ran 2 times (from an earlier commit's test run)"],
    [line({ hits: 5, tests: ['a', 'b'], more: 1 }), 'Covered by 3 tests: ran 5 times'],
    [line({ tests: ['a'] }), 'Covered by 1 test'],
    [
      line({ state: 'p', partial: 'b1/2', tests: ['a', 'b'] }),
      'Partly covered by 2 tests: 1 of 2 branches ran',
    ],
    [line({ state: 'p', tests: ['a'] }), 'Partly covered by 1 test'],
  ])('says %o as %s', (value, title) => {
    expect(coverageTitle(value)).toBe(title)
  })
})

describe('coverageSpoken', () => {
  it('reads the title after the line number, with up to three test names', () => {
    expect(coverageSpoken(line({ hits: 4 }))).toBe(', covered by tests, ran 4 times')
    expect(coverageSpoken(line({ state: 'u' }))).toBe(', not covered by any test')
    expect(coverageSpoken(line({ tests: ['test_login'] }))).toBe(', covered by 1 test; test_login')
    expect(coverageSpoken(line({ tests: ['a', 'b'] }))).toBe(', covered by 2 tests; a and b')
    expect(coverageSpoken(line({ tests: ['a', 'b', 'c'] }))).toBe(', covered by 3 tests; a, b, and c')
    expect(coverageSpoken(line({ tests: ['a', 'b', 'c', 'd', 'e'] }))).toBe(
      ', covered by 5 tests; a, b, c, and 2 more'
    )
    expect(coverageSpoken(line({ tests: ['a'], more: 30 }))).toBe(', covered by 31 tests; a and 30 more')
  })
})

describe.each(['unified', 'split'])('applyCoverageMarks in the %s layout', layout => {
  beforeEach(() => setDrawnDiffLayout(/** @type {'unified' | 'split'} */ (layout)))
  afterEach(() => setDrawnDiffLayout('unified'))

  it('draws a dot with its title in the new code, and a spoken phrase in the new line number', () => {
    const card = draw()
    const lines = new Map([
      [2, line({ hits: 3, tests: ['test_a'] })],
      [4, line({ state: 'p', partial: 'b1/2' })],
      [12, line({ state: 'u' })],
    ])
    expect(applyCoverageMarks(card, KEY, PATH, lines)).toBe(3)
    const dot = codeCell(2)?.firstElementChild
    expect(dot?.className).toBe('cov cov-c')
    expect(dot?.getAttribute('aria-hidden')).toBe('true')
    expect(dot?.getAttribute('title')).toBe('Covered by 1 test: ran 3 times')
    expect(dot?.getAttribute('data-act')).toBe('coverage-tests')
    expect(dot?.getAttribute('data-path')).toBe(PATH)
    expect(dot?.getAttribute('data-line')).toBe('2')
    expect(numberCell(2)?.querySelector('.cov-sr')?.textContent).toBe(
      ', covered by 1 test, ran 3 times; test_a'
    )
    expect(numberCell(2)?.querySelector('.cov-sr')?.classList.contains('sr')).toBe(true)
    expect(numberCell(2)?.querySelector('.cov-sr')?.getAttribute('data-state')).toBe('c')
    expect(numberCell(2)?.querySelector('.cov')).toBeNull()
    // A dot with no test names opens its popover too.
    expect(codeCell(4)?.querySelector('.cov')?.className).toBe('cov cov-p')
    expect(codeCell(4)?.querySelector('.cov')?.getAttribute('data-act')).toBe('coverage-tests')
    expect(codeCell(12)?.querySelector('.cov')?.className).toBe('cov cov-u')
    // Only the new side carries dots.
    expect(document.querySelectorAll('.cov')).toHaveLength(3)
  })

  it('draws the same dots again on a second pass, and none for lines the diff does not show', () => {
    const card = draw()
    const lines = new Map([
      [2, line()],
      [99, line()],
    ])
    expect(applyCoverageMarks(card, KEY, PATH, lines)).toBe(1)
    expect(applyCoverageMarks(card, KEY, PATH, lines)).toBe(1)
    expect(card.querySelectorAll('.cov')).toHaveLength(1)
    expect(card.querySelectorAll('.cov-sr')).toHaveLength(1)
    expect(applyCoverageMarks(card, KEY, PATH, undefined)).toBe(0)
    expect(card.querySelectorAll('.cov, .cov-sr')).toHaveLength(0)
  })

  it('keeps the line number readable to a click', () => {
    const card = draw()
    applyCoverageMarks(card, KEY, PATH, new Map([[2, line({ tests: ['test_a'] })]]))
    const onCell = /** @type {Event} */ (/** @type {unknown} */ ({ target: numberCell(2) }))
    expect(lineRefFromEvent(onCell, () => PATH)).toEqual({ key: KEY, path: PATH, side: 'new', line: 2 })
  })

  it('escapes the path it writes into the dot', () => {
    const card = draw()
    applyCoverageMarks(card, KEY, 'a"<b>.ts', new Map([[2, line({ tests: ['<script>x</script>'] })]]))
    expect(codeCell(2)?.querySelector('.cov')?.getAttribute('data-path')).toBe('a"<b>.ts')
    expect(card.querySelector('script')).toBeNull()
    expect(numberCell(2)?.querySelector('.cov-sr')?.textContent).toContain('<script>x</script>')
  })
})

describe('coveragePillHtml', () => {
  /** @type {import('./contract-types.js').CanvasCoverage} */
  const coverage = {
    version: 1,
    collectedAt: '2026-12-08T14:02:11.000Z',
    tools: ['lcov', 'cobertura'],
    reports: ['lcov.info'],
    files: {
      'a.ts': { source: 'report', status: 'ok', lines: [1, 1, 1], states: 'cpu', hits: [1, 1, 0] },
      'b.ts': { source: 'carried', status: 'ok', lines: [4], states: 'c', hits: [-1] },
      'c.ts': { source: 'report', status: 'stale' },
    },
  }

  /** @param {import('./contract-types.js').CanvasCoverage} value */
  function pill(value) {
    document.body.innerHTML = coveragePillHtml(value)
    return /** @type {HTMLElement} */ (document.querySelector('.pill.cov-pill'))
  }

  it('counts covered and partly covered lines of all lines with a dot, and says where they came from', () => {
    const el = pill(coverage)
    expect(el.textContent).toBe('coverage 3/4')
    const title = el.getAttribute('title')?.split('\n') ?? []
    expect(title[0]).toBe('Test coverage of the added lines: 3 of 4 covered or partly covered.')
    expect(title[1]).toBe('From lcov, cobertura.')
    expect(title[2]).toMatch(/^Collected .*2026/)
    expect(title.slice(3)).toEqual([
      'No dots in c.ts: the code changed after the tests ran.',
      "From an earlier commit's test run: b.ts.",
      'Click to hide the dots.',
    ])
    expect(el.tagName).toBe('BUTTON')
    expect(el.getAttribute('type')).toBe('button')
    expect(el.dataset['act']).toBe('toggle-coverage')
    expect(el.getAttribute('aria-pressed')).toBe('true')
    expect(el.classList.contains('is-off')).toBe(false)
  })

  it('says when the test names were left out, and names at most three files', () => {
    const many = Object.fromEntries(
      ['d', 'e', 'f', 'g', 'h'].map(name => [
        `${name}.ts`,
        { source: /** @type {const} */ ('report'), status: /** @type {const} */ ('stale') },
      ])
    )
    const el = pill({
      ...coverage,
      tools: [],
      collectedAt: 'not a time',
      trimmed: 'tests',
      files: { ...coverage.files, ...many },
    })
    expect(el.getAttribute('title')?.split('\n').slice(1)).toEqual([
      'No dots in c.ts, d.ts, e.ts, and 3 more: the code changed after the tests ran.',
      "From an earlier commit's test run: b.ts.",
      'Test names were left out to fit the pull request comment.',
      'Click to hide the dots.',
    ])
  })

  it('shows or hides the dots on the page, and says so on the pill', () => {
    const el = pill(coverage)
    const summary = el.getAttribute('title')?.split('\n').slice(0, -1) ?? []
    applyShowCoverage(document, false)
    expect(isShowingCoverage()).toBe(false)
    expect(document.documentElement.getAttribute('data-coverage')).toBe('off')
    expect(el.classList.contains('is-off')).toBe(true)
    expect(el.getAttribute('aria-pressed')).toBe('false')
    expect(el.getAttribute('title')?.split('\n')).toEqual([
      ...summary,
      'The dots are hidden. Click to show them.',
    ])
    const drawnWhileOff = pill(coverage)
    expect(drawnWhileOff.classList.contains('is-off')).toBe(true)
    expect(drawnWhileOff.getAttribute('aria-pressed')).toBe('false')
    expect(drawnWhileOff.getAttribute('title')?.split('\n').at(-1)).toBe(
      'The dots are hidden. Click to show them.'
    )
    applyShowCoverage(document, true)
    expect(isShowingCoverage()).toBe(true)
    expect(document.documentElement.hasAttribute('data-coverage')).toBe(false)
    expect(drawnWhileOff.classList.contains('is-off')).toBe(false)
    expect(drawnWhileOff.getAttribute('aria-pressed')).toBe('true')
    expect(drawnWhileOff.getAttribute('title')?.split('\n')).toEqual([...summary, 'Click to hide the dots.'])
  })
})

describe('applyShowCoveredLines', () => {
  it('marks the page so covered lines keep their dots, or leaves them to be hidden', () => {
    applyShowCoveredLines(document, true)
    expect(document.documentElement.getAttribute('data-coverage-covered')).toBe('on')
    applyShowCoveredLines(document, false)
    expect(document.documentElement.hasAttribute('data-coverage-covered')).toBe(false)
  })
})
