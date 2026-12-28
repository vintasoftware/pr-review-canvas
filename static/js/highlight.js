// @ts-check
// Prism on the hunks of a diff. The canvas draws with it, and the tour's page takes a copy of this
// file (src/tour/page.ts), so both color code the same way.
import Prism from 'prism'

/** One row of a hunk; highlighting fills `html`. @typedef {{ type: string, code: string, html: string | null }} CodeLine */

/**
 * Highlights a block, then cuts it into lines and re-opens every span that crosses a newline,
 * because Prism colors a whole text and knows nothing of lines.
 * @param {string} html
 * @returns {string[]}
 */
export function splitHighlightedLines(html) {
  /** @type {string[]} */
  const lines = []
  /** @type {string[]} */
  const open = []
  let buf = ''
  let i = 0
  while (i < html.length) {
    const ch = html[i]
    if (ch === '<') {
      const end = html.indexOf('>', i)
      if (end === -1) {
        buf += html.slice(i)
        break
      }
      const tag = html.slice(i, end + 1)
      if (tag.startsWith('</span')) {
        open.pop()
      } else if (tag.startsWith('<span')) {
        open.push(tag)
      }
      buf += tag
      i = end + 1
    } else if (ch === '\n') {
      lines.push(buf + '</span>'.repeat(open.length))
      buf = open.join('')
      i++
    } else {
      buf += ch
      i++
    }
  }
  lines.push(buf + '</span>'.repeat(open.length))
  return lines
}

/**
 * @param {CodeLine[]} side
 * @param {object} grammar
 * @param {string} lang
 * @param {'old' | 'new'} which
 */
function highlightSide(side, grammar, lang, which) {
  // The last line ends in a line break too: Prism reads some tokens, such as a YAML key, by
  // what follows them. The split then gives one empty line more.
  const text = side.map(e => `${e.code}\n`).join('')
  /** @type {string[]} */
  let out
  try {
    out = splitHighlightedLines(Prism.highlight(text, grammar, lang))
  } catch {
    return
  }
  if (out.length !== side.length + 1) {
    return
  }
  side.forEach((e, i) => {
    if (e.type === 'ctx' && which !== 'new') {
      return
    }
    e.html = out[i] ?? null
  })
}

/**
 * A hunk holds two versions of the code. Each is rebuilt and highlighted on its own.
 * @param {{ entries: CodeLine[] }} hunk
 * @param {string | undefined} lang
 */
export function highlightHunk(hunk, lang) {
  const grammar = lang && Prism.languages[lang]
  if (!grammar) {
    return
  }
  const oldSide = hunk.entries.filter(e => e.type !== 'add')
  const newSide = hunk.entries.filter(e => e.type !== 'del')
  highlightSide(oldSide, grammar, lang, 'old')
  highlightSide(newSide, grammar, lang, 'new')
}
