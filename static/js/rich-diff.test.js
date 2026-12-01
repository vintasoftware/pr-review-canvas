// @ts-check
// @vitest-environment happy-dom
import { DIRECTIVE_NOTE, resetMermaid } from './diagram.js'
import { renderFileCard, wireCardReveal } from './layers.js'
import {
  blockDiff,
  cardView,
  hasRenderedView,
  richDiffHtml,
  showSource,
  switchCardView,
  viewToggleHtml,
} from './rich-diff.js'

/** @typedef {import('./contract-types.js').FileEntry} FileEntry */

const OLD = [
  '# Guide',
  '',
  'Install it with npm.',
  '',
  '- one',
  '- two',
  '',
  'See [the docs][d].',
  '',
  '[d]: https://old.example/',
].join('\n')
const NEW = [
  '# Guide',
  '',
  'Install it with pnpm.',
  '',
  '- one',
  '- two',
  '',
  'See [the docs][d].',
  '',
  '[d]: https://new.example/',
].join('\n')

/**
 * @param {Partial<FileEntry>} over
 * @returns {FileEntry}
 */
function entry(over = {}) {
  return {
    path: 'docs/guide.md',
    key: 'docs_guide_md',
    status: 'modified',
    additions: 1,
    deletions: 1,
    hunks: [],
    ...over,
  }
}

/** A file card as the page draws it, with a source diff in its host. @param {FileEntry} file */
function card(file) {
  const layer = /** @type {import('./contract-types.js').Layer} */ (
    /** @type {unknown} */ ({ id: 'l1', key: 'l1' })
  )
  document.body.innerHTML = renderFileCard(
    { path: file.path, hunks: [], isTest: false, annotations: [] },
    file,
    layer,
    { hunkIndex: new Map(), paths: new Set(), firstCardFor: new Set() }
  )
  const host = document.querySelector('.diff-host')
  if (host === null) throw new Error('no diff host')
  host.innerHTML = '<table class="diff"><tr id="row-1"><td>line</td></tr></table>'
  return /** @type {HTMLElement} */ (document.querySelector('article.file'))
}

const toggle = () => /** @type {HTMLButtonElement} */ (document.querySelector('[data-act="rich-diff"]'))

describe('which files have a rendered view', () => {
  it('offers Markdown, not MDX, code, or a binary file', () => {
    expect(hasRenderedView({ path: 'README.md', status: 'modified' })).toBe(true)
    expect(hasRenderedView({ path: 'docs/Notes.MARKDOWN', status: 'added' })).toBe(true)
    expect(hasRenderedView({ path: 'page.mdx', status: 'modified' })).toBe(false)
    expect(hasRenderedView({ path: 'src/app.ts', status: 'modified' })).toBe(false)
    expect(hasRenderedView({ path: 'logo.md', status: 'binary' })).toBe(false)
  })

  it('puts the command on a Markdown card only', () => {
    card(entry())
    expect(toggle().textContent).toBe('view: source')
    card(entry({ path: 'src/app.ts', key: 'src_app_ts' }))
    expect(document.querySelector('[data-act="rich-diff"]')).toBeNull()
  })
})

describe('blockDiff', () => {
  it('keeps unchanged blocks once and puts a removed block before what replaced it', () => {
    const { blocks, oldDefs, newDefs } = blockDiff(OLD, NEW)
    expect(blocks).toEqual([
      { kind: 'same', block: '# Guide' },
      { kind: 'del', block: 'Install it with npm.' },
      { kind: 'add', block: 'Install it with pnpm.' },
      { kind: 'same', block: '- one\n- two' },
      { kind: 'same', block: 'See [the docs][d].' },
    ])
    expect(oldDefs).toBe('[d]: <https://old.example/>')
    expect(newDefs).toBe('[d]: <https://new.example/>')
  })

  it('reads an added file as all added and a deleted one as all removed', () => {
    expect(blockDiff('', 'a\n\nb').blocks.map(b => b.kind)).toEqual(['add', 'add'])
    expect(blockDiff('a\n\nb', '').blocks.map(b => b.kind)).toEqual(['del', 'del'])
  })
})

describe('richDiffHtml', () => {
  it('marks changed blocks with a name and renders each with its own side’s links', () => {
    document.body.innerHTML = richDiffHtml(OLD, NEW)
    const added = document.querySelector('.rich-block.add')
    const removed = document.querySelector('.rich-block.del')
    expect(added?.getAttribute('aria-label')).toBe('Added')
    expect(removed?.getAttribute('aria-label')).toBe('Removed')
    expect(removed?.textContent).toContain('npm.')
    expect(document.querySelector('.rich-block:not(.add, .del) h3')?.textContent).toBe('Guide')
    expect(document.querySelector('.rich-block:last-child a')?.getAttribute('href')).toBe(
      'https://new.example/'
    )
    expect(document.querySelector('.rich-hint')?.textContent).toContain('source view')
  })

  it('says so when no block renders differently', () => {
    document.body.innerHTML = richDiffHtml('a\n\nb', 'a\n\n\n\nb')
    expect(document.querySelector('.rich-block.add, .rich-block.del')).toBeNull()
    expect(document.querySelector('.rich-hint')?.textContent).toContain('No block renders differently')
  })

  it('sanitizes raw HTML from the file', () => {
    document.body.innerHTML = richDiffHtml(
      '',
      '<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n<b data-act="ask">hi</b>'
    )
    expect(document.querySelector('script, [onerror], [data-act]')).toBeNull()
  })
})

describe('switching a card', () => {
  it('reads both sides once, shows the rendered file, and goes back to source', async () => {
    const el = card(entry())
    /** @type {Array<[string, string]>} */
    const reads = []
    /** @type {import('./rich-diff.js').ReadFile} */
    const readFile = async (path, side) => {
      reads.push([path, side])
      return side === 'old' ? OLD : NEW
    }
    const ctx = { files: [entry()], readFile }

    await switchCardView(toggle(), ctx)
    expect(cardView(el)).toBe('rendered')
    expect(toggle().textContent).toBe('view: rendered')
    expect(el.querySelector('.diff-host')?.hasAttribute('hidden')).toBe(true)
    expect(el.querySelector('.rich-host')?.hasAttribute('hidden')).toBe(false)
    expect(reads).toEqual([
      ['docs/guide.md', 'old'],
      ['docs/guide.md', 'new'],
    ])

    await switchCardView(toggle(), ctx)
    expect(cardView(el)).toBe('source')
    expect(toggle().textContent).toBe('view: source')
    expect(el.querySelector('.diff-host')?.hasAttribute('hidden')).toBe(false)
    expect(el.querySelector('.rich-host')?.hasAttribute('hidden')).toBe(true)

    await switchCardView(toggle(), ctx)
    expect(cardView(el)).toBe('rendered')
    expect(reads).toHaveLength(2)
  })

  it('reads a renamed file’s old path, and only the side an added or deleted file has', async () => {
    /** @type {Array<[string, string]>} */
    const reads = []
    /** @type {import('./rich-diff.js').ReadFile} */
    const readFile = async (path, side) => {
      reads.push([path, side])
      return 'text'
    }
    for (const file of [
      entry({ status: 'renamed', oldPath: 'docs/old.md' }),
      entry({ status: 'added' }),
      entry({ status: 'deleted' }),
    ]) {
      card(file)
      await switchCardView(toggle(), { files: [file], readFile })
    }
    expect(reads).toEqual([
      ['docs/old.md', 'old'],
      ['docs/guide.md', 'new'],
      ['docs/guide.md', 'new'],
      ['docs/guide.md', 'old'],
    ])
  })

  it('stays on source and says why when the file cannot be read', async () => {
    const el = card(entry())
    const readFile = async () => {
      throw new Error('docs/guide.md is not available locally for this head')
    }
    await switchCardView(toggle(), { files: [entry()], readFile })
    expect(cardView(el)).toBe('source')
    expect(el.querySelector('.rich-host')).toBeNull()
    expect(document.body.textContent).toContain('not available locally')
    expect(toggle().disabled).toBe(false)
  })

  it('does nothing without a file to read or a reader', async () => {
    const el = card(entry())
    await switchCardView(toggle(), { files: [] })
    await switchCardView(toggle(), null)
    expect(cardView(el)).toBe('source')
    const loose = document.createElement('button')
    await switchCardView(loose, { files: [entry()] })
  })

  it('goes back to source when a link reaches into the hidden code', async () => {
    const el = card(entry())
    await switchCardView(toggle(), { files: [entry()], readFile: async () => 'a' })
    const stop = wireCardReveal(document.body)
    document.getElementById('row-1')?.dispatchEvent(new Event('reveal-code', { bubbles: true }))
    stop()
    expect(cardView(el)).toBe('source')
    expect(el.querySelector('.diff-host')?.hasAttribute('hidden')).toBe(false)
    showSource(el)
    expect(cardView(el)).toBe('source')
  })

  it('names the view in the command', () => {
    expect(viewToggleHtml('rendered')).toContain('>view: rendered<')
  })
})

describe('diagrams in the rendered view', () => {
  const FLOW = '```mermaid\nflowchart LR\n  A --> B\n```'

  /** A mermaid double that records the sources it drew. */
  function fakeMermaid() {
    /** @type {string[]} */
    const drawn = []
    /** @type {import('./diagram.js').MermaidApi} */
    const api = {
      initialize() {},
      async render(_id, text) {
        drawn.push(text)
        return { svg: '<svg role="graphics-document"><text>drawn</text></svg>', diagramType: 'flowchart' }
      },
    }
    return { drawn, load: async () => api }
  }

  beforeEach(() => resetMermaid())

  it('turns a mermaid fence into a diagram, and keeps any other fence a code block', () => {
    document.body.innerHTML = richDiffHtml('', `${FLOW}\n\n\`\`\`js\nconst a = 1\n\`\`\``)
    const diagram = document.querySelector('.rich-block.add .diagram')
    expect(diagram?.getAttribute('data-mermaid')).toBe('flowchart LR\n  A --> B')
    expect(document.querySelector('.rich-block.add pre code')?.textContent).toBe('const a = 1\n')
  })

  it('draws the diagrams of a view when it first shows, the old one and the new one', async () => {
    const el = card(entry())
    const mermaid = fakeMermaid()
    const readFile = /** @type {import('./rich-diff.js').ReadFile} */ (
      async (_path, side) => (side === 'old' ? FLOW : FLOW.replace('B', 'C'))
    )
    await switchCardView(toggle(), { files: [entry()], readFile, diagrams: { load: mermaid.load } })
    expect(mermaid.drawn).toHaveLength(2)
    expect(el.querySelector('.rich-block.del .diagram svg')).not.toBeNull()
    expect(el.querySelector('.rich-block.add .diagram svg')).not.toBeNull()
    // Back to source and to rendered again: the drawings are still there, so nothing is drawn twice.
    await switchCardView(toggle(), { files: [entry()], readFile })
    await switchCardView(toggle(), { files: [entry()], readFile, diagrams: { load: mermaid.load } })
    expect(mermaid.drawn).toHaveLength(2)
  })

  it('refuses a diagram that sets mermaid options, as on the rest of the canvas', async () => {
    const el = card(entry())
    const mermaid = fakeMermaid()
    const readFile = async () => '```mermaid\n%%{init: {"themeCSS": "*{}"}}%%\nflowchart LR\n  A --> B\n```'
    await switchCardView(toggle(), { files: [entry()], readFile, diagrams: { load: mermaid.load } })
    expect(mermaid.drawn).toEqual([])
    expect(el.querySelector('.rich-diff')?.textContent).toContain(DIRECTIVE_NOTE)
  })
})
