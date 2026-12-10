// Cobertura XML reports, as coverage.py (`coverage xml`, pytest-cov), coverlet, PHPUnit, Istanbul
// (Jest, Vitest, nyc) and many CI tools write them. Each `<class>` names a file and lists its
// `<line number hits>` records; a branch line adds `condition-coverage="50% (1/2)"`. A file may
// appear in several classes (coverlet writes one per C# class, nested ones included), so its lines
// are merged. A `<method>`'s lines give the extent of a function.
//
// The report is untrusted input. Entities are never expanded, and a report that declares any, or
// has a document type of its own, is not parsed at all. Istanbul and older PHPUnit start with a bare
// `<!DOCTYPE coverage SYSTEM "…coverage-04.dtd">`: it declares nothing and the parser never fetches
// it, so it is removed and the report read.
import { XMLParser } from 'fast-xml-parser'
import type { ParseResult, ReportBranches, ReportFile } from './model.js'

const QUOTED = String.raw`(?:"[^"<>[\]]*"|'[^'<>[\]]*')`
/** A DOCTYPE for `<coverage>` that only points at an external DTD: no `[ … ]` internal subset. */
const BARE_DOCTYPE = new RegExp(
  String.raw`<!DOCTYPE\s+coverage(?:\s+(?:SYSTEM\s+${QUOTED}|PUBLIC\s+${QUOTED}\s+${QUOTED}))?\s*>`,
  'i'
)

/** Elements that can repeat, kept as arrays even when a report has only one. */
const REPEATED = new Set(['source', 'package', 'class', 'method', 'line'])

const COUNT = /^\d+$/
/** The covered and total branch counts at the end of `condition-coverage="50% (1/2)"`. */
const CONDITIONS = /\((\d+)\/(\d+)\)\s*$/

const ESCAPES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

type XmlNode = Record<string, unknown>

interface FileAccumulator {
  hits: Map<number, number>
  branches: Map<number, ReportBranches>
  /** Method extents, keyed `start-end` so a method listed twice counts once. */
  extents: Map<string, { start: number; end: number }>
}

/** The report text with a bare DOCTYPE removed, or null when it is not safe to parse. */
function withoutDoctype(text: string): string | null {
  if (/<!ENTITY/i.test(text)) {
    return null
  }
  const doctypes = text.match(/<!DOCTYPE/gi)?.length ?? 0
  if (doctypes === 0) {
    return text
  }
  const bare = doctypes === 1 ? BARE_DOCTYPE.exec(text) : null
  return bare === null ? null : text.slice(0, bare.index) + text.slice(bare.index + bare[0].length)
}

/** Decodes the five predefined escapes, the only ones a path in a report may hold. */
function decodeXml(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ESCAPES[name]!)
}

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function child(node: unknown, key: string): unknown {
  return isNode(node) && Object.hasOwn(node, key) ? node[key] : undefined
}

function children(node: unknown, key: string): XmlNode[] {
  const value = child(node, key)
  return Array.isArray(value) ? value.filter(isNode) : []
}

function attribute(node: XmlNode, name: string): string | undefined {
  const value = child(node, `@_${name}`)
  return typeof value === 'string' ? value : undefined
}

function lineNumber(node: XmlNode): number | null {
  const field = attribute(node, 'number')
  if (field === undefined || !COUNT.test(field)) {
    return null
  }
  const line = Number(field)
  return line >= 1 ? line : null
}

function lineHits(node: XmlNode): number | null {
  const field = attribute(node, 'hits')
  return field !== undefined && COUNT.test(field) ? Number(field) : null
}

function lineBranches(node: XmlNode): ReportBranches | null {
  // coverlet writes `branch="True"`, the others `branch="true"`.
  if (attribute(node, 'branch')?.toLowerCase() !== 'true') {
    return null
  }
  const counts = CONDITIONS.exec(attribute(node, 'condition-coverage') ?? '')
  if (counts === null) {
    return null
  }
  const taken = Number(counts[1])
  const total = Number(counts[2])
  return total > 0 && taken <= total ? { taken, total } : null
}

function readClass(acc: FileAccumulator, cls: XmlNode): void {
  for (const node of children(child(cls, 'lines'), 'line')) {
    const line = lineNumber(node)
    const hits = lineHits(node)
    if (line === null || hits === null) {
      continue
    }
    // A line listed twice (a nested class or lambda on the same line) ran as often as its
    // busiest listing, and has as many branches as its fullest one.
    acc.hits.set(line, Math.max(hits, acc.hits.get(line) ?? 0))
    const branches = lineBranches(node)
    const known = acc.branches.get(line)
    if (
      branches !== null &&
      (known === undefined ||
        branches.total > known.total ||
        (branches.total === known.total && branches.taken > known.taken))
    ) {
      acc.branches.set(line, branches)
    }
  }
  for (const method of children(child(cls, 'methods'), 'method')) {
    const lines = children(child(method, 'lines'), 'line')
      .map(lineNumber)
      .filter(line => line !== null)
    if (lines.length > 0) {
      const start = Math.min(...lines)
      const end = Math.max(...lines)
      acc.extents.set(`${start}-${end}`, { start, end })
    }
  }
}

function toReportFile(path: string, acc: FileAccumulator): ReportFile {
  const file: ReportFile = { path, lines: new Map(), branches: new Map(), regions: [] }
  for (const [line, hits] of [...acc.hits].sort((a, b) => a[0] - b[0])) {
    file.lines.set(line, { hits })
  }
  for (const [line, branches] of [...acc.branches].sort((a, b) => a[0] - b[0])) {
    file.branches.set(line, branches)
  }
  // Istanbul lists only a function's declaration line under <method>, which is not one of the
  // class's executable lines, so its methods give no region rather than a misleading one.
  for (const { start, end } of [...acc.extents.values()].sort((a, b) => a.start - b.start)) {
    const inside = [...acc.hits].filter(([line]) => line >= start && line <= end)
    if (inside.length > 0) {
      const ran = inside.filter(([, hits]) => hits > 0).length
      file.regions.push({ kind: 'function', start, end, ran, total: inside.length })
    }
  }
  return file
}

export function parseCobertura(text: string): ParseResult {
  const safe = withoutDoctype(text)
  if (safe === null) {
    return { skip: 'unsafe-xml' }
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    processEntities: false,
    parseTagValue: false,
    parseAttributeValue: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    isArray: (name, _path, _leaf, isAttribute) => !isAttribute && REPEATED.has(name),
  })
  let document: unknown
  try {
    document = parser.parse(safe)
  } catch {
    return { skip: 'malformed' }
  }
  // An empty `<coverage/>` reads as '', which holds no packages: a report with no files.
  const root = child(document, 'coverage')
  if (root === undefined) {
    return { skip: 'malformed' }
  }
  const sourceList = child(child(root, 'sources'), 'source')
  const sources = (Array.isArray(sourceList) ? sourceList : [])
    .filter((source): source is string => typeof source === 'string' && source.length > 0)
    .map(decodeXml)

  const files = new Map<string, FileAccumulator>()
  for (const pkg of children(child(root, 'packages'), 'package')) {
    for (const cls of children(child(pkg, 'classes'), 'class')) {
      const filename = attribute(cls, 'filename')
      if (filename === undefined || filename.length === 0) {
        continue
      }
      const path = decodeXml(filename)
      const acc = files.get(path) ?? { hits: new Map(), branches: new Map(), extents: new Map() }
      files.set(path, acc)
      readClass(acc, cls)
    }
  }
  return {
    tool: 'cobertura',
    sources,
    files: [...files].filter(([, acc]) => acc.hits.size > 0).map(([path, acc]) => toReportFile(path, acc)),
  }
}
