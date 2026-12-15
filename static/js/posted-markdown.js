// @ts-check
// Canvas text posted under the reader's login: what the forge would act on but the card does not
// show goes into code spans, so it reads as written and does nothing. Shared by the page and the
// server, so it imports nothing.

// Code, where the forge reads no mention or link: a fenced block, from its opening fence to a
// closing fence of the same kind or to the end, or a code span within one paragraph.
const CODE = new RegExp(
  [
    /^ {0,3}(?<fence>`{3,}(?=[^`\n]*$)|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n {0,3}\k<fence>[^\n]*(?=\n|$)|(?![\s\S]))|(?![\s\S]))/
      .source,
    /(?<!`)(?<ticks>`+)(?!`)(?:[^\n]|\n(?![^\S\n]*\n))*?[^`]\k<ticks>(?!`)/.source,
  ].join('|'),
  'gm'
)
// A mention, as GitHub reads one: `@`, then a login, and a team after `/`. A letter or digit before
// it, as in an email address, makes it no mention, nor does a name that goes on after it, as in
// `@my_decorator` and `@app.route`. An `_` around it can be emphasis, which GitHub parses first. A
// backslash before it is dropped, since GitHub reads `\@name` as a mention too.
const MENTION =
  /(^|[^A-Za-z0-9`\\])\\?(@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/[\w-]+)?)(?![A-Za-z0-9-]|_+[A-Za-z0-9]|\.[A-Za-z0-9_])/g
// An inline link or image: its text, then its address with an optional title.
const LINK = /!?\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g

/**
 * `text` as one code span, with a fence longer than any backtick run inside it.
 * @param {string} text
 */
function codeSpan(text) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(run => run[0].length))
  const fence = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

/**
 * `markdown` with `change` applied to its prose only; its code is copied as written.
 * @param {string} markdown
 * @param {(prose: string) => string} change
 */
export function outsideCode(markdown, change) {
  let out = ''
  let last = 0
  for (const code of markdown.matchAll(CODE)) {
    out += change(markdown.slice(last, code.index)) + code[0]
    last = code.index + code[0].length
  }
  return out + change(markdown.slice(last))
}

/**
 * Canvas Markdown whose links the card shows, as a point's body: mentions notify no one.
 * @param {string} markdown
 */
export function postedBody(markdown) {
  return outsideCode(markdown, prose =>
    prose.replace(MENTION, (_, before, mention) => before + codeSpan(mention))
  )
}

/**
 * A file path, as one code span when a folder of it reads as a mention (`packages/@acme/ui`).
 * @param {string} path
 */
export function postedPath(path) {
  return postedBody(path) === path ? path : codeSpan(path)
}

/**
 * A canvas title, which the card draws without its links: a link shows its address, and mentions
 * notify no one.
 * @param {string} title
 */
export function postedTitle(title) {
  return postedBody(
    outsideCode(title, prose => prose.replace(LINK, (_, text, address) => `${text} (${codeSpan(address)})`))
  )
}
