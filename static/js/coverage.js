// @ts-check
// Reading `coverage.json` (src/contract/coverage.ts) back into one entry per added line, keyed by
// file path and new-side line number, for the squares, their titles and the test-list popover.
/** @typedef {import('./contract-types.js').CanvasCoverage} CanvasCoverage */
/** @typedef {import('./contract-types.js').CoverageState} CoverageState */
/**
 * @typedef {object} CoverageLine
 * @property {CoverageState} state
 * @property {number | null} hits Times the line ran; null when the report does not count runs.
 * @property {string} [partial] `bX/Y` or `fX/Y` on a partly covered line.
 * @property {string[]} [tests] The tests that ran the line, when the report names them.
 * @property {number} more How many more tests ran the line than `tests` lists.
 * @property {boolean} carried Measured for the canvas this one was built on.
 */

/**
 * The lines of every measured file. A stale file has no lines, so it is not in the map.
 * @param {CanvasCoverage} coverage
 * @returns {Map<string, Map<number, CoverageLine>>}
 */
export function decodeCoverage(coverage) {
  const tests = coverage.tests ?? []
  const sets = coverage.testSets ?? []
  /** @type {Map<string, Map<number, CoverageLine>>} */
  const files = new Map()
  for (const [path, file] of Object.entries(coverage.files)) {
    if (file.status !== 'ok') {
      continue
    }
    /** @type {Map<number, CoverageLine>} */
    const lines = new Map()
    let line = 0
    file.lines.forEach((step, i) => {
      line += step
      const hits = /** @type {number} */ (file.hits[i])
      /** @type {CoverageLine} */
      const entry = {
        state: /** @type {CoverageState} */ (file.states[i]),
        hits: hits === -1 ? null : hits,
        more: 0,
        carried: file.source === 'carried',
      }
      const partial = file.partial?.[String(i)]
      if (partial !== undefined) {
        entry.partial = partial
      }
      const set = sets[file.sets?.[i] ?? -1]
      if (set !== undefined) {
        entry.tests = set.ids.map(id => /** @type {string} */ (tests[id]))
        entry.more = set.more ?? 0
      }
      lines.set(line, entry)
    })
    files.set(path, lines)
  }
  return files
}

/**
 * @typedef {object} CoverageTotals
 * @property {number} covered Lines covered or partly covered.
 * @property {number} total Lines with a square.
 * @property {string[]} stale Files whose code changed after the tests ran, so they have no squares.
 * @property {string[]} carried Files measured for the canvas this one was built on.
 */

/**
 * What the header pill counts and lists.
 * @param {CanvasCoverage} coverage
 * @returns {CoverageTotals}
 */
export function coverageTotals(coverage) {
  let covered = 0
  let total = 0
  for (const lines of decodeCoverage(coverage).values()) {
    for (const line of lines.values()) {
      total++
      if (line.state !== 'u') {
        covered++
      }
    }
  }
  const files = Object.entries(coverage.files)
  return {
    covered,
    total,
    stale: files.filter(([, file]) => file.status === 'stale').map(([path]) => path),
    carried: files.filter(([, file]) => file.source === 'carried').map(([path]) => path),
  }
}
