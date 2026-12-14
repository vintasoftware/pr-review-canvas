// Deciding the mark of each added line: what the canvas shows is the change, so only lines the
// patch adds are judged, and only those the report counts as executable, or that continue a
// statement it counts (a blank line, a comment or an excluded line gets no mark). A deleted line no
// longer exists and a context line is not the change, so neither is ever judged.
import { splitHunks } from '../git/patch-lines.js'
import type { CoverageState } from '../contract/coverage.js'
import type { ReportFile } from './model.js'

export interface ClassifiedLine {
  /** New-side line number. */
  line: number
  state: CoverageState
  /** Times the line ran; null when the report says only that it ran. */
  hits: number | null
  /** Why a line is partly covered: `bX/Y` branches ran, or `fX/Y` lines of the region it heads. */
  partial?: string
  tests?: Set<string>
  /** Tests known to have run the line only by count: a carried line's `+N more`. */
  more?: number
}

/** The new-side line numbers a patch adds, in order. */
export function addedLines(patch: string): number[] {
  const added: number[] = []
  for (const hunk of splitHunks(patch)) {
    let line = hunk.newStart
    for (const text of hunk.lines) {
      if (text.startsWith('+')) {
        added.push(line)
      }
      // A deleted line takes no new-side number; `\ No newline at end of file` is not a line.
      if (text.startsWith('+') || text.startsWith(' ')) {
        line += 1
      }
    }
  }
  return added
}

function partialDetail(file: ReportFile, line: number): string | undefined {
  const branches = file.branches.get(line)
  if (branches !== undefined && branches.taken < branches.total) {
    return `b${branches.taken}/${branches.total}`
  }
  const region = file.regions.find(r => r.start === line && r.ran < r.total)
  return region === undefined ? undefined : `f${region.ran}/${region.total}`
}

/** How a language writes a comment to the end of the line, and a comment that can span lines. */
interface CommentSyntax {
  line: '#' | '//'
  block: boolean
}

const HASH_COMMENT_EXTENSIONS = new Set(['.py', '.pyi', '.rb', '.sh', '.bash', '.pl', '.r'])

function commentSyntax(path: string): CommentSyntax {
  const dot = path.lastIndexOf('.')
  const extension = dot === -1 ? '' : path.slice(dot).toLowerCase()
  return HASH_COMMENT_EXTENSIONS.has(extension) ? { line: '#', block: false } : { line: '//', block: true }
}

/** What is still open at the end of a line: brackets, and a string or comment that spans lines. */
interface OpenState {
  depth: number
  /** The text that closes the open string or comment. */
  closer: string | null
}

const MULTILINE_OPENERS = ['"""', "'''", '`'] as const

/** Reads one line of code and says what is still open after it. */
function scanLine(text: string, before: OpenState, syntax: CommentSyntax): OpenState & { escaped: boolean } {
  let { depth, closer } = before
  let i = 0
  let code = ''
  while (i < text.length) {
    if (closer !== null) {
      if (closer === '`' && text[i] === '\\') {
        i += 2
        continue
      }
      if (text.startsWith(closer, i)) {
        i += closer.length
        closer = null
        continue
      }
      i++
      continue
    }
    const ch = text[i]!
    const opener = MULTILINE_OPENERS.find(o => text.startsWith(o, i))
    if (opener !== undefined) {
      closer = opener
      i += opener.length
      continue
    }
    if (syntax.block && text.startsWith('/*', i)) {
      closer = '*/'
      i += 2
      continue
    }
    // `#` starts a comment only where a name cannot end, so `this.#field(` still counts.
    const comment =
      syntax.line === '#' ? ch === '#' && (i === 0 || /\s/.test(text[i - 1]!)) : text.startsWith('//', i)
    if (comment) {
      break
    }
    if (ch === '"' || ch === "'") {
      let end = i + 1
      while (end < text.length && text[end] !== ch) {
        end += text[end] === '\\' ? 2 : 1
      }
      i = end + 1
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1)
    }
    code += ch
    i++
  }
  return { depth, closer, escaped: closer === null && code.trimEnd().endsWith('\\') }
}

/**
 * The lines of a patch that continue a statement begun on an earlier line, each mapped to the line
 * the statement starts on. A report counts a statement on its first line only, so the lines of
 * `call(\n  a,\n  b,\n)` after the first have no data of their own. Brackets, strings and comments
 * that span lines, and a trailing backslash, keep a statement open; a hunk starts closed.
 */
export function statementHeads(patch: string, path: string): Map<number, number> {
  const syntax = commentSyntax(path)
  const heads = new Map<number, number>()
  for (const hunk of splitHunks(patch)) {
    let line = hunk.newStart
    let state: OpenState = { depth: 0, closer: null }
    let open = false
    let head = line
    for (const text of hunk.lines) {
      if (!text.startsWith('+') && !text.startsWith(' ')) {
        continue
      }
      if (open) {
        heads.set(line, head)
      } else {
        head = line
      }
      const after = scanLine(text.slice(1), state, syntax)
      state = { depth: after.depth, closer: after.closer }
      open = after.depth > 0 || after.closer !== null || after.escaped
      line += 1
    }
  }
  return heads
}

/** The verdict on `line` from the report's data on `at`: the line itself, or its statement's head. */
function judge(file: ReportFile, line: number, at: number): ClassifiedLine | null {
  const data = file.lines.get(at)
  if (data === undefined) {
    return null
  }
  const tests = data.tests === undefined ? {} : { tests: data.tests }
  if (data.hits === 0) {
    return { line, state: 'u', hits: 0, ...tests }
  }
  const partial = partialDetail(file, at)
  return partial === undefined
    ? { line, state: 'c', hits: data.hits, ...tests }
    : { line, state: 'p', hits: data.hits, partial, ...tests }
}

/**
 * Judges each added line from its own data, or, when the report has none for it and it continues
 * a statement (`heads`), from the data of the line the statement starts on.
 */
export function classifyLines(
  file: ReportFile,
  added: readonly number[],
  heads: ReadonlyMap<number, number> = new Map()
): ClassifiedLine[] {
  const classified: ClassifiedLine[] = []
  for (const line of added) {
    const head = heads.get(line)
    const verdict = judge(file, line, line) ?? (head === undefined ? null : judge(file, line, head))
    if (verdict !== null) {
      classified.push(verdict)
    }
  }
  return classified
}
