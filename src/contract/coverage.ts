// `coverage.json`: which added lines of a canvas tests ran, as `publish` measured them from the
// coverage reports in the generator's checkout. It sits next to review.json, travels in the canvas
// zip, and is optional everywhere: a canvas without it shows no coverage.
//
// Lines are stored column by column so the zip compresses them well: `lines` holds new-side line
// numbers as steps (12, 13, 14 is `[12, 1, 1]`), and `states`, `hits` and `sets` hold one entry
// per line in the same order. Test names are stored once in `tests`; a line points at a shared
// list of them in `testSets`, because the lines of one function are usually run by the same tests.
import { z } from 'zod'
import { CanvasTimeSchema } from './review-artifact.js'

export const COVERAGE_FORMAT_VERSION = 1
/** The most `coverage.json` may weigh on disk; publish drops test names, then coverage, to fit. */
export const COVERAGE_MAX_BYTES = 512 * 1024
/** The most test names one line lists; `more` counts the rest. */
export const COVERAGE_MAX_TESTS_PER_SET = 20

export const COVERAGE_TOOLS = ['lcov', 'cobertura', 'coverage.py'] as const
export type CoverageTool = (typeof COVERAGE_TOOLS)[number]

/** `c` covered, `p` partly covered, `u` not covered. */
export type CoverageState = 'c' | 'p' | 'u'

/** `bX/Y`: X of Y branches ran. `fX/Y`: X of Y lines of the function or class ran. X < Y. */
const PARTIAL_DETAIL = /^([bf])(\d+)\/(\d+)$/

/** File names a path segment may not be: they would escape the repo or touch the prototype. */
const UNSAFE_SEGMENTS = new Set(['', '.', '..', '__proto__', 'constructor', 'prototype'])

/** A path relative to the repository root, written with `/`, that stays inside it. */
export function isRepoPath(path: string): boolean {
  if (path.length === 0 || path.length > 4096 || path.startsWith('/') || path.includes('\\')) {
    return false
  }
  if (/^[A-Za-z]:/.test(path)) {
    return false
  }
  return path.split('/').every(segment => !UNSAFE_SEGMENTS.has(segment))
}

const RepoPathSchema = z.string().refine(isRepoPath, 'is not a path relative to the repository root')

const TestSetSchema = z.object({
  /** Indexes into `tests`. */
  ids: z.array(z.number().int().min(0)).min(1).max(COVERAGE_MAX_TESTS_PER_SET),
  /** How many more tests ran the line than `ids` lists. */
  more: z.number().int().positive().optional(),
})

const SourceSchema = z.enum(['report', 'carried'])

const StaleFileSchema = z.object({
  /** `report`: measured for this canvas. `carried`: copied from the canvas this one was built on. */
  source: SourceSchema,
  /** The file a report lists, but whose code changed after the tests ran: no lines are shown. */
  status: z.literal('stale'),
})

const MeasuredFileSchema = z.object({
  source: SourceSchema,
  status: z.literal('ok'),
  /** New-side line numbers as steps: the first line, then the distance to each next one. */
  lines: z.array(z.number().int()).min(1),
  /** One state per line. */
  states: z.string().regex(/^[cpu]+$/, 'holds only c, p and u'),
  /** How many times each line ran; -1 when the report does not count runs. */
  hits: z.array(z.number().int().min(-1)),
  /** Keyed by a line's position in `lines`: why a partly covered line is partly covered. */
  partial: z.record(z.string(), z.string().regex(PARTIAL_DETAIL, 'is bX/Y or fX/Y')).optional(),
  /** One index into `testSets` per line; -1 when no test names are known for it. */
  sets: z.array(z.number().int().min(-1)).optional(),
})

const FileCoverageSchema = z.discriminatedUnion('status', [MeasuredFileSchema, StaleFileSchema])

export type MeasuredFileCoverage = z.infer<typeof MeasuredFileSchema>
export type FileCoverage = z.infer<typeof FileCoverageSchema>

type Issues = z.core.$RefinementCtx<unknown>

function checkMeasuredFile(
  file: MeasuredFileCoverage,
  at: (string | number)[],
  setCount: number | null,
  ctx: Issues
): void {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path: [...at, ...path], message, input: file })
  const count = file.lines.length
  if (file.states.length !== count) {
    issue(['states'], `has ${file.states.length} entries for ${count} lines`)
  }
  if (file.hits.length !== count) {
    issue(['hits'], `has ${file.hits.length} entries for ${count} lines`)
  }
  if (file.sets !== undefined && file.sets.length !== count) {
    issue(['sets'], `has ${file.sets.length} entries for ${count} lines`)
  }
  file.lines.forEach((step, i) => {
    if (i === 0 && step < 1) {
      issue(['lines', 0], 'line numbers start at 1')
    } else if (i > 0 && step < 1) {
      issue(['lines', i], 'each step after the first is at least 1')
    }
  })
  for (let i = 0; i < Math.min(count, file.states.length, file.hits.length); i++) {
    const hits = file.hits[i]!
    if (file.states[i] === 'u' && hits !== 0) {
      issue(['hits', i], 'a line that is not covered has 0 hits')
    } else if (file.states[i] !== 'u' && hits === 0) {
      issue(['hits', i], 'a line that ran has hits above 0, or -1 when unknown')
    }
  }
  for (const [key, detail] of Object.entries(file.partial ?? {})) {
    const position = /^(0|[1-9]\d*)$/.test(key) ? Number(key) : -1
    if (position < 0 || position >= count) {
      issue(['partial', key], 'names no line')
      continue
    }
    if (file.states[position] !== 'p') {
      issue(['partial', key], 'is on a line that is not partly covered')
    }
    const [, , ran, total] = PARTIAL_DETAIL.exec(detail) ?? []
    if (Number(total) < 1 || Number(ran) >= Number(total)) {
      issue(['partial', key], 'counts X of Y with X below Y')
    }
  }
  if (file.sets !== undefined) {
    if (setCount === null) {
      issue(['sets'], 'names test sets the file has none of')
    } else {
      file.sets.forEach((set, i) => {
        if (set >= setCount) {
          issue(['sets', i], 'names no test set')
        }
      })
    }
  }
}

export const CanvasCoverageSchema = z
  .object({
    version: z.literal(COVERAGE_FORMAT_VERSION),
    /** When publish read the reports. */
    collectedAt: CanvasTimeSchema,
    /** The report formats that measured the files marked `report`. */
    tools: z.array(z.enum(COVERAGE_TOOLS)),
    /** The reports publish read, relative to the repository root. */
    reports: z.array(RepoPathSchema),
    /** Test names, each once. Absent when no report names tests, or the copy was trimmed. */
    tests: z.array(z.string().min(1).max(1000)).optional(),
    testSets: z.array(TestSetSchema).optional(),
    /** Keyed by the path of a changed file the reports list. */
    files: z.record(RepoPathSchema, FileCoverageSchema),
    /** Set on a copy that left its test names out to fit the pull request comment. */
    trimmed: z.literal('tests').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.tests === undefined) !== (value.testSets === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['testSets'],
        message: 'tests and testSets come together',
        input: value,
      })
    }
    if (value.trimmed === 'tests' && value.tests !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['trimmed'],
        message: 'a copy without test names has none',
        input: value,
      })
    }
    const testCount = value.tests?.length ?? 0
    value.testSets?.forEach((set, s) => {
      set.ids.forEach((id, i) => {
        if (id >= testCount) {
          ctx.addIssue({
            code: 'custom',
            path: ['testSets', s, 'ids', i],
            message: 'names no test',
            input: value,
          })
        }
      })
    })
    const setCount = value.testSets === undefined ? null : value.testSets.length
    for (const [path, file] of Object.entries(value.files)) {
      if (file.status === 'ok') {
        checkMeasuredFile(file, ['files', path], setCount, ctx)
      }
    }
  })

export type CanvasCoverage = z.infer<typeof CanvasCoverageSchema>

/** The size of `coverage.json` as the store writes it, in UTF-8 bytes. */
export function coverageJsonBytes(value: CanvasCoverage): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}
