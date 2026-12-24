// @ts-check
// What is said in AI Chat, as Markdown, into HTML. The words may come from code the session read, so all
// of them are escaped and the tags written here are the only ones. A link stays as written, address and
// all: its words could name another place than it leads to.

/** @param {unknown} text */
export function esc(text) {
  return String(text).replace(
    /[&<>"']/g,
    c =>
      /** @type {Record<string, string>} */ ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c] ?? c
  )
}

/** Prose with `code` spans, the one bit of markup the tour's own text carries. @param {string} text */
export function inline(text) {
  return esc(text).replace(/`([^`]+)`/g, '<code>$1</code>')
}

/** `path:line` or `path:from-to`. A name with no folder needs a file's ending, since `localhost:80` is none. */
const PLACE =
  /(?<![\w./:@-])([\w.@-]+(?:\/[\w.@()[\]+-]+)+\.\w+|[\w.@-]+\.(?:md|json|ya?ml|toml|lock|txt|[cm]?[jt]sx?|py|rb|go|rs|java|kt|c|h|cpp|cs|php|sh|sql|css|html)):(\d+)(?:-(\d+))?(?!\w)/g

/**
 * Names of places in the code, opening on the forge where there is one.
 * @param {string} text @param {string | null} blobBase @param {(words: string) => string} [keep] what the link becomes
 */
function placed(text, blobBase, keep = words => words) {
  if (blobBase === null) return text
  return text.replace(PLACE, (words, /** @type {string} */ path, from, to) => {
    const parts = path.split('/')
    if (parts.some(p => p === '..' || p === '.')) return words
    // GitLab writes a range without the second L.
    const range = to === undefined ? '' : `-${blobBase.includes('/-/blob/') ? '' : 'L'}${to}`
    return keep(
      `<a href="${esc(blobBase + parts.map(encodeURIComponent).join('/'))}#L${from}${range}">${esc(words)}</a>`
    )
  })
}

/** Stands for a finished piece of HTML while the words around it are styled. */
const HELD = '\uE000'

/** The styles inside a line. @param {string} text @param {string | null} blobBase */
function styled(text, blobBase) {
  /** @type {string[]} */
  const held = []
  const hold = (/** @type {string} */ html) => `${HELD}${held.push(html) - 1}${HELD}`
  const words = text
    .replaceAll(HELD, '')
    .replace(/(`+)([^`](?:.*?[^`])?)\1(?!`)/gs, (_all, _ticks, /** @type {string} */ code) => {
      const said = code.replace(/^ (.+) $/s, '$1')
      const link = placed(said, blobBase)
      // Only a place alone is a link: other code is shown as it is.
      return hold(`<code>${link.startsWith('<a ') && link.endsWith('</a>') ? link : esc(said)}</code>`)
    })
  return esc(placed(words, blobBase, hold))
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/gs, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\w*])/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=[^\s_])([^_]+?)(?<=\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/gs, '<del>$1</del>')
    .replace(new RegExp(`${HELD}(\\d+)${HELD}`, 'g'), (_all, nth) => held[Number(nth)] ?? '')
}

const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/
const HEADING = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE = /^ {0,3}> ?/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/
const COLUMNS = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
/** Nested deeper than this, text is only text. */
const DEEPEST = 8

/** Whether a line ends the paragraph before it. A sentence may begin with a year, so only `1.` starts a list there. @param {string} line */
const begins = line =>
  [FENCE, HEADING, RULE, QUOTE].some(kind => kind.test(line)) || /^\s*(?:[-*+]|1[.)])\s+\S/.test(line)
const blank = (/** @type {string | undefined} */ line) => line !== undefined && line.trim() === ''
const indent = (/** @type {string} */ line) => line.length - line.trimStart().length

/** @param {string} row */
const cells = row =>
  row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map(cell => cell.trim().replaceAll('\\|', '|'))

/** @param {string[]} lines @param {string | null} blobBase @param {number} depth @returns {string} */
function blocks(lines, blobBase, depth) {
  const at = (/** @type {number} */ n) => lines[n] ?? ''
  const within = (/** @type {string[]} */ inner) => blocks(inner, blobBase, depth + 1)
  const table = (/** @type {number} */ n) =>
    at(n).includes('|') && at(n + 1).includes('|') && COLUMNS.test(at(n + 1))
  let html = ''
  let i = 0
  while (i < lines.length) {
    const line = at(i)
    if (blank(line)) {
      i += 1
      continue
    }
    const nests = depth < DEEPEST
    const fence = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      const from = (i += 1)
      const closes = new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}\\s*$`)
      while (i < lines.length && !closes.test(at(i))) i += 1
      html += codeHtml(lines.slice(from, i).join('\n'))
      i += 1
    } else if (HEADING.test(line)) {
      html += `<h4>${styled(HEADING.exec(line)?.[1] ?? '', blobBase)}</h4>`
      i += 1
    } else if (RULE.test(line)) {
      html += '<hr>'
      i += 1
    } else if (nests && QUOTE.test(line)) {
      const inner = []
      while (i < lines.length && QUOTE.test(at(i))) inner.push(at(i++).replace(QUOTE, ''))
      html += `<blockquote>${within(inner)}</blockquote>`
    } else if (table(i)) {
      const heads = cells(line)
      const sides = cells(at(i + 1)).map(c => (/^:.*:$/.test(c) ? 'mid' : c.endsWith(':') ? 'end' : ''))
      const row = (/** @type {'th' | 'td'} */ tag, /** @type {string[]} */ of) =>
        `<tr>${heads.map((_, n) => `<${tag}${sides[n] ? ` class="${sides[n]}"` : ''}>${styled(of[n] ?? '', blobBase)}</${tag}>`).join('')}</tr>`
      let rows = ''
      for (i += 2; at(i).includes('|'); i += 1) rows += row('td', cells(at(i)))
      html += `<div class="table" tabindex="0"><table><thead>${row('th', heads)}</thead><tbody>${rows}</tbody></table></div>`
    } else if (nests && ITEM.test(line)) {
      const [, , mark = ''] = ITEM.exec(line) ?? []
      const ordered = /\d/.test(mark)
      const sibling = (/** @type {string} */ l) =>
        ITEM.test(l) && !RULE.test(l) && /\d/.test(ITEM.exec(l)?.[2] ?? '') === ordered
      let items = ''
      do {
        const [lead = '', margin = '', bullet = ''] = ITEM.exec(at(i)) ?? []
        const width = Math.min(lead.length, margin.length + bullet.length + 4)
        const inner = [at(i).slice(width)]
        for (i += 1; i < lines.length; i += 1) {
          let next = i
          while (blank(lines[next])) next += 1
          const deeper = next < lines.length && indent(at(next)) >= width
          if (next > i && !deeper) break
          // Often a list inside another is set in by less than the words of the item it is in.
          if (deeper || (indent(at(i)) > margin.length && ITEM.test(at(i))))
            inner.push(at(i).slice(Math.min(indent(at(i)), width)))
          else if (begins(at(i)) || ITEM.test(at(i))) break
          else inner.push(at(i).trim())
        }
        items += `<li>${within(inner)
          .replace(/^<p>(.*?)<\/p>/s, '$1')
          .replace(/^\[( |x)\] /i, (_all, done) => (done === ' ' ? '☐ ' : '☑ '))}</li>`
        let next = i
        while (blank(lines[next])) next += 1
        if (sibling(at(next))) i = next
      } while (sibling(at(i)))
      const start = Number.parseInt(mark, 10)
      html += ordered ? `<ol${start === 1 ? '' : ` start="${start}"`}>${items}</ol>` : `<ul>${items}</ul>`
    } else {
      const inner = [line.trim()]
      for (i += 1; i < lines.length && !blank(at(i)) && !begins(at(i)) && !table(i); i += 1)
        inner.push(at(i).trim())
      html += `<p>${styled(inner.join('\n'), blobBase).replaceAll('\n', '<br>')}</p>`
    }
  }
  return html
}

/** Code to copy, with a button that lets long lines run on where there are any. @param {string} code */
function codeHtml(code) {
  const long = code.split('\n').some(line => line.length > 40)
  const wrap = long
    ? '<button type="button" data-act="wrap" class="icon wrap" aria-label="Wrap lines" title="Wrap lines"></button>'
    : ''
  return `<div class="block${long ? ' long' : ''}"><pre tabindex="0">${esc(code)}</pre><div class="tools">${wrap}<button type="button" data-act="copy-code" class="icon copy" aria-label="Copy" title="Copy"></button></div></div>`
}

/**
 * A message as Markdown. A line break in a paragraph is one here too, as people write in a chat.
 * @param {string} text
 * @param {string | null} [blobBase] where the forge shows the files of the commit the message is about
 */
export function rich(text, blobBase = null) {
  return blocks(text.replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n'), blobBase, 0)
}
