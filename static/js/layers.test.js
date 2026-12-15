// @ts-check
// @vitest-environment happy-dom

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { emptyState } from '../../src/contract/state.js'
import { toPatchMap } from '../../src/git/diff-collector.js'
import { createGit } from '../../src/git/git.js'
import { mapReviewComment } from '../../src/github/comments.js'
import { PACKAGE_ROOT } from '../../src/server/context.js'
import {
  GH_REVIEW_COMMENTS,
  publishedSyntheticArtifact,
  SYNTHETIC_FILES,
  syntheticArtifact,
  withMarkdownTitles,
} from '../../src/testing/synthetic.js'
import { setChatEnabled } from './ask.js'
import {
  applyDecorations,
  commentHtml,
  holdDecorations,
  insertNoteRow,
  insertPointRow,
  insertThreadRow,
  threadRowHtml,
} from './diff-decorations.js'
import {
  DEFERRED_DIFF_LINES,
  defineLayerElements,
  drawCardsOnScreen,
  elsewhereHtml,
  fileCount,
  getFoldLevel,
  getRenderContext,
  hunkIdForPoint,
  canvasHiddenLines,
  hunkLayerIndex,
  layerHiddenLines,
  hydrateAll,
  hydrateFileCard,
  layerDiagramHtml,
  PrFileElement,
  patchLineCount,
  pathSet,
  renderFileCard,
  renderLayerSection,
  renderLayers,
  refreshFolds,
  setCardCollapsed,
  setCardRenderedHook,
  setFoldLevel,
  setRenderContext,
  setStartCollapsed,
  testCoverage,
  testMapHtml,
  threadsForHunks,
} from './layers.js'
import { hiddenLabel } from './reading-level.js'
import { renderRail } from './rail.js'
import { progressSummary } from './progress.js'
import { buildThreads } from './threads.js'

const NOW = new Date('2026-09-10T12:00:00.000Z')
const artifact = syntheticArtifact()
const files = artifact.files
const patches = toPatchMap(SYNTHETIC_FILES)
const comments = GH_REVIEW_COMMENTS.map(c => mapReviewComment(c, new Set([1001, 1002])))
const state = emptyState(NOW.toISOString())

/** @returns {import('./layers.js').RenderContext} */
function ctx() {
  return {
    artifact,
    headSha: artifact.pr.headSha,
    mergeBaseSha: artifact.pr.mergeBaseSha,
    files,
    patches,
    comments,
    state,
    now: NOW,
  }
}

describe('pending draft placement', () => {
  it('only places a draft on the displayed head and its owning hunk', () => {
    const pending = [
      {
        id: 'p1',
        path: 'src/app.ts',
        line: 4,
        side: /** @type {const} */ ('new'),
        body: 'a comment',
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
    ]
    const withDraft = { ...state, pending }
    document.body.innerHTML = renderLayers(artifact, files, withDraft)
    hydrateAll(document, { ...ctx(), state: withDraft })
    expect(document.querySelectorAll('tr.pending-row')).toHaveLength(1)
    expect(document.querySelector('tr.pending-row')?.closest('article')?.getAttribute('data-layer')).toBe(
      'run-path'
    )
    document.body.innerHTML = renderLayers(artifact, files, withDraft)
    hydrateAll(document, { ...ctx(), state: withDraft, headSha: 'f'.repeat(40) })
    expect(document.querySelectorAll('tr.pending-row')).toHaveLength(0)
  })
})

describe('layer sections', () => {
  const paths = pathSet(files)

  it('renders the test map with links for covered tests', () => {
    const published = publishedSyntheticArtifact()
    const layer = published.layers[0]
    if (!layer) {
      throw new Error('no layer')
    }
    document.body.innerHTML = testMapHtml(layer, published.points, paths)
    // Closed, under a label that says how much of what needs a test has one.
    expect(document.querySelector('details.test-map')?.hasAttribute('open')).toBe(false)
    expect(document.querySelector('.test-map > summary.lbl.sub h3')?.textContent).toBe('Tests')
    expect(document.querySelector('.test-map > summary .test-cov.partial')?.textContent).toBe(
      '1 of 2 covered'
    )
    const rows = [...document.querySelectorAll('tbody tr')]
    expect(rows.map(r => r.querySelector('.st')?.textContent)).toEqual(['covered', 'missing', 'not-needed'])
    expect(rows[0]?.querySelector('a.loc')?.getAttribute('href')).toBe('#file:src/app.test.ts')
    // A behavior's name renders like the title of the point it becomes.
    expect(rows[0]?.querySelector('td')?.innerHTML).toMatch(/^run\(\) adds b\(\)/)
    const coded = {
      ...layer,
      tests: [{ behavior: '`run()` adds **b**', status: /** @type {const} */ ('not-needed') }],
    }
    document.body.innerHTML = testMapHtml(coded, published.points, paths)
    expect(document.querySelector('tbody td')?.innerHTML).toBe('<code>run()</code> adds <strong>b</strong>')
    document.body.innerHTML = testMapHtml(layer, published.points, paths)
    // A missing behavior's note is the body of the point publish made for it; the row links to
    // that point's card, not to its line, where the layer's decision sits too.
    expect(rows[1]?.querySelector('.muted.small')?.textContent?.trim()).toBe('See its attention point')
    const href = rows[1]?.querySelector('.muted.small a')?.getAttribute('href') ?? ''
    document.body.innerHTML = renderLayers(published, files, state)
    const card = document.querySelector(href)
    expect(card?.matches('li.finding')).toBe(true)
    expect(card?.querySelector('.prose')?.textContent?.trim()).toBe('y is unused')
    // A canvas written before tests stored their anchor and title keeps the note in the row.
    const legacy = layer.tests.map(t =>
      t.status === 'missing' ? { ...t, anchor: undefined, title: undefined } : t
    )
    document.body.innerHTML = testMapHtml({ ...layer, tests: legacy }, published.points, paths)
    expect(document.querySelectorAll('tbody tr')[1]?.querySelector('.muted.small')?.textContent?.trim()).toBe(
      'y is unused'
    )
    expect(testMapHtml({ ...layer, tests: [] }, published.points, paths)).toBe('')
  })

  it('labels the coverage from the behaviors that need a test', () => {
    /** @param {Array<'covered' | 'missing' | 'not-needed'>} statuses */
    const coverage = statuses => testCoverage(statuses.map(status => ({ status })))
    expect(coverage(['covered', 'covered', 'not-needed'])).toEqual({ level: 'full', label: 'fully covered' })
    expect(coverage(['covered', 'missing', 'missing'])).toEqual({ level: 'partial', label: '1 of 3 covered' })
    expect(coverage(['missing', 'not-needed'])).toEqual({ level: 'none', label: 'not covered' })
    expect(coverage(['not-needed'])).toEqual({ level: 'not-needed', label: 'no tests needed' })
  })

  it('renders a file card that was already reviewed as checked and folded away', () => {
    const reviewed = {
      ...state,
      reviewed: { 'layer:run-path/file:src_app_ts': /** @type {const} */ (true) },
    }
    document.body.innerHTML = renderLayers(artifact, files, reviewed)
    const card = document.querySelector('article.file#file-src_app_ts')
    expect(card?.classList.contains('is-reviewed')).toBe(true)
    expect(card?.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    expect(card?.querySelector('.chev')?.getAttribute('aria-expanded')).toBe('false')
    expect(card?.querySelector('.chev')?.getAttribute('aria-label')).toBe('Expand file')
    // The label says what a press does, so it turns with the card.
    if (card instanceof HTMLElement) setCardCollapsed(card, false)
    expect(card?.querySelector('.chev')?.getAttribute('aria-label')).toBe('Collapse file')
    const layer = document.querySelector('section.layer')
    if (layer instanceof HTMLElement) setCardCollapsed(layer, true)
    expect(layer?.querySelector('.layer-h > .chev')?.getAttribute('aria-label')).toBe('Expand layer')
    if (card instanceof HTMLElement) setCardCollapsed(card, true)
    const box = card?.querySelector('input[data-reviewed-id]')
    expect(box?.hasAttribute('checked')).toBe(true)
    expect(box?.getAttribute('data-reviewed-id')).toBe('layer:run-path/file:src_app_ts')
  })

  it('renders a semantic layer with header bar, controls outside any toggle, rationale, cards, and the reviewed command', () => {
    document.body.innerHTML = renderLayers(artifact, files, state)
    const section = document.querySelector('section.layer#layer-run-path')
    expect(section?.querySelector('.layer-h h2 .lbl')?.textContent).toBe('Layer 1 of 1')
    expect(section?.querySelector('.layer-h .risks .pill')?.textContent).toBe('schema')
    expect(section?.querySelector('.layer-h summary')).toBeNull()
    const layerChevron = section?.querySelector('.layer-h > .chev')
    expect(layerChevron?.querySelector('svg.chev-icon')).not.toBeNull()
    expect(layerChevron?.getAttribute('aria-expanded')).toBe('true')
    expect(layerChevron?.getAttribute('aria-label')).toBe('Collapse layer')
    expect(layerChevron?.hasAttribute('disabled')).toBe(false)
    expect(layerChevron?.nextElementSibling?.tagName).toBe('H2')
    // The pane is off in this render, so the layer carries no way to ask about it.
    expect([...(section?.querySelectorAll('.layer-ctl .cmd') ?? [])].map(b => b.textContent)).toEqual([])
    expect(section?.querySelector('.layer-ctl input')?.getAttribute('data-reviewed-id')).toBe(
      'layer:run-path'
    )
    expect(section?.querySelector('.layer-end .cmd')?.getAttribute('data-act')).toBe('mark-layer')
    expect(section?.querySelector('.rationale a[href="#line:src/app.ts:4"]')?.textContent).toBe('line 4')
    expect([...(section?.querySelectorAll('.judgment .lbl') ?? [])].map(h => h.textContent)).toEqual([
      'Decisions and trade-offs',
      'Check by hand',
    ])
    expect(section?.querySelector('.judgment.decisions a[href="#hunk:src/app.ts#1"]')?.textContent).toBe(
      'app.ts'
    )
    expect(section?.querySelector('.judgment.check-by-hand .prose')?.textContent?.trim()).toBe(
      'Run the app once and confirm the total.'
    )
    expect(section?.querySelector('.testmap')).not.toBeNull()
    // Order inside the section: rationale and judgment, test map, this layer's point cards, then files.
    expect(
      [...(section?.querySelectorAll('.body, .testmap, .lbl.sub, .findings, .files') ?? [])].map(
        el => el.className
      )
    ).toEqual(['body', 'lbl sub', 'testmap', 'lbl sub', 'findings', 'lbl sub', 'files'])
    expect([...(section?.querySelectorAll('.lbl.sub') ?? [])].map(h => h.textContent)).toEqual([
      'Tests1 of 2 covered',
      'Attention points · 1show detailscompact',
      'Files · 3',
    ])
    expect(
      [...(section?.querySelectorAll('.findings li.finding') ?? [])].map(li => li.getAttribute('data-point'))
    ).toEqual(['p-1'])
    const cards = [...(section?.querySelectorAll('article.file') ?? [])]
    expect(cards.map(c => c.id)).toEqual(['file-src_app_ts', 'file-src_new_name_ts', 'file-src_app_test_ts'])
    expect(cards[2]?.classList.contains('test')).toBe(true)
    // File header: chevron toggle, then the path, then the right-side controls with no collapse command.
    const fileChevron = cards[0]?.querySelector('.file-h > .chev')
    expect(fileChevron?.querySelector('svg.chev-icon')).not.toBeNull()
    expect(cards[0]?.querySelector('.file-h > .path')?.getAttribute('data-act')).toBe('toggle-card')
    expect(fileChevron?.getAttribute('aria-expanded')).toBe('true')
    expect(fileChevron?.getAttribute('aria-label')).toBe('Collapse file')
    expect(fileChevron?.hasAttribute('disabled')).toBe(false)
    expect(fileChevron?.nextElementSibling?.classList.contains('path')).toBe(true)
    expect([...(cards[0]?.querySelectorAll('.file-h .cmd') ?? [])].map(b => b.textContent)).toEqual(['copy'])
    expect(cards[0]?.querySelector('.file-h .chk input')).not.toBeNull()
    expect(cards[2]?.querySelector('.pill.test-tag')?.textContent).toBe('test')
    expect(cards[0]?.querySelector('.note .prose')?.textContent?.trim()).toBe('Read the return first.')
    expect(cards[0]?.querySelector('.diff-host')?.getAttribute('data-hunks')).toBe('src_app_ts#1')
    expect(cards[0]?.querySelector('.more-hunks')?.textContent).toBe('1 more chunk in Other changes')
    expect(cards[1]?.querySelector('.path .old')?.textContent).toBe('src/old-name.ts → ')
    expect(cards[1]?.querySelector('.status')?.textContent).toBe('renamed')
    expect(section?.querySelector('.layer-end .cmd')?.textContent).toBe('mark layer as reviewed')
    const other = document.querySelector('section.panel#layer-other')
    expect(other?.querySelector('details summary h2')?.textContent).toBe('Other changes — 3 files, ignored')
    const otherChevron = other?.querySelector('details summary > .chev')
    expect(otherChevron?.getAttribute('aria-hidden')).toBe('true')
    expect(otherChevron?.nextElementSibling?.tagName).toBe('H2')
    expect(other?.querySelector('details summary .cmd')).toBeNull()
    expect(other?.querySelector('details')?.hasAttribute('open')).toBe(false)
    expect(fileCount(1)).toBe('1 file')
    expect(other?.querySelector('article.file#file-src_app_ts-other')).not.toBeNull()
    expect(other?.querySelector('article.file#file-src_app_ts-other .more-hunks')?.textContent).toBe(
      '1 more chunk in layer 1 · Run path'
    )
    // Every layer title on the page renders its Markdown: the headings and the "more chunks" links.
    document.body.innerHTML = renderLayers(withMarkdownTitles(artifact), files, state)
    expect(document.querySelector('#layer-run-path h2')?.innerHTML).toContain('Run <code>path</code>')
    expect(document.querySelector('#layer-run-path .more-hunks a')?.innerHTML).toBe(
      'Other <strong>changes</strong>'
    )
    expect(document.querySelector('#layer-other summary h2')?.innerHTML).toContain(
      'Other <strong>changes</strong>'
    )
    expect(document.querySelector('#file-src_app_ts-other .more-hunks a')?.innerHTML).toBe(
      'layer 1 · Run <code>path</code>'
    )
  })

  it('puts a layer diagram after the rationale and before the decisions, and omits it when absent', () => {
    const layer = artifact.layers[0]
    if (!layer) {
      throw new Error('no layer')
    }
    expect(layerDiagramHtml(layer)).toBe('')
    const drawn = { ...layer, diagram: { mermaid: 'stateDiagram-v2\n  [*] --> active', links: {} } }
    const cctx = {
      hunkIndex: hunkLayerIndex(artifact),
      paths,
      firstCardFor: new Set(),
      comments: [],
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
    }
    document.body.innerHTML = renderLayerSection(drawn, 0, artifact, files, state, cctx)
    const body = document.querySelector('section.layer > .layer-body > .body')
    expect([...(body?.children ?? [])].map(el => el.className)).toEqual([
      'rationale prose',
      'diagram',
      'judgment decisions',
      'judgment check-by-hand',
    ])
    expect(body?.querySelector('.diagram')?.getAttribute('data-mermaid')).toBe(
      'stateDiagram-v2\n  [*] --> active'
    )
  })

  it('draws a fence in the rationale and leaves one in the decisions as code', () => {
    const layer = artifact.layers[0]
    if (!layer) {
      throw new Error('no layer')
    }
    const fenced = {
      ...layer,
      rationale: 'The swap.\n\n```mermaid\nflowchart LR\n  A --> B\n```',
      decisions: 'We kept it.\n\n```mermaid\nflowchart LR\n  C --> D\n```',
    }
    const cctx = {
      hunkIndex: hunkLayerIndex(artifact),
      paths,
      firstCardFor: new Set(),
      comments: [],
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
    }
    document.body.innerHTML = renderLayerSection(fenced, 0, artifact, files, state, cctx)
    expect([...document.querySelectorAll('.diagram')].map(el => el.getAttribute('data-mermaid'))).toEqual([
      'flowchart LR\n  A --> B',
    ])
    expect(document.querySelector('.judgment.decisions pre code')?.textContent).toBe(
      'flowchart LR\n  C --> D\n'
    )
  })

  it('handles files missing from the manifest and a checked reviewed box', () => {
    const layer = artifact.layers[0]
    if (!layer) {
      throw new Error('no layer')
    }
    const cctx = {
      hunkIndex: hunkLayerIndex(artifact),
      paths,
      firstCardFor: new Set(),
      comments: [],
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
    }
    const html = renderFileCard(
      { path: 'ghost.ts', hunks: ['ghost_ts#1'], isTest: false, annotations: [] },
      undefined,
      layer,
      cctx
    )
    expect(html).toContain('id="file-ghost_ts"')
    expect(html).not.toContain('pill add')
    expect(
      elsewhereHtml(
        { path: 'ghost.ts', hunks: [], isTest: false, annotations: [] },
        undefined,
        layer,
        cctx.hunkIndex
      )
    ).toBe('')
    // A hunk that no layer lists is not reported as living elsewhere.
    const entry = files[0]
    if (!entry) {
      throw new Error('no entry')
    }
    expect(
      elsewhereHtml({ path: entry.path, hunks: [], isTest: false, annotations: [] }, entry, layer, new Map())
    ).toBe('')
    const done = { ...state, reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
    document.body.innerHTML = renderLayerSection(layer, 0, artifact, files, done, cctx)
    expect(document.querySelector('.layer-ctl input')?.hasAttribute('checked')).toBe(true)
    // The heading renders the title's Markdown.
    document.body.innerHTML = renderLayerSection(
      { ...layer, title: 'How `run()` adds' },
      0,
      artifact,
      files,
      state,
      cctx
    )
    expect(document.querySelector('h2')?.innerHTML).toContain('How <code>run()</code> adds')
  })

  it('copies the file path from the header, the new one for a renamed file', () => {
    const layer = artifact.layers[0]
    const entry = files[0]
    if (layer === undefined || entry === undefined) {
      throw new Error('missing layer or file')
    }
    const lf = { path: 'src/"new" <a>.ts', hunks: [], isTest: false, annotations: [] }
    const renamed = {
      ...entry,
      path: lf.path,
      oldPath: 'src/old.ts',
      status: /** @type {const} */ ('renamed'),
    }
    const cardContext = { hunkIndex: hunkLayerIndex(artifact), paths, firstCardFor: new Set() }
    document.body.innerHTML = renderFileCard(lf, renamed, layer, cardContext)

    const copy = document.querySelector('.file-h .tbtns button[data-copy]')
    expect(copy?.getAttribute('data-copy')).toBe('src/"new" <a>.ts')
    expect(copy?.getAttribute('aria-label')).toBe('Copy path')
    expect(copy?.getAttribute('title')).toBe('Copy path')
    expect(copy?.textContent).toBe('copy')
    // It sits outside the path heading, so a click copies without opening or closing the card.
    expect(copy?.closest('[data-act="toggle-card"]')).toBeNull()
  })

  it('starts routine files collapsed without marking them reviewed', () => {
    const layer = artifact.layers[0]
    if (layer === undefined) {
      throw new Error('missing layer')
    }

    const file = {
      path: 'routine.ts',
      hunks: ['routine_ts#1'],
      isTest: false,
      annotations: [],
      collapsed: /** @type {const} */ ('light'),
    }
    const cardContext = { hunkIndex: hunkLayerIndex(artifact), paths, firstCardFor: new Set() }
    document.body.innerHTML = renderFileCard(file, undefined, layer, cardContext)

    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    expect(document.querySelector('.chev')?.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('input')?.checked).toBe(false)

    document.body.innerHTML = renderFileCard(file, undefined, layer, { ...cardContext, keepOpen: true })
    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
    expect(document.querySelector('.chev')?.getAttribute('aria-expanded')).toBe('true')
  })

  it('collapses a file only from the level its `collapsed` field names', () => {
    const layer = artifact.layers[0]
    if (layer === undefined) {
      throw new Error('missing layer')
    }

    const file = {
      path: 'routine.ts',
      hunks: ['routine_ts#1'],
      isTest: false,
      annotations: [],
      collapsed: /** @type {const} */ ('moderate'),
    }
    const cardContext = { hunkIndex: hunkLayerIndex(artifact), paths, firstCardFor: new Set() }

    document.body.innerHTML = renderFileCard(file, undefined, layer, cardContext)
    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)

    setFoldLevel(document.body, 'moderate')
    try {
      document.body.innerHTML = renderFileCard(file, undefined, layer, {
        ...cardContext,
        firstCardFor: new Set(),
      })
      expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    } finally {
      setFoldLevel(document.body, 'light')
    }
  })

  it('starts every layer open but a reviewed one, or only the first with startCollapsed', () => {
    const [first, other] = artifact.layers
    if (first === undefined || other === undefined) throw new Error('missing layer')
    const second = { ...first, id: 'second', key: 'second', title: 'Second', files: [] }
    const two = { ...artifact, layers: [first, second, other] }
    /** @param {import('./contract-types.js').PrState} at */
    const openLayers = at => {
      document.body.innerHTML = renderLayers(two, files, at)
      return [...document.querySelectorAll('section.layer')].map(section => ({
        id: section.id,
        open: !section.querySelector(':scope > .layer-body')?.hasAttribute('hidden'),
        expanded: section.querySelector(':scope > .layer-h > .chev')?.getAttribute('aria-expanded'),
      }))
    }
    const openFiles = () =>
      [...document.querySelectorAll('article.file > .file-body')].filter(b => !b.hasAttribute('hidden'))
        .length
    const done = { ...state, reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
    expect(openLayers(state)).toEqual([
      { id: 'layer-run-path', open: true, expanded: 'true' },
      { id: 'layer-second', open: true, expanded: 'true' },
    ])
    expect(openFiles()).toBeGreaterThan(0)
    expect(openLayers(done)[0]).toEqual({ id: 'layer-run-path', open: false, expanded: 'false' })

    setStartCollapsed(true)
    try {
      expect(openLayers(state)).toEqual([
        { id: 'layer-run-path', open: true, expanded: 'true' },
        { id: 'layer-second', open: false, expanded: 'false' },
      ])
      // Every file starts closed; the reader opens the ones they read.
      expect(openFiles()).toBe(0)
      expect(document.querySelector('article.file .chev')?.getAttribute('aria-expanded')).toBe('false')
      expect(openLayers(done)[0]).toEqual({ id: 'layer-run-path', open: false, expanded: 'false' })
    } finally {
      setStartCollapsed(false)
    }
  })

  it('counts the lines a level hides next to the file count', () => {
    const layer = artifact.layers[0]
    if (layer === undefined) {
      throw new Error('missing layer')
    }
    const counts = layerHiddenLines(
      layer,
      {
        artifact,
        files,
        comments: [],
        state,
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
      },
      'light'
    )

    expect(counts.total).toBeGreaterThan(0)
    expect(hiddenLabel({ total: 10, hidden: 0 })).toBe('')
    expect(hiddenLabel({ total: 10, hidden: 4 })).toBe('4 of 10 lines hidden')
    expect(
      canvasHiddenLines(
        {
          artifact,
          files,
          comments: [],
          state,
          headSha: artifact.pr.headSha,
          mergeBaseSha: artifact.pr.mergeBaseSha,
        },
        'light'
      ).total
    ).toBeGreaterThanOrEqual(counts.total)
  })
})

describe('hydration', () => {
  beforeEach(() => {
    document.body.innerHTML = renderLayers(artifact, files, state)
  })

  it('keeps a file collapsed when its diff finishes rendering', () => {
    const card = document.querySelector('article.file#file-src_app_ts')
    const body = card?.querySelector('.file-body')
    const toggle = card?.querySelector('.file-h > .chev')
    if (!(card instanceof HTMLElement && body instanceof HTMLElement && toggle instanceof HTMLElement)) {
      throw new Error('no file card')
    }
    body.hidden = true
    toggle.setAttribute('aria-expanded', 'false')

    expect(hydrateFileCard(card, ctx())).toEqual({ rendered: true, deferred: false, placed: 3, missed: 0 })
    expect(body.hidden).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('renders only the layer hunks and applies annotations, points, and threads', () => {
    const card = document.querySelector('article.file#file-src_app_ts')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    const result = hydrateFileCard(card, ctx())
    expect(result).toEqual({ rendered: true, deferred: false, placed: 3, missed: 0 })
    expect(card.querySelectorAll('table.diff').length).toBe(1)
    expect(card.querySelector('table.diff')?.id).toBe('hunk-src_app_ts-1')
    // Lines 3 and 4 carry the band edge, and so does the note row itself.
    expect(card.querySelectorAll('tr.ann').length).toBe(3)
    expect(card.querySelector('tr.annot .lbl')?.textContent).toBe('Annotation · lines 3–4')
    expect(card.querySelector('tr.ifind')?.getAttribute('data-point')).toBe('p-1')
    expect(card.querySelector('tr.thread.resolved .thread-collapsed')?.textContent).toBe(
      '1 resolved thread · show'
    )
    expect(card.querySelector('tr.thread.resolved .thread-full')?.hasAttribute('hidden')).toBe(true)
    // Row order under line 4: the line, its annotation, the point, the thread.
    const row4 = card.querySelector('#L-src_app_ts-new-4')
    expect(row4?.nextElementSibling?.classList.contains('annot')).toBe(true)
    expect(row4?.nextElementSibling?.nextElementSibling?.classList.contains('ifind')).toBe(true)
    expect(
      row4?.nextElementSibling?.nextElementSibling?.nextElementSibling?.classList.contains('thread')
    ).toBe(true)
    // Idempotent.
    expect(hydrateFileCard(card, ctx())).toEqual({ rendered: true, deferred: false, placed: 3, missed: 0 })
    expect(card.querySelectorAll('tr.annot').length).toBe(1)
  })

  it('draws the coverage dots of the lines a card shows', () => {
    const card = document.querySelector('article.file#file-src_app_ts')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    const covered = { state: /** @type {const} */ ('c'), hits: 1, more: 0, carried: false }
    const coverage = new Map([
      [
        'src/app.ts',
        new Map([
          [2, covered],
          [12, covered],
        ]),
      ],
    ])
    hydrateFileCard(card, { ...ctx(), coverage })
    // Line 12 is in the second hunk, which this layer's card does not show.
    expect(Array.from(card.querySelectorAll('.cov'), mark => mark.closest('tr')?.id)).toEqual([
      'L-src_app_ts-new-2',
    ])
    hydrateFileCard(card, ctx())
    expect(card.querySelectorAll('.cov')).toHaveLength(0)
  })

  it('notes on a card header that its coverage is from different code, when the reports say so', () => {
    setRenderContext({ ...ctx(), coverageStale: new Set(['src/app.ts']) })
    document.body.innerHTML = renderLayers(artifact, files, state)
    const notes = Array.from(document.querySelectorAll('.file-h .cov-stale'), note =>
      note.closest('article')?.getAttribute('data-path')
    )
    expect(notes.length).toBeGreaterThan(0)
    expect(new Set(notes)).toEqual(new Set(['src/app.ts']))
    expect(document.querySelector('.cov-stale')?.textContent).toBe('coverage is from different code')
    setRenderContext(ctx())
    document.body.innerHTML = renderLayers(artifact, files, state)
    expect(document.querySelector('.cov-stale')).toBeNull()
    setRenderContext(null)
  })

  it('hydrates the Other card with the second hunk and its tests-kind point', () => {
    const card = document.querySelector('article.file#file-src_app_ts-other')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    expect(hydrateFileCard(card, ctx())).toEqual({ rendered: true, deferred: false, placed: 1, missed: 0 })
    expect(card.querySelector('table.diff')?.id).toBe('hunk-src_app_ts-2')
    expect(card.querySelector('tr.ifind')?.getAttribute('data-point')).toBe('p-2')
  })

  it('places an old-side point on a deleted line', () => {
    const card = document.querySelector('article.file#file-src_gone_ts')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    expect(hydrateFileCard(card, ctx())).toEqual({ rendered: true, deferred: false, placed: 1, missed: 0 })
    expect(card.querySelector('#L-src_gone_ts-old-1')?.nextElementSibling?.classList.contains('ifind')).toBe(
      true
    )
  })

  it('shows the unavailable note without patches and skips malformed cards', () => {
    const card = document.querySelector('article.file#file-src_app_ts')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    expect(hydrateFileCard(card, { ...ctx(), patches: null })).toEqual({
      rendered: false,
      deferred: false,
      placed: 0,
      missed: 0,
    })
    expect(card.querySelector('.unavailable')?.textContent).toContain('Diff not available locally')
    card.removeAttribute('data-key')
    expect(hydrateFileCard(card, ctx())).toEqual({ rendered: false, deferred: false, placed: 0, missed: 0 })
    expect(hydrateAll(document, ctx())).toBe(5)
  })

  it('finds the hunk of a point and the threads of a hunk set', () => {
    const entry = files[0]
    const p = artifact.points[0]
    if (!(entry && p)) {
      throw new Error('fixture')
    }
    expect(hunkIdForPoint(p, entry)).toBe('src_app_ts#1')
    expect(hunkIdForPoint({ ...p, line: 99 }, entry)).toBe('')
    expect(threadsForHunks(comments, entry, new Set(['src_app_ts#1'])).map(t => t.root.id)).toEqual([1001])
    expect(threadsForHunks(comments, entry, new Set(['src_app_ts#2']))).toEqual([])
  })

  /**
   * happy-dom does not upgrade custom elements parsed from innerHTML, so the tests build an
   * upgraded element and run its callback directly.
   * @returns {PrFileElement}
   */
  function upgradedCard() {
    defineLayerElements()
    const el = document.createElement('pr-file')
    if (!(el instanceof PrFileElement)) {
      throw new Error('pr-file did not upgrade')
    }
    const source = document.querySelector('pr-file')
    el.innerHTML = source?.innerHTML ?? ''
    document.body.append(el)
    return el
  }

  it('holds a patch over the line limit behind [ show diff ] and draws it on click', async () => {
    document.body.innerHTML = renderLayers(artifact, files, state)
    const card = document.querySelector('article.file')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    const key = card.getAttribute('data-key') ?? ''
    const first = patches[key] ?? ''
    // The same patch, padded with context lines past the limit.
    const huge = `${first}\n${' x\n'.repeat(DEFERRED_DIFF_LINES)}`
    const big = { ...ctx(), patches: { ...patches, [key]: huge } }
    expect(patchLineCount(huge)).toBeGreaterThan(DEFERRED_DIFF_LINES)
    expect(patchLineCount('')).toBe(0)
    expect(hydrateFileCard(card, big)).toEqual({ rendered: false, deferred: true, placed: 0, missed: 0 })
    expect(card.querySelectorAll('table.diff').length).toBe(0)
    const show = card.querySelector('[data-act="show-diff"]')
    expect(show?.textContent).toBe('show diff')
    expect(card.querySelector('.deferred .hint')?.textContent).toContain(
      `above the ${DEFERRED_DIFF_LINES}-line limit`
    )
    if (!(show instanceof HTMLElement)) {
      throw new Error('no show command')
    }
    show.click()
    await Promise.resolve()
    await Promise.resolve()
    expect(card.querySelectorAll('table.diff').length).toBeGreaterThan(0)

    // Asking for it up front skips the wait.
    document.body.innerHTML = renderLayers(artifact, files, state)
    const again = document.querySelector('article.file')
    if (!(again instanceof HTMLElement)) {
      throw new Error('no card')
    }
    expect(hydrateFileCard(again, big, { force: true }).deferred).toBe(false)
    expect(again.querySelectorAll('table.diff').length).toBeGreaterThan(0)
  })

  it('<pr-file> keeps a held-back card drawable, so a link into it still lands on a row', () => {
    document.body.innerHTML = renderLayers(artifact, files, state)
    const key = document.querySelector('article.file')?.getAttribute('data-key') ?? ''
    const huge = `${patches[key] ?? ''}\n${' x\n'.repeat(DEFERRED_DIFF_LINES)}`
    setRenderContext({ ...ctx(), patches: { ...patches, [key]: huge } })
    const saved = globalThis.IntersectionObserver
    vi.stubGlobal('IntersectionObserver', undefined)
    const el = upgradedCard()
    el.connectedCallback()
    expect(el.rendered).toBe(true)
    expect(el.deferred).toBe(true)
    expect(el.querySelectorAll('table.diff').length).toBe(0)
    // A second sighting changes nothing; a forced draw replaces the command with the diff.
    expect(el.renderNow()).toBe(false)
    expect(el.renderNow(true)).toBe(true)
    expect(el.deferred).toBe(false)
    expect(el.querySelectorAll('table.diff').length).toBe(1)
    expect(el.renderNow(true)).toBe(false)
    vi.stubGlobal('IntersectionObserver', saved)
    setRenderContext(null)
  })

  it('<pr-file> clears its held-back state when the reader clicks [ show diff ]', async () => {
    document.body.innerHTML = renderLayers(artifact, files, state)
    const key = document.querySelector('article.file')?.getAttribute('data-key') ?? ''
    const huge = `${patches[key] ?? ''}\n${' x\n'.repeat(DEFERRED_DIFF_LINES)}`
    setRenderContext({ ...ctx(), patches: { ...patches, [key]: huge } })
    const saved = globalThis.IntersectionObserver
    vi.stubGlobal('IntersectionObserver', undefined)
    const el = upgradedCard()
    el.connectedCallback()
    expect(el.deferred).toBe(true)
    const show = el.querySelector('[data-act="show-diff"]')
    if (!(show instanceof HTMLElement)) {
      throw new Error('no show command')
    }
    show.click()
    await Promise.resolve()
    await Promise.resolve()
    expect(el.querySelectorAll('table.diff').length).toBe(1)
    expect(el.deferred).toBe(false)
    // A link into the card now finds its rows and leaves them alone.
    expect(el.renderNow(true)).toBe(false)
    vi.stubGlobal('IntersectionObserver', saved)
    setRenderContext(null)
  })

  it('<pr-file> renders its diff exactly once when it connects with the context set', () => {
    defineLayerElements()
    defineLayerElements()
    expect(customElements.get('pr-file')).toBe(PrFileElement)
    setRenderContext(ctx())
    expect(getRenderContext()).not.toBeNull()
    const saved = globalThis.IntersectionObserver
    vi.stubGlobal('IntersectionObserver', undefined)
    const el = upgradedCard()
    el.connectedCallback()
    expect(el.querySelectorAll('table.diff').length).toBe(1)
    expect(el.rendered).toBe(true)
    // Moving the element in the DOM reconnects it; the diff is not rendered again.
    const table = el.querySelector('table.diff')
    el.connectedCallback()
    expect(el.querySelector('table.diff')).toBe(table)
    // With no context there is nothing to render, and the callback does not throw.
    setRenderContext(null)
    const bare = upgradedCard()
    bare.connectedCallback()
    expect(bare.rendered).toBe(false)
    expect(bare.querySelector('table.diff')).toBeNull()
    const empty = document.createElement('pr-file')
    if (empty instanceof PrFileElement) {
      expect(() => empty.connectedCallback()).not.toThrow()
    }
    vi.stubGlobal('IntersectionObserver', saved)
  })

  it('<pr-file> waits for the IntersectionObserver when one exists', () => {
    setRenderContext(ctx())
    /** @type {{ cb: ((entries: Array<{ isIntersecting: boolean }>) => void) | null }} */
    const holder = { cb: null }
    const disconnect = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        /** @param {(entries: Array<{ isIntersecting: boolean }>) => void} cb */
        constructor(cb) {
          holder.cb = cb
        }
        observe() {}
        disconnect = disconnect
      }
    )
    const el = upgradedCard()
    el.connectedCallback()
    expect(el.querySelectorAll('table.diff').length).toBe(0)
    const cb = holder.cb
    if (!cb) {
      throw new Error('observer not created')
    }
    cb([{ isIntersecting: false }])
    expect(el.querySelectorAll('table.diff').length).toBe(0)
    cb([{ isIntersecting: true }])
    expect(el.querySelectorAll('table.diff').length).toBe(1)
    expect(disconnect).toHaveBeenCalled()
    vi.unstubAllGlobals()
    setRenderContext(null)
  })

  it('draws the cards on screen that wait to be seen, and only those, so a scroll can land again', () => {
    setRenderContext(ctx())
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
    const seen = upgradedCard()
    const below = upgradedCard()
    for (const el of [seen, below]) el.connectedCallback()
    vi.spyOn(seen, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -20, 100, 140))
    vi.spyOn(below, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, window.innerHeight + 10, 100, 140)
    )
    expect(drawCardsOnScreen(document)).toBe(1)
    expect(seen.rendered).toBe(true)
    expect(below.rendered).toBe(false)
    // A card already drawn is not drawn again.
    expect(drawCardsOnScreen(document)).toBe(0)
    vi.unstubAllGlobals()
    setRenderContext(null)
  })

  it('<pr-file> drops the watcher of its previous connection and the one it leaves behind', () => {
    setRenderContext(ctx())
    let created = 0
    const disconnect = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor() {
          created += 1
        }
        observe() {}
        disconnect = disconnect
      }
    )
    const el = upgradedCard()
    // Moving a card in the DOM reconnects it: one watcher at a time, not one per move.
    el.connectedCallback()
    el.connectedCallback()
    el.connectedCallback()
    expect(created).toBeGreaterThan(1)
    expect(disconnect).toHaveBeenCalledTimes(created - 1)
    el.disconnectedCallback()
    expect(disconnect).toHaveBeenCalledTimes(created)
    expect(el.observer).toBeNull()
    vi.unstubAllGlobals()
    setRenderContext(null)
  })

  it('runs the hook after a card draws, and stops running it once it is cleared', () => {
    setRenderContext(ctx())
    vi.stubGlobal('IntersectionObserver', undefined)
    /** @type {string[]} */
    const drawn = []
    setCardRenderedHook(card => drawn.push(card.getAttribute('data-key') ?? ''))
    upgradedCard().connectedCallback()
    expect(drawn).toEqual(['src_app_ts'])
    setCardRenderedHook(null)
    upgradedCard().connectedCallback()
    expect(drawn).toEqual(['src_app_ts'])
    vi.unstubAllGlobals()
    setRenderContext(null)
  })
})

describe('decorations in isolation', () => {
  it('reports misses for anchors that are not on the page and marks approximate placements', () => {
    document.body.innerHTML =
      '<article class="file"><table class="diff" data-key="k"><tbody><tr id="L-k-new-10" class="ctx" data-old="10"><td></td></tr></tbody></table></article>'
    const card = document.querySelector('article.file')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    expect(insertNoteRow(card, 'k', { side: 'new', startLine: 500, endLine: 501, text: 'far' })).toBe(false)
    expect(insertNoteRow(card, 'k', { side: 'new', startLine: 12, endLine: 12, text: 'near' })).toBe(true)
    expect(card.querySelector('tr.annot')?.classList.contains('is-approx')).toBe(true)
    const p = artifact.points[0]
    if (!p) {
      throw new Error('no point')
    }
    expect(insertPointRow(card, 'k', { ...p, line: 900 }, { paths: new Set() })).toBe(false)
    expect(insertPointRow(card, 'k', { ...p, line: 11 }, { paths: new Set() })).toBe(true)
    expect(card.querySelector('tr.ifind')?.classList.contains('is-approx')).toBe(true)
    const threads = buildThreads(comments)
    const t = threads.byAnchor.get('src/app.ts|new|4')?.[0]
    const outdated = threads.outdated.get('src/app.ts')?.[0]
    if (!(t && outdated)) {
      throw new Error('no thread')
    }
    expect(insertThreadRow(card, 'k', outdated, { now: NOW })).toBe(false)
    expect(insertThreadRow(card, 'k', { ...t, line: 10, resolved: false }, { now: NOW })).toBe(true)
    expect(card.querySelector('tr.thread .cmt .who b')?.textContent).toBe('reviewer')
    expect(insertThreadRow(card, 'k', { ...t, line: 700, resolved: false }, { now: NOW })).toBe(false)
    expect(threadRowHtml({ ...t, resolved: false }, { now: NOW, hidden: true })).toContain('1 hidden thread')
    expect(commentHtml(t.root, NOW)).toContain('<b>reviewer</b>')
    const data = {
      annotations: [{ side: /** @type {const} */ ('old'), startLine: 10, endLine: 10, text: 'old side' }],
      points: [{ ...p, line: 900 }],
      threads: [
        { ...t, line: 10, resolved: false },
        { ...t, line: 12, resolved: false },
      ],
      paths: new Set(),
      now: NOW,
      hiddenThreads: new Set([1001]),
    }
    expect(applyDecorations(card, 'k', data)).toEqual({ placed: 3, missed: 1 })
    expect(card.querySelector('tr.thread.hidden-thread')).not.toBeNull()
    expect(card.querySelectorAll('tr.thread.is-approx').length).toBe(1)
    expect(card.querySelector('tr.annot .lbl')?.textContent).toBe('Annotation · line 10 (old)')
    // Re-applying removes the previous rows and bands first.
    expect(applyDecorations(card, 'k', data)).toEqual({ placed: 3, missed: 1 })
    expect(card.querySelectorAll('tr.annot').length).toBe(1)
    expect(card.querySelectorAll('tr.ann').length).toBe(2)
  })
})

/** @type {import('./contract-types.js').ReviewArtifact} */
const fixture = JSON.parse(await readFile(path.join(PACKAGE_ROOT, '__fixtures__/pr-278/review.json'), 'utf8'))
const repoGit = createGit(path.resolve(PACKAGE_ROOT, '..', '..'))
const liveHead = await repoGit.revParse('refs/pr/278/head').catch(() => null)
const liveDiffAvailable =
  liveHead === fixture.pr.headSha && (await repoGit.commitExists(fixture.pr.mergeBaseSha))

describe('holdDecorations', () => {
  it('puts back the threads and points it saw, and leaves alone the ones drawn since', () => {
    const thread = (/** @type {number} */ id, hidden = '') =>
      `<tr class="thread" data-thread="${id}"><td><div class="thread-full"${hidden}></div>` +
      '<div class="thread-collapsed"></div></td></tr>'
    const point = (/** @type {string} */ fp, attrs = '') =>
      `<tr class="ifind is-handled" data-fingerprint="${fp}"${attrs}><td></td></tr>`
    document.body.innerHTML = `<table><tbody>${thread(1, ' hidden')}${point('a', ' data-expanded data-revealed')}</tbody></table>`
    const restore = holdDecorations(document)
    // Drawn again as the page first draws them, with a thread and a point that were not there.
    document.body.innerHTML = `<table><tbody>${thread(1)}${thread(2)}${point('a')}${point('b')}</tbody></table>`
    restore()
    const full = (/** @type {number} */ id) => document.querySelector(`[data-thread="${id}"] .thread-full`)
    expect(full(1)?.hasAttribute('hidden')).toBe(true)
    expect(full(2)?.hasAttribute('hidden')).toBe(false)
    const drawn = (/** @type {string} */ fp) => document.querySelector(`[data-fingerprint="${fp}"]`)
    expect(drawn('a')?.hasAttribute('data-expanded')).toBe(true)
    expect(drawn('a')?.hasAttribute('data-revealed')).toBe(true)
    expect(drawn('b')?.hasAttribute('data-expanded')).toBe(false)
    expect(drawn('b')?.hasAttribute('data-revealed')).toBe(false)
  })
})

describe('canvas without an Other layer', () => {
  it('renders the rail, the sections, and the progress count with every layer semantic', () => {
    const noOther = { ...artifact, layers: artifact.layers.filter(l => l.kind !== 'other') }
    document.body.innerHTML = renderRail(noOther, state) + renderLayers(noOther, files, state)
    expect(document.querySelector('li.other')).toBeNull()
    expect(document.querySelectorAll('section.layer').length).toBe(1)
    expect(document.querySelectorAll('section.panel#layer-other').length).toBe(0)
    expect(document.querySelector('section.layer h2')?.textContent).toContain('Layer 1 of 1')
    expect(document.querySelectorAll('article.file').length).toBe(3)
    // The second hunk of src/app.ts belongs to no layer here, so no cross-layer link is drawn.
    expect(document.querySelector('.more-hunks')).toBeNull()
    expect(progressSummary(noOther, state)).toEqual({ done: 0, total: 1, percent: 0 })
  })
})

describe('PR #278 fixture render', () => {
  it('renders every layer, card, point, and test map without a console error', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const semantic = fixture.layers.filter(l => l.kind !== 'other')
    document.body.innerHTML = renderRail(fixture, state) + renderLayers(fixture, fixture.files, state)
    expect(document.querySelectorAll('section.layer').length).toBe(semantic.length)
    expect(document.querySelectorAll('section.panel#layer-other').length).toBe(1)
    expect(document.querySelectorAll('article.file').length).toBe(
      fixture.layers.reduce((n, l) => n + l.files.length, 0)
    )
    expect(document.querySelectorAll('.testmap').length).toBe(semantic.filter(l => l.tests.length > 0).length)
    expect(document.querySelectorAll('.tree .layers a').length).toBe(semantic.length)
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it.skipIf(!liveDiffAvailable)(
    'hydrates every card from the live diff of refs/pr/278/head',
    async () => {
      const { collectDiffs } = await import('../../src/git/diff-collector.js')
      const live = await collectDiffs(repoGit, fixture.pr.mergeBaseSha, fixture.pr.headSha)
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      document.body.innerHTML = renderLayers(fixture, fixture.files, state)
      const rendered = hydrateAll(document, {
        artifact: fixture,
        headSha: fixture.pr.headSha,
        mergeBaseSha: fixture.pr.mergeBaseSha,
        files: fixture.files,
        patches: toPatchMap(live),
        comments: [],
        state,
        now: NOW,
      })
      expect(rendered).toBe(document.querySelectorAll('article.file').length)
      expect(document.querySelectorAll('table.diff').length).toBe(
        fixture.files.reduce((n, f) => n + f.hunks.length, 0)
      )
      expect(document.querySelectorAll('tr.ifind').length).toBe(fixture.points.length)
      expect(document.querySelectorAll('tr.annot').length).toBe(
        fixture.layers.reduce((n, l) => n + l.files.reduce((m, f) => m + f.annotations.length, 0), 0)
      )
      expect(document.querySelectorAll('tr.is-approx').length).toBe(0)
      expect(errors).not.toHaveBeenCalled()
      errors.mockRestore()
    },
    30_000
  )
})

describe('the ask command on a card', () => {
  it('appears with the target once the AI Chat pane is on', () => {
    setChatEnabled(true)
    try {
      document.body.innerHTML = renderLayers(artifact, files, state, comments)
      const layerAsk = document.querySelector('.layer-ctl [data-act="ask"]')
      expect(layerAsk?.textContent).toBe('ask about this layer')
      expect(layerAsk?.getAttribute('data-ask-layer')).toBe('run-path')
      const fileAsk = document.querySelector('article.file [data-act="ask"]')
      expect(fileAsk?.getAttribute('data-ask-path')).toBe('src/app.ts')
      // A layer's ask opens the quick questions; a file's asks at once, without them.
      expect(layerAsk?.hasAttribute('data-ask')).toBe(true)
      expect(fileAsk?.hasAttribute('data-ask')).toBe(false)
    } finally {
      setChatEnabled(false)
    }
  })
})

describe('the reading level', () => {
  /** The synthetic canvas with one moderate fold over the body of the test it changes. */
  function leveledArtifact() {
    return {
      ...artifact,
      layers: artifact.layers.map(layer => ({
        ...layer,
        files: layer.files.map(f =>
          f.path === 'src/app.test.ts'
            ? {
                ...f,
                folds: [
                  {
                    title: 'runs',
                    side: /** @type {const} */ ('new'),
                    startLine: 3,
                    endLine: 4,
                    level: /** @type {const} */ ('moderate'),
                  },
                ],
              }
            : f
        ),
      })),
    }
  }

  afterEach(() => {
    setFoldLevel(document.body, 'light')
    setRenderContext(null)
  })

  it('opens at light and folds the moderate range only once the reader raises the level', () => {
    const leveled = leveledArtifact()
    const context = { ...ctx(), artifact: leveled }
    setRenderContext(context)
    document.body.innerHTML = renderLayers(leveled, files, state)
    hydrateAll(document.body, context)

    expect(getFoldLevel()).toBe('light')
    expect(document.querySelector('#file-src_app_test_ts .code-fold:not([hidden])')).toBeNull()

    setFoldLevel(document.body, 'moderate')
    expect(getFoldLevel()).toBe('moderate')
    expect(document.querySelector('#file-src_app_test_ts .code-fold .fold-title')?.textContent).toBe('runs')

    setFoldLevel(document.body, 'light')
    expect(document.querySelector('#file-src_app_test_ts .code-fold:not([hidden])')).toBeNull()
  })

  it('changes the level without redrawing a card, so an open composer keeps its draft', () => {
    const leveled = leveledArtifact()
    const context = { ...ctx(), artifact: leveled }
    setRenderContext(context)
    document.body.innerHTML = renderLayers(leveled, files, state)
    hydrateAll(document.body, context)
    const card = document.querySelector('#file-src_app_test_ts')
    const table = card?.querySelector('table.diff')
    const draft = document.createElement('tr')
    draft.innerHTML = '<td><textarea></textarea></td>'
    table?.querySelector('tr')?.after(draft)
    const textarea = draft.querySelector('textarea')
    if (textarea !== null) {
      textarea.value = 'half a comment'
    }

    setFoldLevel(document.body, 'moderate')
    setFoldLevel(document.body, 'aggressive')

    expect(card?.querySelector('table.diff')).toBe(table)
    expect(draft.isConnected).toBe(true)
    expect(draft.hidden).toBe(false)
    expect(textarea?.value).toBe('half a comment')
  })

  it('folds nothing in a card with a thread, and counts nothing hidden there', () => {
    /** @param {import('./contract-types.js').LayerFile} f */
    const folded = f =>
      f.path === 'src/app.ts'
        ? {
            ...f,
            folds: [
              {
                title: 'the rest',
                side: /** @type {const} */ ('new'),
                startLine: 1,
                endLine: 2,
                level: /** @type {const} */ ('light'),
              },
            ],
          }
        : f
    const leveled = {
      ...artifact,
      layers: artifact.layers.map(layer => ({ ...layer, files: layer.files.map(folded) })),
    }
    const layer = leveled.layers.find(l => l.files.some(f => f.path === 'src/app.ts'))
    if (layer === undefined) {
      throw new Error('missing layer')
    }

    for (const discussion of [[], comments]) {
      const context = { ...ctx(), artifact: leveled, comments: discussion }
      setRenderContext(context)
      document.body.innerHTML = renderLayers(leveled, files, state, discussion)
      hydrateAll(document.body, context)
      const titles = document.querySelectorAll(
        `article.file[data-layer="${layer.id}"][data-path="src/app.ts"] .code-fold:not([hidden])`
      )
      const { hidden } = layerHiddenLines(layer, context, 'light')
      expect([titles.length, hidden > 0]).toEqual(discussion.length === 0 ? [1, true] : [0, false])
    }
  })

  it('refreshes nothing before the page has a render context', () => {
    setRenderContext(null)
    document.body.innerHTML = renderLayers(artifact, files, state)
    const before = document.body.innerHTML
    refreshFolds(document.body)
    expect(document.body.innerHTML).toBe(before)
  })

  it('counts the hidden lines of each layer in its Files heading', () => {
    const leveled = leveledArtifact()
    const context = { ...ctx(), artifact: leveled }
    setRenderContext(context)
    document.body.innerHTML = renderLayers(leveled, files, state)

    const counter = document.querySelector('#layer-run-path .fold-count')
    expect(counter?.textContent).toBe('')

    setFoldLevel(document.body, 'moderate')
    expect(counter?.textContent).toContain('2 of ')
    expect(counter?.textContent).toContain(' lines hidden')
  })
})

it('adds a submitted thread once while leaving lazy cards and unrelated drafts alone', async () => {
  const { refreshCardDecorations } = await import('./layers.js')
  const context = { ...ctx(), comments: [] }
  document.body.innerHTML = renderLayers(artifact, files, state)
  const app = /** @type {HTMLElement} */ (document.querySelector('#file-src_app_ts'))
  hydrateFileCard(app, context)
  const posted = {
    ...comments[0],
    id: 999,
    author: 'octocat',
    body: 'New receipt',
    path: 'src/app.ts',
    line: 4,
    originalLine: 4,
    side: /** @type {const} */ ('new'),
    outdated: false,
    commitId: artifact.pr.headSha,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    url: 'https://github.com/x',
    resolved: false,
  }
  expect(refreshCardDecorations(document.body, context, undefined, [posted])).toBe(1)
  expect(app.querySelectorAll('[data-thread="999"]')).not.toHaveLength(0)
  const html = app.innerHTML
  refreshCardDecorations(document.body, context, new Set(['src/app.ts']), [posted])
  expect(app.innerHTML).toBe(html)
  expect(refreshCardDecorations(document.body, context, new Set(['src/new.ts']), [posted])).toBe(0)
})

it('reopens routine files when the reading level drops and leaves reviewed files collapsed', () => {
  const layer = artifact.layers[0]
  if (!layer) throw new Error('no layer')
  const copy = {
    ...artifact,
    layers: artifact.layers.map(l => ({
      ...l,
      files: l.files.map(f => ({ ...f, collapsed: /** @type {const} */ ('moderate') })),
    })),
  }
  const context = { ...ctx(), artifact: copy, comments: [] }
  setRenderContext(context)
  document.body.innerHTML = renderLayers(copy, files, state)
  try {
    setFoldLevel(document.body, 'moderate')
    const testCard = /** @type {HTMLElement} */ (document.querySelector('#file-src_app_test_ts'))
    expect(testCard.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    setFoldLevel(document.body, 'light')
    expect(testCard.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
    testCard.classList.add('is-reviewed')
    setFoldLevel(document.body, 'aggressive')
    setFoldLevel(document.body, 'light')
    expect(testCard.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    document.querySelector('[data-layer="run-path"]')?.removeAttribute('data-layer')
    refreshFolds(document.body)
  } finally {
    setRenderContext(null)
    setFoldLevel(document.body, 'light')
  }
})

it('with startCollapsed, closes the files a reading level hides whole, and opens none when it drops', () => {
  setStartCollapsed(true)
  const copy = {
    ...artifact,
    layers: artifact.layers.map(l => ({
      ...l,
      files: l.files.map(f => ({ ...f, collapsed: /** @type {const} */ ('moderate') })),
    })),
  }
  const context = { ...ctx(), artifact: copy, comments: [] }
  setRenderContext(context)
  document.body.innerHTML = renderLayers(copy, files, state)
  try {
    const card = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.querySelector(id))
    const isOpen = (/** @type {string} */ id) => !card(id).querySelector('.file-body')?.hasAttribute('hidden')
    // The reader opens the test file and the file that holds an attention point.
    setCardCollapsed(card('#file-src_app_test_ts'), false)
    setCardCollapsed(card('#file-src_app_ts'), false)
    setFoldLevel(document.body, 'light')
    expect(isOpen('#file-src_app_test_ts')).toBe(true)
    setFoldLevel(document.body, 'moderate')
    expect(isOpen('#file-src_app_test_ts')).toBe(false)
    // A file with an attention point never closes whole.
    expect(isOpen('#file-src_app_ts')).toBe(true)
    // Lowering the level opens nothing.
    setFoldLevel(document.body, 'light')
    expect(isOpen('#file-src_app_test_ts')).toBe(false)
    expect(isOpen('#file-src_new_name_ts')).toBe(false)
    // A card that names no file of the canvas is left as the reader had it.
    setCardCollapsed(card('#file-src_new_name_ts'), false)
    card('#file-src_new_name_ts').removeAttribute('data-layer')
    setFoldLevel(document.body, 'moderate')
    expect(isOpen('#file-src_new_name_ts')).toBe(true)
    document.querySelector('[data-layer="run-path"]')?.removeAttribute('data-layer')
    refreshFolds(document.body)
  } finally {
    setRenderContext(null)
    setFoldLevel(document.body, 'light')
    setStartCollapsed(false)
  }
})

it('links to Other when it holds several more chunks of a split file', () => {
  const entry = files[0]
  const layer = artifact.layers[0]
  const other = artifact.layers[1]
  if (!entry || !layer || !other) throw new Error('missing split-file fixture')
  const index = new Map(entry.hunks.map(h => [h.id, { layer: other, index: 1 }]))
  expect(
    elsewhereHtml({ path: entry.path, hunks: [], isTest: false, annotations: [] }, entry, layer, index)
  ).toBe('<div class="more-hunks">2 more chunks in <a href="#layer-other">Other changes</a></div>')
})
