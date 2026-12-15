// @ts-check
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { emptyState } from '../../src/contract/state.js'
import { toPatchMap } from '../../src/git/diff-collector.js'
import { mapReviewComment } from '../../src/github/comments.js'
import {
  GH_REVIEW_COMMENTS,
  SYNTHETIC_FILES,
  syntheticArtifact,
  withMarkdownTitles,
} from '../../src/testing/synthetic.js'
import { setRenderContext } from './layers.js'
import { applyFolds, dotColor, fileNameHtml, refreshRail, renderRail } from './rail.js'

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

describe('rail', () => {
  it('lists overview, layers with dots, and Other muted', () => {
    document.body.innerHTML = renderRail(artifact, state)
    const items = [...document.querySelectorAll('.tree a')]
    expect(items.map(a => a.getAttribute('href'))).toEqual(['#overview', '#layer-run-path', '#layer-other'])
    expect(items[0]?.getAttribute('aria-current')).toBe('location')
    expect(items[0]?.querySelector('.m')?.textContent).toBe('3 open attention points')
    expect(items[1]?.querySelector('.dot')?.getAttribute('aria-label')).toBe('not started')
    expect(items[1]?.querySelector('.dot')?.getAttribute('style')).toBe('--dc:var(--s1)')
    expect(items[1]?.querySelector('.m')?.textContent).toBe('3 files · schema')
    expect(document.querySelector('li.other .m')?.textContent).toBe('3 files, ignored')
    expect(dotColor(7)).toBe('var(--s2)')
    // The layers' titles render their Markdown.
    document.body.innerHTML = renderRail(withMarkdownTitles(artifact), state)
    expect(document.querySelector('a[href="#layer-run-path"] .t')?.innerHTML).toBe('Run <code>path</code>')
    expect(document.querySelector('li.other .t')?.innerHTML).toBe('Other <strong>changes</strong>')
  })

  it('shows partial and done dots and the active item', () => {
    const partial = { ...state, reviewed: { 'layer:run-path/file:src_app_ts': /** @type {const} */ (true) } }
    document.body.innerHTML = renderRail(artifact, partial, { activeId: 'layer-run-path' })
    const a = document.querySelector('a[href="#layer-run-path"]')
    expect(a?.getAttribute('aria-current')).toBe('location')
    expect(a?.querySelector('.dot')?.className).toBe('dot half')
    expect(a?.querySelector('.m')?.textContent).toBe('1 of 3 files · schema')
    const done = { ...state, reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
    document.body.innerHTML = renderRail(artifact, done)
    expect(document.querySelector('a[href="#layer-run-path"] .dot')?.className).toBe('dot on')
    document.body.innerHTML = renderRail(
      {
        ...artifact,
        layers: artifact.layers.filter(l => l.kind !== 'other'),
        points: artifact.points.slice(0, 1),
      },
      state
    )
    expect(document.querySelector('li.other')).toBeNull()
    expect(document.querySelector('a[href="#overview"] .m')?.textContent).toBe('1 open attention point')
  })

  it('shows the lines each layer adds and removes next to its file count, after a state change too', () => {
    setRenderContext(ctx())
    document.body.innerHTML = renderRail(artifact, state)
    const stat = document.querySelector('a[href="#layer-run-path"] .diffstat')
    expect(stat?.getAttribute('title')).toBe('code +3 −2 · tests +2 −1')
    expect(document.querySelector('a[href="#layer-run-path"] .m')?.textContent).toBe(
      '3 files · +5 −3 (code +3 −2 · tests +2 −1) · schema'
    )
    expect(document.querySelector('li.other .m')?.textContent).toBe('3 files, ignored')
    const partial = { ...state, reviewed: { 'layer:run-path/file:src_app_ts': /** @type {const} */ (true) } }
    expect(refreshRail(document, artifact, partial)).toBe(true)
    expect(document.querySelector('a[href="#layer-run-path"] .m')?.textContent).toBe(
      '1 of 3 files · +5 −3 (code +3 −2 · tests +2 −1) · schema'
    )
    setRenderContext(null)
  })

  /**
   * The rail of the one-point view, drawn as the page draws it: the layers' rail, marked for the
   * points view, then drawn again.
   * @param {import('./contract-types.js').ReviewArtifact} canvas
   */
  function pointsRail(canvas) {
    document.body.innerHTML = renderRail(canvas, state, { switchable: true, list: 'points' })
  }

  /** The switch's buttons: each one's label, view, and whether it is pressed. */
  const pressed = () =>
    [...document.querySelectorAll('.rail-view button')].map(button => [
      button.textContent,
      button.getAttribute('data-view'),
      button.getAttribute('aria-pressed'),
    ])

  it('lists the points under their layers in the one-point view, and dims one acted on', () => {
    pointsRail(artifact)
    const group = () =>
      [...document.querySelectorAll('.rail-points li')].map(li =>
        li.classList.contains('pt-layer')
          ? `[${li.querySelector('.t')?.textContent}]`
          : li.querySelector('a')?.getAttribute('href')
      )
    expect(group()).toEqual(['[Run path]', '#point-p-1', '[Other changes]', '#point-p-2', '#point-p-3'])
    expect(document.querySelector('a[href="#point-p-1"] .lv.decide')).not.toBeNull()
    // Titles render their Markdown in the rail too.
    const p1 = artifact.points[0]
    const l1 = artifact.layers[0]
    if (p1 === undefined || l1 === undefined) throw new Error('fixture changed')
    pointsRail({
      ...artifact,
      layers: [{ ...l1, title: 'How `run()` adds' }, ...artifact.layers.slice(1)],
      points: [{ ...p1, title: 'Sum **instead** of product' }, ...artifact.points.slice(1)],
    })
    expect(document.querySelector('.rail-points .pt-layer .t')?.innerHTML).toBe('How <code>run()</code> adds')
    expect(document.querySelector('a[href="#point-p-1"] .t')?.innerHTML).toBe(
      'Sum <strong>instead</strong> of product'
    )
    pointsRail(artifact)
    // A layer's heading leads to the layer's opening stop.
    expect(document.querySelector('.rail-points .pt-layer a')?.getAttribute('href')).toBe('#layer-run-path')
    const dismissed = { ...state, dismissed: { 'fp-2': { at: 'x' } } }
    expect(refreshRail(document, artifact, dismissed)).toBe(true)
    expect(group()).toEqual(['[Run path]', '#point-p-1', '[Other changes]', '#point-p-2', '#point-p-3'])
    expect(
      document.querySelector('a[href="#point-p-2"]')?.parentElement?.classList.contains('is-handled')
    ).toBe(true)
    expect(
      document.querySelector('a[href="#point-p-1"]')?.parentElement?.classList.contains('is-handled')
    ).toBe(false)
  })

  it('has no points group in the other views', () => {
    document.body.innerHTML = renderRail(artifact, state)
    expect(document.querySelector('.rail-points')).toBeNull()
    expect(refreshRail(document, artifact, state)).toBe(true)
    expect(document.querySelector('.rail-points')).toBeNull()
  })

  it('shows the points, the layers or the files, under a switch that presses the one shown', () => {
    pointsRail(artifact)
    expect(pressed()).toEqual([
      ['Attention points', 'points', 'true'],
      ['Layers', 'layers', 'false'],
      ['Files', 'files', 'false'],
    ])
    expect(document.querySelector('.layers')).toBeNull()
    expect(document.querySelector('li.other')).toBeNull()
    document.body.innerHTML = renderRail(artifact, state, { switchable: true })
    expect(pressed()).toEqual([
      ['Attention points', 'points', 'false'],
      ['Layers', 'layers', 'true'],
      ['Files', 'files', 'false'],
    ])
    expect(document.querySelector('.layers')).not.toBeNull()
    document.body.innerHTML = renderRail(artifact, state, { switchable: true, list: 'files' })
    expect(pressed()).toEqual([
      ['Attention points', 'points', 'false'],
      ['Layers', 'layers', 'false'],
      ['Files', 'files', 'true'],
    ])
    expect(document.querySelector('.layers')).toBeNull()
    expect(document.querySelector('li.other')).toBeNull()
    expect(document.querySelector('.rail-files')).not.toBeNull()
    // A page that does not read by attention points offers the layers and the files alone, and
    // keeps that when the rail is drawn again.
    document.body.innerHTML = renderRail(artifact, state)
    expect(pressed()).toEqual([
      ['Layers', 'layers', 'true'],
      ['Files', 'files', 'false'],
    ])
    refreshRail(document, artifact, state)
    expect(pressed()).toEqual([
      ['Layers', 'layers', 'true'],
      ['Files', 'files', 'false'],
    ])
  })

  it('keeps the keyboard on the switch or link it was on when the rail is drawn again', () => {
    pointsRail(artifact)
    const button = (/** @type {string} */ view) => document.querySelector(`.rail-view [data-view="${view}"]`)
    const layers = button('layers')
    if (layers instanceof HTMLElement) layers.focus()
    document.querySelector('nav.rail')?.setAttribute('data-list', 'layers')
    refreshRail(document, artifact, state)
    expect(document.activeElement).toBe(button('layers'))
    expect(document.activeElement).not.toBe(layers)
    const link = document.querySelector('nav.rail a[href="#layer-run-path"]')
    if (link instanceof HTMLElement) link.focus()
    refreshRail(document, artifact, state)
    expect(document.activeElement?.getAttribute('href')).toBe('#layer-run-path')
    // Focus elsewhere on the page stays there.
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    refreshRail(document, artifact, state)
    expect(document.activeElement).toBe(outside)
  })

  it('keeps its lists where the reader scrolled them when the rail is drawn again', () => {
    document.body.innerHTML = renderRail(artifact, state, { list: 'files' })
    const nav = document.querySelector('nav.rail')
    const strip = () => document.querySelector('nav.rail .tree')
    const list = () => document.querySelector('nav.rail .rail-files')
    const before = list()
    if (!(nav instanceof HTMLElement && before !== null)) {
      throw new Error('missing rail')
    }
    nav.scrollTop = 300
    if (strip() !== null) /** @type {Element} */ (strip()).scrollLeft = 120
    before.scrollTop = 80
    refreshRail(document, artifact, state)
    expect(list()).not.toBe(before)
    expect(nav.scrollTop).toBe(300)
    expect(strip()?.scrollLeft).toBe(120)
    expect(list()?.scrollTop).toBe(80)
  })

  it('lists the changed files as a folder tree in the Files index', () => {
    setRenderContext(ctx())
    document.body.innerHTML = renderRail(artifact, state, { list: 'files' })
    const rows = [...document.querySelectorAll('.rail-files li')].map(li =>
      li.classList.contains('dir-row')
        ? `${li.getAttribute('style')} ${li.textContent}`
        : `${li.getAttribute('style')} ${li.querySelector('.fl')?.getAttribute('href') ?? '(no link)'}`
    )
    expect(rows).toEqual([
      '--depth:0 assets/',
      '--depth:1 (no link)',
      '--depth:0 bin/',
      '--depth:1 (no link)',
      '--depth:0 src/',
      '--depth:1 #file:src/app.test.ts',
      '--depth:1 #file:src/app.ts',
      '--depth:1 #file:src/gone.ts',
      '--depth:1 #file:src/new-name.ts',
      '--depth:1 #file:src/new.ts',
    ])
    // The overview starts marked, as in the layers; the scrollspy follows the page from there.
    expect(document.querySelector('nav.rail')?.getAttribute('data-list')).toBe('files')
    expect(document.querySelector('nav.rail a[aria-current]')?.getAttribute('href')).toBe('#overview')
    const row = (/** @type {string} */ path) =>
      document.querySelector(`a[href="#file:${path}"]`)?.closest('li')
    // Each file's status, as a letter and in words for a screen reader.
    const status = (/** @type {string} */ path) => row(path)?.querySelector('.st')?.getAttribute('title')
    expect(['src/app.ts', 'src/gone.ts', 'src/new-name.ts', 'src/new.ts'].map(status)).toEqual([
      'modified',
      'deleted',
      'renamed',
      'added',
    ])
    expect(row('src/new.ts')?.querySelector('.st')?.textContent).toBe('added ')
    expect(row('src/new.ts')?.querySelector('.st svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelector('.rail-files li:nth-child(2) .st')?.getAttribute('title')).toBe('binary')
    // The tree shows the name, its folders kept for a screen reader; a rename shows its new name.
    expect(row('src/app.ts')?.querySelector('.fl')?.textContent).toBe('modified src/app.ts')
    expect(row('src/new-name.ts')?.querySelector('.fp')?.innerHTML).toBe(
      '<span class="dirs"><bdi><span class="same">src/</span></bdi></span><span class="base"><span class="bh">new-name</span><span class="bt">.ts</span></span>'
    )
    // A mark per layer that holds a part of the file, in the layer's color, going to that part.
    const marks = (/** @type {string} */ path) =>
      [...(row(path)?.querySelectorAll('.mk') ?? [])].map(mk => [
        mk.getAttribute('href'),
        mk.getAttribute('aria-label'),
        mk.getAttribute('style'),
        mk.className,
      ])
    expect(marks('src/app.ts')).toEqual([
      ['#file-src_app_ts', 'Layer 1 · Run path', '--dc:var(--s1)', 'mk'],
      ['#file-src_app_ts-other', 'Other changes, ignored', null, 'mk other'],
    ])
    // Its open points, as the level that asks most of the reader.
    expect(row('src/app.ts')?.querySelector('.lv.decide')?.getAttribute('aria-label')).toBe(
      '2 open attention points'
    )
    expect(row('src/gone.ts')?.querySelector('.lv.fyi')?.getAttribute('aria-label')).toBe(
      '1 open attention point'
    )
    expect(row('src/new.ts')?.querySelector('.lv')).toBeNull()
    // A file held only by the Other layer reads as ignored; one with no chunk has nothing to go to, at full strength.
    expect(row('src/new.ts')?.className).toBe('file-row ignored')
    const binary = document.querySelector('.rail-files li:nth-child(2)')
    expect(binary?.className).toBe('file-row')
    expect(binary?.querySelector('a')).toBeNull()
    expect(binary?.querySelector('.fl')?.getAttribute('title')).toBe(
      'assets/logo.png: no chunk to show on this canvas'
    )
    setRenderContext(null)
  })

  it('shows a file reviewed once each of its parts in semantic layers is, after a state change too', () => {
    setRenderContext(ctx())
    document.body.innerHTML = renderRail(artifact, state, { list: 'files' })
    const app = () => document.querySelector('a[href="#file:src/app.ts"]')?.closest('li')
    expect(app()?.className).toBe('file-row')
    const reviewed = { ...state, reviewed: { 'layer:run-path/file:src_app_ts': /** @type {const} */ (true) } }
    expect(refreshRail(document, artifact, reviewed)).toBe(true)
    expect(app()?.className).toBe('file-row is-reviewed')
    expect(app()?.querySelector('.fl > .sr')?.textContent).toBe(', reviewed')
    expect(app()?.querySelector('.mk')?.className).toBe('mk on')
    expect(app()?.querySelector('.mk')?.getAttribute('aria-label')).toBe('Layer 1 · Run path, reviewed')
    expect(document.querySelector('.layers')).toBeNull()
    setRenderContext(null)
  })

  it('marks the part being read in the Files index, and keeps it through a new drawing', () => {
    setRenderContext(ctx())
    document.body.innerHTML = renderRail(artifact, state, {
      list: 'files',
      activeId: 'file-src_app_ts-other',
    })
    const current = () =>
      [...document.querySelectorAll('nav.rail [aria-current]')].map(a => a.getAttribute('href'))
    expect(current()).toEqual(['#file-src_app_ts-other'])
    expect(
      document.querySelector('.mk[aria-current]')?.closest('li')?.querySelector('.fl')?.getAttribute('href')
    ).toBe('#file:src/app.ts')
    refreshRail(document, artifact, state)
    expect(current()).toEqual(['#file-src_app_ts-other'])
    setRenderContext(null)
  })

  it('shows a moved file by its new name, its old path in the tooltip and read out after the path', () => {
    const moved = artifact.files.map(f =>
      f.path === 'src/new-name.ts'
        ? { ...f, path: 'src/lib/new-name.ts', oldPath: 'src/legacy/old-name.ts' }
        : f
    )
    const canvas = {
      ...artifact,
      files: moved,
      layers: artifact.layers.map(layer => ({
        ...layer,
        files: layer.files.map(lf =>
          lf.path === 'src/new-name.ts' ? { ...lf, path: 'src/lib/new-name.ts' } : lf
        ),
      })),
    }
    setRenderContext({ ...ctx(), artifact: canvas, files: moved })
    document.body.innerHTML = renderRail(canvas, state, { list: 'files' })
    const link = document.querySelector('a[href="#file:src/lib/new-name.ts"]')
    expect(link?.querySelector('.fp')?.innerHTML).toBe(
      '<span class="dirs"><bdi>src/lib/</bdi></span><span class="base"><span class="bh">new-name</span><span class="bt">.ts</span></span>'
    )
    expect(link?.getAttribute('title')).toBe('src/lib/new-name.ts, renamed from src/legacy/old-name.ts')
    expect(link?.textContent).toBe('renamed src/lib/new-name.ts, from src/legacy/old-name.ts')
    setRenderContext(null)
  })

  it('folds a folder’s rows and keeps the folds through a new drawing', () => {
    setRenderContext(ctx())
    document.body.innerHTML = renderRail(artifact, state, { list: 'files' })
    // A new drawing replaces the list, so each look finds it again.
    const list = () => {
      const el = document.querySelector('.rail-files')
      if (el === null) throw new Error('no list')
      return el
    }
    const shown = () =>
      [...list().querySelectorAll('li:not(.folded-away)')].map(
        li => li.querySelector('.dl')?.textContent ?? li.querySelector('.fl')?.getAttribute('title')
      )
    const fold = (/** @type {string} */ dir) =>
      list().querySelector(`[data-dir="${dir}"]`)?.setAttribute('aria-expanded', 'false')
    expect(list().querySelector('[data-dir="src/"]')?.getAttribute('title')).toBe('src/')
    fold('src/')
    applyFolds(list())
    expect(shown()).toEqual([
      'assets/',
      'assets/logo.png: no chunk to show on this canvas',
      'bin/',
      'bin/run.sh: no chunk to show on this canvas',
      'src/',
    ])
    fold('assets/')
    expect(refreshRail(document, artifact, state)).toBe(true)
    expect(shown()).toEqual(['assets/', 'bin/', 'bin/run.sh: no chunk to show on this canvas', 'src/'])
    setRenderContext(null)
  })

  it('keeps a folder folded inside a folded one folded when the outer one opens', () => {
    document.body.innerHTML = `<ul class="rail-files">
      <li class="dir-row" style="--depth:0"><button data-dir="a/" aria-expanded="false"></button></li>
      <li class="dir-row" style="--depth:1"><button data-dir="a/b/" aria-expanded="false"></button></li>
      <li id="deep" style="--depth:2"></li><li id="in-a" style="--depth:1"></li>
      <li id="top" style="--depth:0"></li></ul>`
    const list = document.querySelector('.rail-files')
    if (list === null) throw new Error('no list')
    const away = () =>
      [...list.querySelectorAll('.folded-away')].map(
        li => li.id || li.querySelector('button')?.getAttribute('data-dir')
      )
    applyFolds(list)
    expect(away()).toEqual(['a/b/', 'deep', 'in-a'])
    list.querySelector('[data-dir="a/"]')?.setAttribute('aria-expanded', 'true')
    applyFolds(list)
    expect(away()).toEqual(['deep'])
  })

  it('names a file’s check points once its decide point is acted on, and a rename at the top', () => {
    const renamed = artifact.files.map(f =>
      f.path === 'src/new-name.ts' ? { ...f, path: 'new-name.ts', oldPath: 'old-name.ts' } : f
    )
    setRenderContext({ ...ctx(), files: renamed })
    const dismissed = { ...state, dismissed: { 'fp-1': { at: 'x' } } }
    document.body.innerHTML = renderRail(artifact, dismissed, { list: 'files' })
    expect(document.querySelector('a[href="#file:src/app.ts"] .lv.check')?.getAttribute('aria-label')).toBe(
      '1 open attention point'
    )
    expect(document.querySelector('.rail-files li:last-child .fp')?.innerHTML).toBe(
      '<span class="base"><span class="bh">new-name</span><span class="bt">.ts</span></span>'
    )
    setRenderContext(null)
  })

  it('lists the files the layers hold without a render context, and a file at the top of the repository', () => {
    const top = {
      ...artifact,
      layers: artifact.layers.map((layer, i) =>
        i === 0
          ? {
              ...layer,
              files: [
                ...layer.files,
                { path: 'README.md', hunks: ['README_md#1'], isTest: false, annotations: [] },
              ],
            }
          : layer
      ),
    }
    document.body.innerHTML = renderRail(top, state, { list: 'files' })
    const readme = document.querySelector('a[href="#file:README.md"]')
    expect(readme?.closest('li')?.getAttribute('style')).toBe('--depth:0')
    expect(readme?.querySelector('.fp')?.innerHTML).toBe(
      '<span class="base"><span class="bh">README</span><span class="bt">.md</span></span>'
    )
    // Without the diff no status is known: the place for it stays empty.
    expect(readme?.querySelector('.st')?.outerHTML).toBe('<span class="st"></span>')
    expect(document.querySelectorAll('.rail-files .fl').length).toBe(6)
  })

  it('offers the layers and the files alone, in either view, for a canvas without points', () => {
    const pointless = { ...artifact, points: [] }
    for (const points of [false, true]) {
      if (points) {
        pointsRail(pointless)
      } else {
        document.body.innerHTML = renderRail(pointless, state)
      }
      expect(pressed()).toEqual([
        ['Layers', 'layers', 'true'],
        ['Files', 'files', 'false'],
      ])
      expect(document.querySelector('.layers')).not.toBeNull()
    }
  })
})

describe('fileNameHtml', () => {
  /** The part that always shows. */
  const kept = (/** @type {string} */ name) => {
    document.body.innerHTML = fileNameHtml(name)
    return [document.querySelector('.bh')?.textContent, document.querySelector('.bt')?.textContent ?? null]
  }

  it('keeps the extension and the dotted parts before it, up to twelve characters, for the end', () => {
    // What tells a test from its module stays in sight.
    expect(kept('tracked-file-upload.test.ts')).toEqual(['tracked-file-upload', '.test.ts'])
    expect(kept('tracked-file-upload.ts')).toEqual(['tracked-file-upload', '.ts'])
    expect(kept('migration.integration.test.ts')).toEqual(['migration.integration', '.test.ts'])
    expect(kept('vercel-deploy-reusable.yml')).toEqual(['vercel-deploy-reusable', '.yml'])
    // A dot that starts the name is not an extension.
    expect(kept('.env.example')).toEqual(['.env', '.example'])
    expect(kept('.gitignore')).toEqual(['.gitignore', null])
  })

  it('cuts a name with no extension short enough at its end', () => {
    expect(kept('Makefile')).toEqual(['Makefile', null])
    expect(kept('photo.some-long-extension')).toEqual(['photo.some-long-extension', null])
  })

  it('escapes the name', () => {
    expect(fileNameHtml('a<b>.ts')).toBe(
      '<span class="base"><span class="bh">a&lt;b&gt;</span><span class="bt">.ts</span></span>'
    )
  })
})
