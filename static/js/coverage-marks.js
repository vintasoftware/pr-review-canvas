// @ts-check
// The coverage dots: one at the right of the new-side code of each added line the canvas's
// coverage counts, with its state in a title and, for screen readers, in a phrase after the line
// number. applyCoverageMarks is idempotent, like the other decorations of a drawn diff.
/** @typedef {import('./coverage.js').CoverageLine} CoverageLine */
import { findRow } from './anchors.js'
import { coverageTotals } from './coverage.js'
import { esc, fullDate } from './dom.js'

/** How many test names the hidden phrase reads out before `and N more`. */
const SPOKEN_NAMES = 3

/**
 * @param {number} n
 * @param {string} one
 * @param {string} many
 */
function count(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * What the dot says on hover.
 * @param {CoverageLine} line
 * @returns {string}
 */
export function coverageTitle(line) {
  const carried = line.carried ? " (from an earlier commit's test run)" : ''
  return `${stateText(line)}${carried}`
}

/**
 * How many tests ran the line, when the report names them: all it lists, and the ones past them.
 * @param {CoverageLine} line
 */
export function testCount(line) {
  const named = (line.tests ?? []).length
  return named === 0 ? 0 : named + line.more
}

/** @param {CoverageLine} line */
function stateText(line) {
  if (line.state === 'u') {
    return 'Not covered by any test'
  }
  const tests = testCount(line)
  const by = tests === 0 ? '' : ` by ${count(tests, 'test', 'tests')}`
  if (line.state === 'c') {
    const who = tests === 0 ? 'Covered by tests' : `Covered${by}`
    return line.hits === null ? who : `${who}: ran ${count(line.hits, 'time', 'times')}`
  }
  const match = /^([bf])(\d+)\/(\d+)$/.exec(line.partial ?? '')
  if (match === null) {
    return `Partly covered${by}`
  }
  const [, kind, ran, of] = match
  const what =
    kind === 'b'
      ? count(Number(of), 'branch', 'branches')
      : `${count(Number(of), 'line', 'lines')} in this function`
  return `Partly covered${by}: ${ran} of ${what} ran`
}

/**
 * Names joined as a sentence reads them: `a`, `a and b`, `a, b, and c`, `a, b, c, and 2 more`.
 * @param {ReadonlyArray<string>} names
 * @param {number} more
 */
function nameList(names, more) {
  const items = more > 0 ? [...names, `${more} more`] : [...names]
  if (items.length <= 2) {
    return items.join(' and ')
  }
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`
}

/**
 * What a screen reader hears after the line number: the title's words, then up to three of the
 * tests that ran the line.
 * @param {CoverageLine} line
 * @returns {string}
 */
export function coverageSpoken(line) {
  const title = coverageTitle(line)
  const said = `, ${title.charAt(0).toLowerCase()}${title.slice(1).replace(': ', ', ')}`
  const tests = line.tests ?? []
  if (tests.length === 0) {
    return said
  }
  const shown = tests.slice(0, SPOKEN_NAMES)
  return `${said}; ${nameList(shown, testCount(line) - shown.length)}`
}

/**
 * The dot of one line, which opens what is known of the line: its state, its report, and the tests
 * that ran it when the report names them.
 * @param {string} path
 * @param {number} lineNumber
 * @param {CoverageLine} line
 */
export function coverageDotHtml(path, lineNumber, line) {
  return (
    `<span class="cov cov-${line.state}" aria-hidden="true" title="${esc(coverageTitle(line))}"` +
    ` data-act="coverage-tests" data-path="${esc(path)}" data-line="${lineNumber}"></span>`
  )
}

/**
 * The new-side line number cell of a row: the second one, in a unified row as in a split one,
 * whose blank old side keeps its cell.
 * @param {HTMLTableRowElement} row
 * @returns {Element | null}
 */
function newNumberCell(row) {
  return row.querySelectorAll('td.ln')[1] ?? null
}

/**
 * The new-side code cell of a row: the one of a unified row, the right one of a split row.
 * @param {HTMLTableRowElement} row
 * @returns {Element | null}
 */
function newCodeCell(row) {
  return row.querySelector('td.code[data-side="new"]') ?? row.querySelector('td.code:not([data-side])')
}

/**
 * Removes the card's dots, then draws one for each line of `lines` the diff shows: the dot at the
 * right of the line's code, away from the line number a click selects, and the spoken phrase
 * after the number, where a screen reader reads the line.
 * @param {ParentNode} card
 * @param {string} key
 * @param {string} path
 * @param {ReadonlyMap<number, CoverageLine> | undefined} lines
 * @returns {number} how many dots were drawn
 */
export function applyCoverageMarks(card, key, path, lines) {
  for (const mark of Array.from(card.querySelectorAll('.cov, .cov-sr'))) {
    mark.remove()
  }
  let drawn = 0
  for (const [lineNumber, line] of lines ?? []) {
    const row = findRow(card, key, 'new', lineNumber)
    const number = row === null ? null : newNumberCell(row)
    const code = row === null ? null : newCodeCell(row)
    if (number === null || code === null) {
      continue
    }
    number.insertAdjacentHTML(
      'beforeend',
      `<span class="sr cov-sr" data-state="${line.state}">${esc(coverageSpoken(line))}</span>`
    )
    code.insertAdjacentHTML('afterbegin', coverageDotHtml(path, lineNumber, line))
    drawn++
  }
  return drawn
}

/**
 * @param {ReadonlyArray<string>} paths
 */
function fileList(paths) {
  return paths.length <= 3
    ? paths.join(', ')
    : `${paths.slice(0, 3).join(', ')}, and ${paths.length - 3} more`
}

/**
 * Whether the dots show, from the `showCoverage` setting. Page state: the pill and the settings
 * dialog change it, and `applyShowCoverage` paints it without drawing a card again.
 */
let showCoverage = true

export function isShowingCoverage() {
  return showCoverage
}

/** @param {boolean} on */
function pillTitleEnd(on) {
  return on ? 'Click to hide the dots.' : 'The dots are hidden. Click to show them.'
}

/**
 * Shows or hides every dot, its spoken phrase with it, and says so on the pill.
 * @param {Document} doc
 * @param {boolean} on
 */
export function applyShowCoverage(doc, on) {
  showCoverage = on
  if (on) {
    doc.documentElement.removeAttribute('data-coverage')
  } else {
    doc.documentElement.setAttribute('data-coverage', 'off')
  }
  for (const pill of doc.querySelectorAll('.cov-pill')) {
    pill.classList.toggle('is-off', !on)
    pill.setAttribute('aria-pressed', String(on))
    pill.setAttribute('title', `${pill.getAttribute('data-summary') ?? ''}\n${pillTitleEnd(on)}`)
  }
}

/**
 * Gives covered lines a dot too, or leaves only the partly covered and not covered ones marked,
 * from the `showCoveredLines` setting; their spoken phrases follow.
 * @param {Document} doc
 * @param {boolean} on
 */
export function applyShowCoveredLines(doc, on) {
  if (on) {
    doc.documentElement.setAttribute('data-coverage-covered', 'on')
  } else {
    doc.documentElement.removeAttribute('data-coverage-covered')
  }
}

/**
 * The header's `coverage N/M` pill: lines covered or partly covered, of the lines with a dot.
 * Its title says where the coverage came from and what it leaves out; a click shows or hides the
 * dots.
 * @param {import('./contract-types.js').CanvasCoverage} coverage
 * @returns {string}
 */
export function coveragePillHtml(coverage) {
  const totals = coverageTotals(coverage)
  const when = fullDate(coverage.collectedAt)
  const summary = [
    `Test coverage of the added lines: ${totals.covered} of ${totals.total} covered or partly covered.`,
    coverage.tools.length > 0 ? `From ${coverage.tools.join(', ')}.` : '',
    when === '' ? '' : `Collected ${when}.`,
    totals.stale.length > 0
      ? `No dots in ${fileList(totals.stale)}: the code changed after the tests ran.`
      : '',
    totals.carried.length > 0 ? `From an earlier commit's test run: ${fileList(totals.carried)}.` : '',
    coverage.trimmed === 'tests' ? 'Test names were left out to fit the pull request comment.' : '',
  ]
    .filter(Boolean)
    .join('\n')
  return (
    `<button type="button" class="pill cov-pill${showCoverage ? '' : ' is-off'}" data-act="toggle-coverage"` +
    ` aria-pressed="${showCoverage}" data-summary="${esc(summary)}" title="${esc(`${summary}\n${pillTitleEnd(showCoverage)}`)}">` +
    `coverage ${totals.covered}/${totals.total}</button>`
  )
}
