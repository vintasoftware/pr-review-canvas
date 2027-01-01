// @ts-check
// Markdown for every AI-written or GitHub-written text: marked (GFM, raw HTML off) →
// DOMPurify with an allowlist → headings demoted → path:line linkify. Returns an HTML string that
// is safe to assign to innerHTML.
import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { diagramPlaceholderHtml } from './diagram.js'
import { codeWrapped } from './commands.js'
import { esc } from './dom.js'
import { decodeHash, linkLabel, parseLink } from './links.js'
import { splitMermaid } from './mermaid-fences.js'

const ALLOWED_TAGS = [
  'p',
  'br',
  'em',
  'strong',
  'code',
  'pre',
  'ul',
  'ol',
  'li',
  'a',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  // h1 and h2 pass the sanitizer only so demoteHeadings can turn them into h3 and h4.
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'del',
  'input',
  'img',
  'details',
  'summary',
  'kbd',
  'sup',
  'sub',
]
// `type`, `checked`, and `disabled` are for GFM task-list checkboxes. No `class`: model text must
// not be able to style itself as a command.
const ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'type', 'checked', 'disabled', 'open']
const ALLOWED_URI = /^(?:https?:|#)/i

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    // Raw HTML in the source renders as text, never as markup.
    html(token) {
      return esc(token.text)
    },
  },
})

const githubMarked = new Marked({ gfm: true, breaks: false })

/** Model text never outranks the page's own headings: h1→h3, h2→h4, h3→h5, h4-h6→h6. */
const DEMOTE = { H1: 'h3', H2: 'h4', H3: 'h5', H4: 'h6', H5: 'h6', H6: 'h6' }

/**
 * @param {HTMLElement} root
 */
function demoteHeadings(root) {
  for (const el of Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6'))) {
    const tag = DEMOTE[/** @type {keyof typeof DEMOTE} */ (el.tagName)]
    const next = document.createElement(tag)
    while (el.firstChild) {
      next.append(el.firstChild)
    }
    el.replaceWith(next)
  }
}

/**
 * Turns `path/to/file.ts:12` and `path/to/file.ts:12-20` in text nodes into canvas links, but
 * only for paths that are in the diff.
 * @param {HTMLElement} root
 * @param {ReadonlySet<string>} paths
 */
function linkifyPaths(root, paths) {
  if (paths.size === 0) {
    return
  }
  const re = /((?:[\p{L}\p{M}\p{N}_@.-]+\/)+[\p{L}\p{M}\p{N}_@.-]+\.[\w-]+):(\d+)(?:-(\d+))?/gu
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  /** @type {Text[]} */
  const texts = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement
    if (parent && !parent.closest('a,code,pre')) {
      texts.push(/** @type {Text} */ (n))
    }
  }
  for (const node of texts) {
    const text = node.data
    let last = 0
    /** @type {Node[]} */
    const out = []
    for (const m of text.matchAll(re)) {
      const path = m[1] ?? ''
      if (!paths.has(path) || m.index === undefined) {
        continue
      }
      out.push(document.createTextNode(text.slice(last, m.index)))
      const a = document.createElement('a')
      const range = m[3] ? `${m[2]}-${m[3]}` : m[2]
      a.href = `#line:${path}:${range}`
      a.className = 'loc'
      a.textContent = m[0]
      out.push(a)
      last = m.index + m[0].length
    }
    if (out.length === 0) {
      continue
    }
    out.push(document.createTextNode(text.slice(last)))
    node.replaceWith(...out)
  }
}

/**
 * Canvas links get `.loc` and a label when empty; http(s) links open in a new tab.
 * @param {HTMLElement} root
 */
function decorateLinks(root) {
  for (const a of Array.from(root.querySelectorAll('a'))) {
    const href = a.getAttribute('href') ?? ''
    // The Markdown renderer encodes the address; the label shows the name.
    const link = parseLink(decodeHash(href))
    if (link) {
      a.classList.add('loc')
      a.setAttribute('data-link', href)
      if (a.textContent === '' || a.textContent === href) {
        a.textContent = linkLabel(link)
      }
    } else if (/^https?:/i.test(href)) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    }
  }
}

/**
 * Every code block gets a wrap command and a copy command, added after the sanitizer so the buttons
 * are the page's markup and never the text's. The copy command copies the block as written:
 * linkifyPaths skips `pre`, so the text in the DOM is the source text. The wrap command changes
 * only how its block shows; it is drawn pressed when the reader wrapped a block with this code, and
 * wireWrapCommands toggles it.
 * @param {HTMLElement} root
 */
function addCodeBlockCommands(root) {
  for (const pre of Array.from(root.querySelectorAll('pre'))) {
    const block = document.createElement('div')
    block.className = 'codeblock'
    const cmds = document.createElement('div')
    cmds.className = 'cmds'
    const wrap = document.createElement('button')
    wrap.className = 'cmd'
    wrap.type = 'button'
    wrap.title = 'Wrap lines'
    wrap.setAttribute('aria-label', 'Wrap lines')
    wrap.setAttribute('aria-pressed', String(codeWrapped(pre.textContent ?? '')))
    wrap.setAttribute('data-wrap', '')
    wrap.textContent = 'wrap'
    const copy = document.createElement('button')
    copy.className = 'cmd'
    copy.type = 'button'
    copy.title = 'Copy'
    copy.setAttribute('data-copy', pre.textContent ?? '')
    copy.textContent = 'copy'
    cmds.append(wrap, copy)
    pre.replaceWith(block)
    block.append(pre, cmds)
  }
}

/**
 * GitHub images can require a signed-in browser session. Link to them so the browser
 * can open them on their own origin, where that session is available.
 * @param {HTMLImageElement} img
 * @param {string} src
 */
function linkGitHubImage(img, src) {
  const link = document.createElement('a')
  link.href = src
  const alt = img.alt.trim()
  link.textContent = alt ? `View image on GitHub: ${alt}` : 'View image on GitHub'
  if (img.title) link.title = img.title
  const enclosingLink = img.closest('a')
  if (enclosingLink) {
    // Keep the original destination without creating nested links.
    img.replaceWith(document.createTextNode(alt || 'Image'))
    enclosingLink.after(document.createTextNode(' '), link)
  } else {
    img.replaceWith(link)
  }
}

/**
 * One markdown text, without mermaid blocks.
 * @param {string} src markdown
 * @param {{ paths?: ReadonlySet<string>, github?: boolean }} opts
 * @returns {string} sanitized HTML
 */
function renderProse(src, opts) {
  const raw = (opts.github ? githubMarked : marked).parse(src, { async: false })
  // marked's renderer escapes raw HTML, and the sanitizer is still the boundary: nothing from
  // `raw` reaches a DOM tree before DOMPurify has parsed and filtered it. The tree is built in an
  // inert document, where an `<img>` loads nothing: in the page's own document it would start
  // loading as soon as it has a `src`, so an image below that only becomes a link is not fetched.
  const root = document.implementation.createHTMLDocument('').body
  root.innerHTML = DOMPurify.sanitize(raw, {
    ALLOWED_TAGS,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'form'],
    ALLOWED_ATTR,
    // Forge text may hold raw HTML, and the page's commands are any element with `data-act`.
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: ALLOWED_URI,
    KEEP_CONTENT: true,
  })
  for (const element of root.querySelectorAll('*')) {
    if (!ALLOWED_TAGS.includes(element.tagName.toLowerCase())) element.remove()
  }
  for (const img of root.querySelectorAll('img')) {
    const imageSrc = img.getAttribute('src') ?? ''
    if (!/^https:\/\//i.test(imageSrc)) {
      img.remove()
    } else if (
      /^https:\/\/(?:github\.com|(?:[a-z0-9-]+\.)*githubusercontent\.com)(?::443)?\//i.test(imageSrc)
    ) {
      linkGitHubImage(img, imageSrc)
    } else {
      img.loading = 'lazy'
      img.referrerPolicy = 'no-referrer'
    }
  }
  for (const input of root.querySelectorAll('input')) {
    input.type = 'checkbox'
    input.disabled = true
  }
  demoteHeadings(root)
  linkifyPaths(root, opts.paths ?? new Set())
  decorateLinks(root)
  addCodeBlockCommands(root)
  return root.innerHTML
}

/**
 * The link reference definitions of a text, written out again as markdown. Marked reads them, so
 * a definition shown inside a code block is an example and a definition written over two lines is
 * still one definition. The title is dropped, since the sanitizer allows no `title` attribute.
 * @param {string} src markdown
 * @returns {string}
 */
function linkDefinitions(src) {
  return writeDefinitions(marked.lexer(src).links)
}

/**
 * @param {import('marked').Links} links
 * @returns {string}
 */
function writeDefinitions(links) {
  // The destination is already parsed, so the characters marked reads in one are written back
  // escaped: it parses this text a second time and must arrive at the same destination.
  return Object.entries(links)
    .map(([label, def]) => `[${label}]: <${def.href.replace(/[\\<>]/g, ch => `\\${ch}`)}>`)
    .join('\n')
}

/**
 * A Markdown file cut into its top-level blocks (a heading, a paragraph, a list, a table, a code
 * block), each as its source text, so two versions of the file can be compared block by block.
 * Blank lines and link reference definitions are no blocks: they render nothing. `defs` holds the
 * file's definitions written out again, to render each block with.
 * @param {string} src markdown
 * @returns {{ blocks: string[], defs: string }}
 */
export function markdownBlocks(src) {
  const tokens = githubMarked.lexer(src)
  return {
    blocks: tokens.filter(t => t.type !== 'space' && t.type !== 'def').map(t => t.raw.replace(/\n+$/, '')),
    defs: writeDefinitions(tokens.links),
  }
}

/** What a title keeps of its Markdown: it is one line, and it often sits inside a link. */
const TITLE_TAGS = ['code', 'strong', 'em', 'del']

/**
 * Each title's HTML and words, parsed once: the rail, the cards and the chat draw the same titles
 * again on every state change, as `diffstat.js` keeps its counts for the same reason. A canvas
 * has a few dozen titles, so the map stays small.
 * @type {Map<string, { html: string, text: string }>}
 */
const titles = new Map()

/** @param {string} src markdown */
function titleForms(src) {
  const known = titles.get(src)
  if (known !== undefined) {
    return known
  }
  const box = document.createElement('div')
  box.append(
    DOMPurify.sanitize(marked.parseInline(src, { async: false }), {
      ALLOWED_TAGS: TITLE_TAGS,
      ALLOWED_ATTR: [],
      KEEP_CONTENT: true,
      RETURN_DOM_FRAGMENT: true,
    })
  )
  // As in renderProse, the tag list is enforced again after the sanitizer: an element outside it
  // gives way to its text, so an image's leaves nothing.
  for (const element of box.querySelectorAll('*')) {
    if (TITLE_TAGS.includes(element.tagName.toLowerCase())) {
      for (const name of element.getAttributeNames()) element.removeAttribute(name)
    } else {
      element.replaceWith(...element.childNodes)
    }
  }
  const forms = { html: box.innerHTML, text: box.textContent ?? '' }
  titles.set(src, forms)
  return forms
}

/**
 * A layer's or a point's title as one line of sanitized HTML: code, bold, italics and
 * strikethrough. A title sits inside a link in the rail and the stop bar, so a link in it shows
 * as its text.
 * @param {string} src markdown
 * @returns {string} sanitized HTML
 */
export function titleHtml(src) {
  return titleForms(src).html
}

/**
 * A title's words without its Markdown, for an accessible name, a tooltip, or the chat's labels.
 * The words are text, not HTML: a caller writes them as text or escapes them.
 * @param {string} src markdown
 */
export function titleText(src) {
  return titleForms(src).text
}

/**
 * Markdown as sanitized HTML. Two fields draw diagrams, the PR summary and a layer rationale, and
 * they ask for it with `diagrams`; so does the rendered view of a Markdown file in the diff, which
 * shows the file as GitHub would. Everywhere else a ```mermaid fence stays a code block: a PR
 * description and a GitHub comment are text from anyone, and the validator counts and measures
 * diagrams only in the two fields the model writes them in.
 * @param {string} src markdown
 * @param {{ paths?: ReadonlySet<string>, diagrams?: boolean, github?: boolean }} [opts] `paths` linkifies `path:line`
 * @returns {string} sanitized HTML
 */
export function renderMarkdown(src, opts = {}) {
  if (opts.diagrams !== true) {
    return renderProse(src, opts)
  }
  const segments = splitMermaid(src)
  // Each piece of prose is parsed on its own, so the link definitions of the whole text are
  // repeated in front of every piece: `[label]: target` written after a drawing still resolves a
  // `[label]` written before it. A definition renders nothing, so repeating one shows nothing.
  const defs = linkDefinitions(src)
  return segments
    .map(segment =>
      segment.type === 'mermaid'
        ? diagramPlaceholderHtml(segment.text)
        : renderProse(defs === '' ? segment.text : `${defs}\n\n${segment.text}`, opts)
    )
    .join('')
}
