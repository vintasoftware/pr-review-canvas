// @ts-check
// The rendered view of a Markdown file, beside its source diff, as a GitHub pull request offers it:
// the file rendered whole, with the blocks the change added and removed marked. A file card
// switches between the two from a pair of icon buttons in its header. The source diff stays in the card, hidden, so the
// comments, points and folds drawn on it, and the links into it, still work: a link into the code
// switches the card back to source.
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
import { diffArrays } from 'diff'
import { runControl } from './commands.js'
import { renderDiagrams } from './diagram.js'
import { esc } from './dom.js'
import { markdownBlocks, renderMarkdown } from './markdown.js'

/**
 * Reads one side of a changed file whole, as the server serves it for the diff on screen.
 * @typedef {(path: string, side: 'new' | 'old') => Promise<string>} ReadFile
 */
/** @typedef {'source' | 'rendered'} CardView */

const MARKDOWN_PATH = /\.(?:md|markdown)$/i

/**
 * Whether a file has a rendered view: Markdown, not MDX, whose JSX would render as text.
 * @param {Pick<FileEntry, 'path'>} entry
 */
export function hasRenderedView(entry) {
  return MARKDOWN_PATH.test(entry.path)
}

/**
 * The rendered file as sanitized HTML: the blocks of both versions in the order a reader meets
 * them, unchanged blocks once and a removed block where it stood, before what replaced it. A
 * removed block renders with the old file's link definitions, every other block with the new
 * file's. Raw HTML goes through the sanitizer as in a pull request description, and a ```mermaid
 * fence becomes a diagram for `renderDiagrams`, as GitHub draws it in a file.
 * @param {string} oldSrc the file at the merge base, empty for an added file
 * @param {string} newSrc the file at the head, empty for a deleted file
 * @returns {string}
 */
export function richDiffHtml(oldSrc, newSrc) {
  const before = markdownBlocks(oldSrc)
  const after = markdownBlocks(newSrc)
  const parts = diffArrays(before.blocks, after.blocks)
  const hint = parts.some(p => p.added || p.removed)
    ? 'Comments, attention points and folds are on the source view.'
    : 'No block renders differently: the change is in blank lines, spacing, or link definitions. The source view shows it.'
  const body = parts
    .flatMap(part => {
      const defs = part.removed ? before.defs : after.defs
      const open = part.added
        ? '<div class="rich-block add" role="group" aria-label="Added">'
        : part.removed
          ? '<div class="rich-block del" role="group" aria-label="Removed">'
          : '<div class="rich-block">'
      return part.value.map(
        block => `${open}${renderMarkdown(`${defs}\n\n${block}`, { github: true, diagrams: true })}</div>`
      )
    })
    .join('')
  return `<p class="rich-hint">${esc(hint)}</p><div class="rich-diff prose">${body}</div>`
}

// Octicons `code-16` and `file-16`, drawn in the text color of their button.
const CODE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="m11.28 3.22 4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734L13.94 8l-3.72-3.72a.749.749 0 0 1 .326-1.275.749.749 0 0 1 .734.215Zm-6.56 0a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L2.06 8l3.72 3.72a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L.47 8.53a.75.75 0 0 1 0-1.06Z"/></svg>'
const FILE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z"/></svg>'

/** What each button of the switch shows, and its name for a screen reader and the tooltip. */
const VIEWS = /** @type {const} */ ([
  { view: 'source', icon: CODE_ICON, label: 'Show the source diff' },
  { view: 'rendered', icon: FILE_ICON, label: 'Show the rendered file' },
])

/**
 * The switch in the header of a card that has a rendered view: a code icon for the source diff
 * and a document icon for the rendered file, as GitHub draws it. The view on screen is pressed: a
 * card is drawn on source.
 */
export function viewSwitchHtml() {
  const buttons = VIEWS.map(
    v =>
      `<button class="view-btn" type="button" data-act="rich-diff" data-view="${v.view}" aria-pressed="${v.view === 'source'}" aria-label="${v.label}" title="${v.label}">${v.icon}</button>`
  ).join('')
  return `<span class="view-switch" role="group" aria-label="File view">${buttons}</span>`
}

/**
 * Shows one view of a card and presses its button. Nothing is fetched, so a link into the code
 * puts the card back on source before the scroll that follows.
 * @param {HTMLElement} card the <article class="file">
 * @param {CardView} view
 */
export function showView(card, view) {
  const source = card.querySelector('.diff-host')
  const rendered = card.querySelector('.rich-host')
  if (source instanceof HTMLElement) source.hidden = view === 'rendered'
  if (rendered instanceof HTMLElement) rendered.hidden = view === 'source'
  for (const button of card.querySelectorAll('.file-h [data-act="rich-diff"]')) {
    button.setAttribute('aria-pressed', String(button.getAttribute('data-view') === view))
  }
}

/**
 * Builds the rendered view of a card once, reading both versions of its file.
 * @param {HTMLElement} card
 * @param {FileEntry} entry
 * @param {ReadFile} readFile
 * @returns {Promise<HTMLElement | null>} the new view, or null when the card already had one
 */
async function ensureRendered(card, entry, readFile) {
  if (card.querySelector('.rich-host') !== null) {
    return null
  }
  const [oldSrc, newSrc] = await Promise.all([
    entry.status === 'added' ? '' : readFile(entry.oldPath ?? entry.path, 'old'),
    entry.status === 'deleted' ? '' : readFile(entry.path, 'new'),
  ])
  const host = document.createElement('div')
  host.className = 'rich-host'
  host.hidden = true
  host.innerHTML = richDiffHtml(oldSrc, newSrc)
  card.querySelector('.diff-host')?.after(host)
  return host
}

/**
 * A press on the switch: shows the view its button names, reading the file the first time the
 * rendered view is asked for. A failed read leaves the card on source, with the reason beside the
 * switch. The diagrams of a new view are drawn once it shows; the page's own watch redraws them
 * when the theme flips, and opens and closes them, as it does for every diagram under it.
 * @param {HTMLElement} button
 * @param {{ files: ReadonlyArray<FileEntry>, readFile?: ReadFile, diagrams?: import('./diagram.js').RenderOptions } | null} ctx
 */
export async function switchCardView(button, ctx) {
  const card = button.closest('article.file')
  if (!(card instanceof HTMLElement)) {
    return
  }
  if (button.getAttribute('data-view') !== 'rendered') {
    showView(card, 'source')
    return
  }
  const key = card.getAttribute('data-key')
  const entry = ctx?.files.find(f => f.key === key)
  const readFile = ctx?.readFile
  if (entry === undefined || readFile === undefined || !(button instanceof HTMLButtonElement)) {
    return
  }
  // runControl keeps the icon, where runCommand would write a label over it; the button is held
  // off by hand so a second press waits for the first read.
  button.disabled = true
  const built = await runControl(button, () => ensureRendered(card, entry, readFile))
  button.disabled = false
  if (built === undefined) {
    return
  }
  showView(card, 'rendered')
  if (built !== null) await renderDiagrams(built, ctx?.diagrams)
}
