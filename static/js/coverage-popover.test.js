// @ts-check
// @vitest-environment happy-dom
import { COVERAGE_POPOVER_ID, coveragePopoverHtml, openCoveragePopover } from './coverage-popover.js'

/** @typedef {import('./coverage.js').CoverageLine} CoverageLine */

/**
 * @param {Partial<CoverageLine>} over
 * @returns {CoverageLine}
 */
function line(over = {}) {
  return { state: 'c', hits: 3, more: 0, carried: false, tests: ['tests/test_app.py::test_run'], ...over }
}

const PATHS = new Set(['src/app.py', 'tests/test_app.py'])

// happy-dom has no popover API; a browser opens and light-dismisses it (see the Playwright test).
const shown = vi.fn()
const hidden = vi.fn()
beforeEach(() => {
  Object.assign(HTMLElement.prototype, { showPopover: shown, hidePopover: hidden })
  shown.mockClear()
  hidden.mockClear()
  document.body.innerHTML = ''
})
afterEach(() => {
  const proto = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (HTMLElement.prototype))
  delete proto['showPopover']
  delete proto['hidePopover']
})

/** A dot for line `n` of `path`, as coverage-marks.js draws it. */
function dot(path = 'src/app.py', n = 12) {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<span class="cov cov-c" data-act="coverage-tests" data-path="${path}" data-line="${n}"></span>`
  )
  return /** @type {Element} */ (document.body.lastElementChild)
}

describe('coveragePopoverHtml', () => {
  it('says the state, the line, the reports, and each test, linking a changed test file', () => {
    const html = coveragePopoverHtml(
      'src/app.py',
      12,
      line({ tests: ['tests/test_app.py::test_run', 'other.py::t', 'plain'], more: 4 }),
      {
        reports: ['coverage.xml', 'lcov.info'],
        paths: PATHS,
      }
    )
    document.body.innerHTML = html
    expect(document.querySelector('.cov-pop-state')?.textContent).toBe('Covered by 7 tests: ran 3 times')
    expect(document.body.textContent).toContain('Line 12 of src/app.py')
    expect(document.body.textContent).toContain('From coverage.xml, lcov.info')
    expect(Array.from(document.querySelectorAll('.cov-pop-tests li'), li => li.textContent)).toEqual([
      'tests/test_app.py::test_run',
      'other.py::t',
      'plain',
      '+4 more',
    ])
    expect(Array.from(document.querySelectorAll('.cov-pop-tests a'), a => a.getAttribute('href'))).toEqual([
      '#file:tests/test_app.py',
    ])
  })

  it("names an earlier commit's run for a carried line, and no report when there is none", () => {
    const carried = coveragePopoverHtml('src/app.py', 2, line({ carried: true }), {
      reports: ['lcov.info'],
      paths: PATHS,
    })
    expect(carried).toContain("From an earlier commit's test run")
    expect(carried).not.toContain('lcov.info')
    expect(coveragePopoverHtml('src/app.py', 2, line(), { reports: [], paths: PATHS })).not.toContain('From')
  })

  it('says when the report names no tests, except for a line no test ran', () => {
    const unnamed = coveragePopoverHtml('src/app.py', 2, line({ tests: [] }), {
      reports: [],
      paths: PATHS,
    })
    expect(unnamed).toContain('The report does not name the tests that ran this line.')
    expect(unnamed).not.toContain('cov-pop-tests')
    const uncovered = coveragePopoverHtml('src/app.py', 2, line({ state: 'u', hits: 0, tests: [] }), {
      reports: [],
      paths: PATHS,
    })
    expect(uncovered).toContain('Not covered by any test')
    expect(uncovered).not.toContain('does not name')
  })

  it('writes every string as text', () => {
    document.body.innerHTML = coveragePopoverHtml(
      '<b>a</b>.py',
      1,
      line({ tests: ['<script>alert(1)</script>::x'] }),
      {
        reports: ['<i>r</i>'],
        paths: new Set(['<script>alert(1)</script>']),
      }
    )
    expect(document.querySelector('script, i, code b')).toBeNull()
    expect(document.body.textContent).toContain('<script>alert(1)</script>::x')
    expect(document.body.textContent).toContain('<b>a</b>.py')
    expect(document.body.textContent).toContain('<i>r</i>')
  })
})

describe('openCoveragePopover', () => {
  const coverage = new Map([
    [
      'src/app.py',
      new Map([
        [12, line()],
        [13, line({ tests: [] })],
      ]),
    ],
  ])

  it('opens one shared popover under the dot of any measured line, and nothing for another', () => {
    expect(openCoveragePopover(dot('src/app.py', 99), { coverage, paths: PATHS })).toBe(false)
    expect(openCoveragePopover(dot('src/app.py', 12), { coverage: null, paths: PATHS })).toBe(false)
    expect(shown).not.toHaveBeenCalled()
    expect(document.getElementById(COVERAGE_POPOVER_ID)).toBeNull()

    expect(openCoveragePopover(dot(), { coverage, coverageReports: ['lcov.info'], paths: PATHS })).toBe(true)
    expect(openCoveragePopover(dot(), { coverage, paths: PATHS })).toBe(true)
    const popovers = document.querySelectorAll(`#${COVERAGE_POPOVER_ID}`)
    expect(popovers).toHaveLength(1)
    const popover = /** @type {HTMLElement} */ (popovers[0])
    expect(popover.getAttribute('popover')).toBe('auto')
    expect(popover.style.top).toMatch(/^\d+px$/)
    expect(popover.style.left).toMatch(/^\d+px$/)
    expect(shown).toHaveBeenCalledTimes(2)
    expect(popover.querySelector('.cov-pop-tests')?.textContent).toBe('tests/test_app.py::test_run')
    // A line whose report names no tests opens too, and says so.
    expect(openCoveragePopover(dot('src/app.py', 13), { coverage, paths: PATHS })).toBe(true)
    expect(popover.textContent).toContain('does not name the tests')
  })

  it('closes when the reader follows a link to a test file, and only then', () => {
    openCoveragePopover(dot(), { coverage, paths: PATHS })
    const popover = /** @type {HTMLElement} */ (document.getElementById(COVERAGE_POPOVER_ID))
    popover.querySelector('p')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(hidden).not.toHaveBeenCalled()
    popover.querySelector('a')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(hidden).toHaveBeenCalledTimes(1)
  })
})
