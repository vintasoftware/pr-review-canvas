import { sanitizeKey, uniqueKey } from '../contract/keys.js'
import type { FileEntry } from '../contract/review-artifact.js'
import { FILE_STATUSES } from '../contract/review-artifact.js'
import type { Git } from './git.js'
import { langForPath } from './lang.js'
import { buildHunkIndex } from './patch-lines.js'

export type FileStatus = (typeof FILE_STATUSES)[number]

/** One file of the diff with its patch. The patch starts at the first `@@` line. */
export interface CollectedFile {
  path: string
  oldPath?: string
  key: string
  status: FileStatus
  additions: number
  deletions: number
  lang?: string
  blobIds?: string
  patch: string
}

/** Splits `git diff` output into one block per `diff --git` header. */
export function splitBlocks(diffText: string): string[][] {
  const blocks: string[][] = []
  let cur: string[] | null = null
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      if (cur !== null) {
        blocks.push(cur)
      }
      cur = []
    }
    if (cur !== null) {
      cur.push(line)
    }
  }
  if (cur !== null) {
    blocks.push(cur)
  }
  return blocks
}

/**
 * A name as git or GitHub writes it in a diff, read back. Git puts a name in quotes, and escapes it, when
 * it has a quote, a backslash, a control character or a byte outside ASCII. Three kinds stay as git
 * writes them: one that is not UTF-8, which has no text of its own; one that could break a line in a
 * prompt or a comment, or reverse its text to look like another type of file; and one with a quote before
 * a backslash, as every name that stays has, so that no name read back can pass for another file's.
 */
function unquoted(name: string): string {
  if (!name.startsWith('"')) {
    return name
  }
  const encoded = name.slice(1, -1).replace(/%|\\([0-7]{3}|.)/g, (found: string, escape = found) => {
    // A letter stands for a control character, whichever it is.
    const byte =
      escape.length === 3 ? Number.parseInt(escape, 8) : /[a-z]/.test(escape) ? 0 : escape.charCodeAt(0)
    return `%${byte.toString(16).padStart(2, '0')}`
  })
  try {
    const text = decodeURIComponent(encoded)
    return /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_C}]|".*\\/su.test(text) ? name : text
  } catch {
    return name
  }
}

/** The path of a `---` or `+++` line. Git ends the line with a tab when the path has a space in it. */
const linePath = (line: string): string => unquoted(line.slice(4).replace(/\t$/, ''))

/** The path without git's `a/` or `b/`, which stands inside the quotes of a name that keeps them. */
function stripPrefix(p: string | null): string | null {
  if (p === null || p === '/dev/null') {
    return null
  }
  return p.replace(/^("?)[ab]\//, '$1')
}

/** Parses one `diff --git` block. Returns null when no path can be found. */
export function parseBlock(lines: string[]): Omit<CollectedFile, 'key'> | null {
  const hunkAt = lines.findIndex(l => l.startsWith('@@'))
  const header = hunkAt === -1 ? lines : lines.slice(0, hunkAt)
  const body = hunkAt === -1 ? [] : lines.slice(hunkAt)

  let oldRaw: string | null = null
  let newRaw: string | null = null
  let renameFrom: string | null = null
  let renameTo: string | null = null
  let indexBlobs: string | null = null
  let isBinary = false
  for (const l of header) {
    if (l === 'GIT binary patch') {
      isBinary = true
      break
    }
    if (l.startsWith('Binary files ')) {
      isBinary = true
    } else if (l.startsWith('--- ')) {
      oldRaw = linePath(l)
    } else if (l.startsWith('+++ ')) {
      newRaw = linePath(l)
    } else if (l.startsWith('rename from ')) {
      renameFrom = unquoted(l.slice('rename from '.length))
    } else if (l.startsWith('rename to ')) {
      renameTo = unquoted(l.slice('rename to '.length))
    } else if (indexBlobs === null) {
      const m = /^index ([0-9a-f]+\.\.[0-9a-f]+)(?: \d+)?$/.exec(l)
      if (m?.[1] !== undefined) {
        indexBlobs = m[1]
      }
    }
  }
  const oldPath = stripPrefix(oldRaw)
  const newPath = stripPrefix(newRaw)
  let path = newPath ?? oldPath

  if (path === null) {
    // No ---/+++ pair: a pure mode change, a rename without content change, or a binary file. A
    // rename has a line of its own; the others have the same path on both sides of "diff --git".
    const m = /^diff --git ("?)a\/(.*) \1b\/\2$/.exec(lines[0] ?? '')
    path = renameTo ?? (m === null ? null : unquoted(`${m[1]}${m[2]}`))
  }
  if (path === null) {
    return null
  }

  let status: FileStatus
  if (renameFrom !== null) {
    status = 'renamed'
  } else if (oldPath === null && newPath !== null) {
    status = 'added'
  } else if (newPath === null && oldPath !== null) {
    status = 'deleted'
  } else if (isBinary) {
    status = 'binary'
  } else {
    status = 'modified'
  }

  // Trailing empty line from the final "\n" split belongs to no hunk.
  const bodyLines = body.length > 0 && body[body.length - 1] === '' ? body.slice(0, -1) : body
  const additions = bodyLines.filter(l => l.startsWith('+')).length
  const deletions = bodyLines.filter(l => l.startsWith('-')).length

  const file: Omit<CollectedFile, 'key'> = { path, status, additions, deletions, patch: bodyLines.join('\n') }
  const lang = langForPath(path)
  if (lang !== undefined) {
    file.lang = lang
  }
  if (renameFrom !== null) {
    file.oldPath = renameFrom
  }
  if (isBinary && indexBlobs !== null) {
    file.blobIds = indexBlobs
  }
  return file
}

/** Pure parse of a whole `git diff` output. Keys are unique across the result. */
export function parseUnifiedDiff(diffText: string): CollectedFile[] {
  const used = new Set<string>()
  const out: CollectedFile[] = []
  for (const block of splitBlocks(diffText)) {
    const parsed = parseBlock(block)
    if (parsed === null) {
      continue
    }
    out.push({ ...parsed, key: uniqueKey(sanitizeKey(parsed.path), used) })
  }
  return out
}

export async function collectDiffs(git: Git, base: string, head: string): Promise<CollectedFile[]> {
  return parseUnifiedDiff(await git.diff(base, head))
}

/** The manifest entry for a collected file: everything but the patch, plus the hunk index. */
export function toFileEntry(file: CollectedFile): FileEntry {
  const entry: FileEntry = {
    path: file.path,
    key: file.key,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    hunks: buildHunkIndex(file.key, file.patch),
  }
  if (file.oldPath !== undefined) {
    entry.oldPath = file.oldPath
  }
  if (file.lang !== undefined) {
    entry.lang = file.lang
  }
  if (file.blobIds !== undefined) {
    entry.blobIds = file.blobIds
  }
  return entry
}

export function toPatchMap(files: CollectedFile[]): Record<string, string> {
  return Object.fromEntries(files.map(f => [f.key, f.patch]))
}
