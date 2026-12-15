// @ts-check
// Canvas text posted under the reader's login. The pull request's author writes it, so it may be
// built to notify someone, or to hide a link, in the reader's name. Nothing here guesses how GitHub
// will read ambiguous Markdown: only code and links it can read one way are kept, and every other
// character that could open code, HTML, or a link is escaped. Shared by the page and the server, so
// it imports nothing.

// A fenced block that starts at the margin, where no list or quote can end it early, up to its
// closing fence or the end.
const FENCE =
  /(?<![^\n])(?<fence>(?<mark>[`~])\k<mark>{2,})(?!\k<mark>)(?!(?<=`)[^\n]*`)(?<info>[^\n]*)(?<lines>(?:\n(?! {0,3}\k<fence>\k<mark>*[ \t]*(?![^\n]))[^\n]*)*(?:\n[^\n]*)?)/
// A fence's info that names no math, not even through an escape: GitHub reads mentions in math.
const PLAIN_INFO = /^(?!\s*math)[^&\\]*$/i
// A code span on one line. A table splits its cells at `|` inside one too, so there it holds none.
const SPAN = /(?<ticks>`+)(?!`)[^\n]+?(?<!`)\k<ticks>(?!`)/
const CELL_SPAN = /(?<ticks>`+)(?!`)[^\n|]+?(?<!`)\k<ticks>(?!`)/
// What the line under a table's header always has, when the table has a second cell.
const TABLE = /-:?\s*\|/
// An inline link or image with nothing in it that could end it early.
const LINK = /!?\[(?!\^)(?<label>(?:[^[\]\\`<|\n]|`[^`|\n]+`)*)\]\((?<address>[\w!#$%&'*+,./:;=?@~-]+)\)/
// A bare address. One that holds a mention goes into a code span whole, so it can still be copied.
const URL = /(?<url>https?:\/\/[^\s()<>[\]\\`|"]+)/
// `@`, or a character reference to it, then a name, and a team after `/`. The whole of a longer
// name counts, as in `@app.route`. A name spelled with character references starts with `&`.
const MENTION =
  /\\?(?:@|&#0*64;|&#x0*40;|&commat;)(?<name>[a-z0-9](?:[\w.-]*[a-z0-9])?(?:\/[\w.-]*[a-z0-9])?|(?=&))/
const HAS_MENTION = new RegExp(MENTION, 'i')
// A `$` against code, which GitHub reads as inline math, mentions included. A space after it ends that.
const MATH = /\\?\$(?=[`@&\\[!]|https?:)/
const ESCAPED = /\\[^\n]/

/** @param {RegExp[]} tokens */
const anyOf = tokens => new RegExp(tokens.map(token => token.source).join('|'), 'gi')
const TEXT = [LINK, URL, MENTION, MATH, ESCAPED]
const BODY = anyOf([FENCE, SPAN, ...TEXT, /`+|<|\](?=\()/])
const TABLE_BODY = anyOf([FENCE, CELL_SPAN, ...TEXT, /`+|<|\](?=\()/])
const TITLE = anyOf([SPAN, ...TEXT, /`+|[\\<>[\]#|]/])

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
 * One token of `quiet`, as it is posted.
 * @param {string} token
 * @param {Record<string, string | undefined>} groups
 * @param {RegExp} tokens
 */
function quietToken(token, { fence, info = '', lines, ticks, label = '', address, url, name }, tokens) {
  if (fence !== undefined) return `${fence}${PLAIN_INFO.test(info) ? info : ''}${lines}`
  if (name !== undefined) return codeSpan(`@${name}`)
  if (url !== undefined) return HAS_MENTION.test(url) ? codeSpan(url) : url
  if (address !== undefined) {
    const words = quiet(label, TITLE)
    if (tokens === TITLE) return `${words} (${codeSpan(address)})`
    return `${token.startsWith('!') ? '!' : ''}[${words}](${address})`
  }
  if (token.endsWith('$')) return `${token} `
  return ticks !== undefined || /^\\./.test(token) ? token : token.replace(/./g, '\\$&')
}

/**
 * @param {string} text
 * @param {RegExp} tokens
 * @returns {string}
 */
function quiet(text, tokens) {
  let posted = ''
  let end = 0
  for (const match of text.matchAll(tokens)) {
    const groups = match.groups ?? {}
    posted += text.slice(end, match.index)
    // GitHub reads no mention after a letter or digit, as in an email address.
    const inWord = groups['name'] !== undefined && /[a-z0-9]$/i.test(posted)
    const token = inWord ? match[0] : quietToken(match[0], groups, tokens)
    // Backticks that touch read as one longer run, which would open the code on both sides of them.
    posted += posted.endsWith('`') && token.startsWith('`') ? ` ${token}` : token
    end = match.index + match[0].length
  }
  return posted + text.slice(end)
}

/**
 * A point's body: mentions notify no one. Its links stay, since the card shows them as links. A
 * body with nothing that could spell an `@` is posted as written.
 * @param {string} markdown
 */
export function postedBody(markdown) {
  if (!/@|&#|&commat;/i.test(markdown)) return markdown
  return quiet(markdown.replace(/\r\n?/g, '\n'), TABLE.test(markdown) ? TABLE_BODY : BODY)
}

/**
 * A file path, as one code span when it has a character that Markdown or a mention could use, as
 * in `packages/@acme/ui`.
 * @param {string} path
 */
export function postedPath(path) {
  return /[^\w ./:-]/.test(path) ? codeSpan(path.replace(/\s+/g, ' ')) : path
}

/**
 * A canvas title on one line, with its code and emphasis: mentions notify no one, and a link, which
 * the card draws as its text alone, shows its address. What would open a heading, a table cell, or
 * raw HTML is escaped.
 * @param {string} title
 */
export function postedTitle(title) {
  return quiet(title.replace(/\s+/g, ' ').trim(), TITLE)
}
