// @ts-check
// What is known of a line's coverage, opened from its dot: its state, its report, and the tests
// that ran it when the report names them. One popover serves the page: `popover="auto"` closes it
// on Escape and on a click elsewhere, as the browser does.
/** @typedef {import('./coverage.js').CoverageLine} CoverageLine */
import { coverageTitle } from './coverage-marks.js'
import { esc } from './dom.js'

export const COVERAGE_POPOVER_ID = 'coverage-popover'

/**
 * The file a test name starts with, as pytest writes it: `tests/test_app.py::test_run`.
 * @param {string} name
 */
function testFileOf(name) {
  const at = name.indexOf('::')
  return at > 0 ? name.slice(0, at) : null
}

/**
 * @param {string} path
 * @param {number} lineNumber
 * @param {CoverageLine} line
 * @param {{ reports: ReadonlyArray<string>, paths: ReadonlySet<string> }} ctx the reports the
 *   coverage came from, and the changed files a test name may link to
 * @returns {string}
 */
export function coveragePopoverHtml(path, lineNumber, line, ctx) {
  const from = line.carried
    ? "From an earlier commit's test run"
    : ctx.reports.length > 0
      ? `From ${ctx.reports.map(report => `<code>${esc(report)}</code>`).join(', ')}`
      : ''
  const names = (line.tests ?? []).map(name => {
    const file = testFileOf(name)
    const text = esc(name)
    return `<li>${file !== null && ctx.paths.has(file) ? `<a href="#file:${esc(file)}">${text}</a>` : text}</li>`
  })
  if (line.more > 0) {
    names.push(`<li class="muted">+${line.more} more</li>`)
  }
  // A line no test ran has no tests to name; a report that does not name tests says nothing.
  const tests =
    names.length > 0
      ? `<ul class="cov-pop-tests">${names.join('')}</ul>`
      : line.state === 'u'
        ? ''
        : '<p class="muted">The report does not name the tests that ran this line.</p>'
  return (
    `<p class="cov-pop-state"><b>${esc(coverageTitle(line))}</b></p>` +
    `<p class="muted">Line ${lineNumber} of <code>${esc(path)}</code></p>` +
    (from === '' ? '' : `<p class="muted">${from}</p>`) +
    tests
  )
}

/**
 * The page's popover, made the first time a dot opens it.
 * @param {Document} doc
 * @returns {HTMLElement}
 */
function popoverElement(doc) {
  const found = doc.getElementById(COVERAGE_POPOVER_ID)
  if (found !== null) {
    return found
  }
  const popover = doc.createElement('div')
  popover.id = COVERAGE_POPOVER_ID
  popover.className = 'cov-pop'
  popover.setAttribute('popover', 'auto')
  // A link into the diff closes the list it was picked from.
  popover.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('a') !== null) {
      popover.hidePopover()
    }
  })
  doc.body.append(popover)
  return popover
}

/**
 * Fills the popover with what is known of the dot's line and opens it under the dot.
 * @param {Element} square a `.cov` with `data-path` and `data-line`
 * @param {{ coverage?: ReadonlyMap<string, ReadonlyMap<number, CoverageLine>> | null, coverageReports?: ReadonlyArray<string>, paths: ReadonlySet<string> }} ctx
 * @returns {boolean} false when the coverage has no entry for the dot's line
 */
export function openCoveragePopover(square, ctx) {
  const path = square.getAttribute('data-path') ?? ''
  const lineNumber = Number(square.getAttribute('data-line'))
  const line = ctx.coverage?.get(path)?.get(lineNumber)
  if (line === undefined) {
    return false
  }
  const popover = popoverElement(square.ownerDocument)
  popover.innerHTML = coveragePopoverHtml(path, lineNumber, line, {
    reports: ctx.coverageReports ?? [],
    paths: ctx.paths,
  })
  const at = square.getBoundingClientRect()
  const view = square.ownerDocument.documentElement.clientWidth
  popover.style.top = `${Math.round(at.bottom + 4)}px`
  popover.style.left = `${Math.round(Math.max(8, Math.min(at.left, view - 488)))}px`
  popover.showPopover()
  return true
}
