// @ts-check
// The rendered view of a Markdown file, beside its source diff, as a GitHub pull request offers it:
// the file rendered whole, with the blocks the change added and removed marked. A file card
// switches between the two from its header. The source diff stays in the card, hidden, so the
// comments, points and folds drawn on it, and the links into it, still work: a link into the code
// switches the card back to source.
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
import { diffArrays } from 'diff'
import { runCommand } from './commands.js'
import { renderDiagrams } from './diagram.js'
import { esc } from './dom.js'
import { markdownBlocks, renderMarkdownBlock } from './markdown.js'

/**
 * Reads one side of a changed file whole, as the server serves it for the diff on screen.
 * @typedef {(path: string, side: 'new' | 'old') => Promise<string>} ReadFile
 */
/** @typedef {'source' | 'rendered'} CardView */
/** @typedef {{ kind: 'same' | 'add' | 'del', block: string }} RichBlock */

const MARKDOWN_PATH = /\.(?:md|markdown)$/i

/**
 * Whether a file has a rendered view: Markdown, not MDX, whose JSX would render as text.
 * @param {Pick<FileEntry, 'path' | 'status'>} entry
 */
export function hasRenderedView(entry) {
  return entry.status !== 'binary' && MARKDOWN_PATH.test(entry.path)
}

/**
 * The blocks of both versions in the order a reader meets them: unchanged blocks once, a removed
 * block where it stood, before what replaced it.
 * @param {string} oldSrc the file at the merge base, empty for an added file
 * @param {string} newSrc the file at the head, empty for a deleted file
 * @returns {{ blocks: RichBlock[], oldDefs: string, newDefs: string }}
 */
export function blockDiff(oldSrc, newSrc) {
  const before = markdownBlocks(oldSrc)
  const after = markdownBlocks(newSrc)
  /** @type {RichBlock[]} */
  const blocks = []
  for (const part of diffArrays(before.blocks, after.blocks)) {
    const kind = part.added ? 'add' : part.removed ? 'del' : 'same'
    for (const block of part.value) blocks.push({ kind, block })
  }
  return { blocks, oldDefs: before.defs, newDefs: after.defs }
}

const BLOCK_LABEL = { add: 'Added', del: 'Removed' }

/**
 * The rendered file as sanitized HTML. A removed block renders with the old file's link
 * definitions, every other block with the new file's.
 * @param {string} oldSrc
 * @param {string} newSrc
 * @returns {string}
 */
export function richDiffHtml(oldSrc, newSrc) {
  const { blocks, oldDefs, newDefs } = blockDiff(oldSrc, newSrc)
  const changed = blocks.some(b => b.kind !== 'same')
  const hint = changed
    ? 'Comments, attention points and folds are on the source view.'
    : 'No block renders differently: the change is in blank lines, spacing, or link definitions. The source view shows it.'
  const body = blocks
    .map(b => {
      const html = renderMarkdownBlock(b.block, b.kind === 'del' ? oldDefs : newDefs)
      return b.kind === 'same'
        ? `<div class="rich-block">${html}</div>`
        : `<div class="rich-block ${b.kind}" role="group" aria-label="${BLOCK_LABEL[b.kind]}">${html}</div>`
    })
    .join('')
  return `<p class="rich-hint">${esc(hint)}</p><div class="rich-diff prose">${body}</div>`
}

/**
 * The header command of a card that has a rendered view; it names the view on screen.
 * @param {CardView} view
 */
export function viewToggleHtml(view = 'source') {
  return `<button class="cmd" type="button" data-act="rich-diff" data-view="${view}" title="${esc(toggleTitle(view))}">${toggleLabel(view)}</button>`
}

/** @param {CardView} view */
const toggleLabel = view => `view: ${view}`

/** @param {CardView} view */
const toggleTitle = view =>
  view === 'source'
    ? 'Showing the source diff. Switch to the rendered file'
    : 'Showing the rendered file. Switch to the source diff'

/**
 * @param {HTMLElement} card the <article class="file">
 * @returns {CardView}
 */
export function cardView(card) {
  return card.getAttribute('data-view') === 'rendered' ? 'rendered' : 'source'
}

/**
 * @param {HTMLElement} card
 * @param {CardView} view
 */
function showView(card, view) {
  const source = card.querySelector('.diff-host')
  const rendered = card.querySelector('.rich-host')
  if (source instanceof HTMLElement) source.hidden = view === 'rendered'
  if (rendered instanceof HTMLElement) rendered.hidden = view === 'source'
  card.setAttribute('data-view', view)
  const button = card.querySelector('.file-h [data-act="rich-diff"]')
  if (button instanceof HTMLElement) {
    button.textContent = toggleLabel(view)
    button.title = toggleTitle(view)
    button.setAttribute('data-view', view)
  }
}

/**
 * Puts the card back on its source diff, as a link into its code needs. Nothing is fetched, so it
 * runs before the scroll that follows.
 * @param {HTMLElement} card
 */
export function showSource(card) {
  if (cardView(card) === 'rendered') showView(card, 'source')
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
 * The header command: switches the card to the other view, reading the file the first time. A
 * failed read leaves the card on source, with the reason beside the command. The diagrams of a new
 * view are drawn once it shows; the page's own watch redraws them when the theme flips, and opens
 * and closes them, as it does for every diagram under it.
 * @param {HTMLElement} button
 * @param {{ files: ReadonlyArray<FileEntry>, readFile?: ReadFile, diagrams?: import('./diagram.js').RenderOptions } | null} ctx
 */
export async function switchCardView(button, ctx) {
  const card = button.closest('article.file')
  if (!(card instanceof HTMLElement)) {
    return
  }
  if (cardView(card) === 'rendered') {
    showView(card, 'source')
    return
  }
  const key = card.getAttribute('data-key')
  const entry = ctx?.files.find(f => f.key === key)
  const readFile = ctx?.readFile
  if (entry === undefined || readFile === undefined) {
    return
  }
  const built = await runCommand(button, async () => ensureRendered(card, entry, readFile), {
    pendingLabel: 'view: loading…',
  })
  if (built === undefined) {
    return
  }
  showView(card, 'rendered')
  if (built !== null) await renderDiagrams(built, ctx?.diagrams)
}
