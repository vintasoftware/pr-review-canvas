// @ts-check
// The layer sections and the file cards. A layer section holds the judgment text
// (rationale, decisions, check by hand), its test map, its attention point cards, and its files.
// A file card shows only the hunks of its layer; the diff is rendered lazily by <pr-file> from
// the shared render context.
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
/** @typedef {import('./contract-types.js').Layer} Layer */
/** @typedef {import('./contract-types.js').LayerFile} LayerFile */
/** @typedef {import('./contract-types.js').Point} Point */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
/** @typedef {import('./contract-types.js').ReviewComment} ReviewComment */
/** @typedef {import('./threads.js').Thread} Thread */
import { cssEscape } from './anchors.js'
import { askButtonHtml } from './ask.js'
import { applyCodeFolds, holdFolds, setCodeFoldLevel, wireFoldReveal } from './code-folds.js'
import { runCommand } from './commands.js'
import { diagramPlaceholderHtml } from './diagram.js'
import { applyDecorations, holdDecorations, refreshPendingRows, insertThreadRow } from './diff-decorations.js'
import { diffHeight, diffRows, renderDiff } from './diff-renderer.js'
import { drawnDiffLayout } from './diff-layouts.js'
import { chevronHtml, detailsSummaryHtml, esc } from './dom.js'
import { collapsesAt, DEFAULT_FOLD_LEVEL, hiddenLines } from './fold-levels.js'
import { hunkForLine } from './hunks.js'
import { getInlineHide } from './inline-hide.js'
import { layerAnchorId, pointAnchorId, sanitizeKey } from './keys.js'
import { renderMarkdown, titleHtml } from './markdown.js'
import { cardIds } from './nav.js'
import { writtenOn } from './diff-identity.js'
import { pendingForPath } from './pending.js'
import { openPoints, pointCardHtml, pointCountText, pointsDensityToggleHtml, postedUrls } from './points.js'
import { isReviewed, layerProgress, marksOf } from './progress.js'
import { foldCountText } from './reading-level.js'
import { hasRenderedView, showView, viewSwitchHtml } from './rich-diff.js'
import { anchorKey, buildThreads } from './threads.js'

/**
 * `headSha` and `mergeBaseSha` are the diff on screen, which the drafts drawn on it belong to.
 * @typedef {{
 *   artifact: ReviewArtifact,
 *   files: ReadonlyArray<FileEntry>,
 *   patches: Record<string, string> | null,
 *   headSha: string,
 *   mergeBaseSha: string,
 *   comments: ReadonlyArray<ReviewComment>,
 *   state: PrState,
 *   now: Date,
 *   readFile?: import('./rich-diff.js').ReadFile,
 * }} RenderContext
 */

/**
 * How much code the reader hides. Page state: a review opens at the level saved in the settings
 * file, light until the reader picks another, and the control or the `f` key changes it for this
 * page only, so the file holds a default rather than the last thing the reader did.
 * @type {import('./contract-types.js').FoldLevel}
 */
let foldLevel = DEFAULT_FOLD_LEVEL

export function getFoldLevel() {
  return foldLevel
}

/**
 * Whether the page opens with only its first layer open and every file closed, from the
 * `startCollapsed` setting. Off, every layer and file opens but those marked reviewed or hidden
 * whole by the reading level.
 */
let startCollapsed = false

/** @param {boolean} value */
export function setStartCollapsed(value) {
  startCollapsed = value
}

export function getStartCollapsed() {
  return startCollapsed
}

/** @type {RenderContext | null} */
let renderContext = null

/**
 * The canvas the page draws, and the files and commits its diff comes from: the PR's own for a
 * ready canvas, the canvas's own for an outdated one the reader chose to open, since it describes
 * its own commit. Null when the page draws no canvas. The page and its header both ask this, so
 * they agree on which diff is on screen.
 * @param {import('./contract-types.js').PrBundle} bundle
 * @param {boolean} viewStale whether the reader opened an outdated canvas
 * @returns {{ artifact: ReviewArtifact, files: FileEntry[], on: { headSha: string, mergeBaseSha: string } } | null}
 */
export function drawnCanvas(bundle, viewStale) {
  const { artifact } = bundle
  if (artifact === undefined) {
    return null
  }
  if (bundle.status === 'ready') {
    return { artifact, files: bundle.files, on: bundle.pr }
  }
  return bundle.status === 'stale' && viewStale ? { artifact, files: artifact.files, on: artifact.pr } : null
}

/** @param {RenderContext | null} ctx */
export function setRenderContext(ctx) {
  renderContext = ctx
}

/** @type {((card: HTMLElement) => void) | null} */
let cardRenderedHook = null

/**
 * Runs after a file card draws its diff, so whatever a card needs after it exists is applied to
 * the cards that are drawn later too.
 * @param {((card: HTMLElement) => void) | null} fn
 */
export function setCardRenderedHook(fn) {
  cardRenderedHook = fn
}

export function getRenderContext() {
  return renderContext
}

/**
 * Keeps the context in step with the local state, so a card drawn later shows the threads the
 * reader hid and the points they dismissed.
 * @param {PrState} state
 */
export function updateRenderState(state) {
  if (renderContext !== null) {
    renderContext = { ...renderContext, state }
  }
}

/** @param {ReadonlyArray<FileEntry>} files */
export function pathSet(files) {
  return new Set(files.map(f => f.path))
}

/**
 * Layer title per hunk id, so a file card can say "2 more chunks in layer 4".
 * @param {ReviewArtifact} artifact
 * @returns {Map<string, { layer: Layer, index: number }>}
 */
export function hunkLayerIndex(artifact) {
  /** @type {Map<string, { layer: Layer, index: number }>} */
  const out = new Map()
  artifact.layers.forEach((layer, index) => {
    for (const f of layer.files) {
      for (const id of f.hunks) {
        out.set(id, { layer, index })
      }
    }
  })
  return out
}

/**
 * "1 file" / "3 files".
 * @param {number} n
 */
export function fileCount(n) {
  return `${n} ${n === 1 ? 'file' : 'files'}`
}

/**
 * The attention point publish made for a missing behavior: in the behavior's layer, on its anchor's
 * file, under its title, the fields that name the point (`testPoints` in `src/review/normalize.ts`).
 * None for a canvas written before entries kept their anchor and title.
 * @param {Layer['tests'][number]} t
 * @param {Layer} layer
 * @param {ReadonlyArray<Point>} points
 */
function missingTestPoint(t, layer, points) {
  const { anchor, title } = t
  if (t.status !== 'missing' || anchor === undefined || title === undefined) {
    return undefined
  }
  return points.find(
    p => p.origin === 'tests' && p.layerId === layer.id && p.path === anchor.path && p.title === title
  )
}

/**
 * @param {Layer} layer
 * @param {ReadonlyArray<Point>} points the canvas's points; a missing behavior's row links to its own
 * @param {ReadonlySet<string>} paths
 */
export function testMapHtml(layer, points, paths) {
  if (layer.tests.length === 0) {
    return ''
  }
  const rows = layer.tests
    .map(t => {
      // A path breaks only after a slash, so the table fits a phone without splitting names.
      const where = t.testPath
        ? `<a class="loc" href="#file:${esc(t.testPath)}">${esc(t.testPath).replaceAll('/', '/<wbr>')}</a>`
        : ''
      // A missing behavior's note is the body of its attention point, so the row links to the
      // point, whose stop shows it in the one-point view, instead of repeating the note.
      const point = missingTestPoint(t, layer, points)
      const note = point
        ? `<div class="muted small"><a href="#${esc(pointAnchorId(point.id))}">See its attention point</a></div>`
        : t.note
          ? `<div class="muted small">${renderMarkdown(t.note, { paths })}</div>`
          : ''
      return `<tr><td>${titleHtml(t.behavior)}${note}</td><td class="st ${t.status}">${esc(t.status)}</td><td>${where}</td></tr>`
    })
    .join('')
  const coverage = testCoverage(layer.tests)
  return (
    `<details class="test-map">${detailsSummaryHtml(`<h3>Tests</h3><span class="pill test-cov ${coverage.level}">${coverage.label}</span>`, 'Toggle tests', 'lbl sub')}` +
    `<table class="testmap"><thead><tr><th scope="col">Behavior</th><th scope="col">Status</th><th scope="col">Test</th></tr></thead><tbody>${rows}</tbody></table></details>`
  )
}

/**
 * How well the layer's tests cover its behaviors, for the label on the closed Tests table. A
 * behavior that needs no test counts toward neither side.
 * @param {ReadonlyArray<{ status: 'covered' | 'missing' | 'not-needed' }>} tests
 * @returns {{ level: 'full' | 'partial' | 'none' | 'not-needed', label: string }}
 */
export function testCoverage(tests) {
  const covered = tests.filter(t => t.status === 'covered').length
  const needed = covered + tests.filter(t => t.status === 'missing').length
  if (needed === 0) return { level: 'not-needed', label: 'no tests needed' }
  if (covered === needed) return { level: 'full', label: 'fully covered' }
  if (covered === 0) return { level: 'none', label: 'not covered' }
  return { level: 'partial', label: `${covered} of ${needed} covered` }
}

/**
 * The layer's diagram, as a placeholder `diagram.js` draws once the page has mermaid.
 * @param {Layer} layer
 */
export function layerDiagramHtml(layer) {
  return layer.diagram === undefined ? '' : diagramPlaceholderHtml(layer.diagram.mermaid, layer.diagram.links)
}

/**
 * "Decisions and trade-offs" and "Check by hand" as labelled prose; each is omitted when absent.
 * @param {Layer} layer
 * @param {ReadonlySet<string>} paths
 */
export function judgmentHtml(layer, paths) {
  const block = /** @param {string} cls @param {string} label @param {string | undefined} text */ (
    cls,
    label,
    text
  ) =>
    text === undefined
      ? ''
      : `<div class="judgment ${cls}"><h3 class="lbl">${label}</h3><div class="prose">${renderMarkdown(text, { paths })}</div></div>`
  return (
    block('decisions', 'Decisions and trade-offs', layer.decisions) +
    block('check-by-hand', 'Check by hand', layer.checkByHand)
  )
}

/**
 * The attention point cards of one layer, in artifact order, under their heading. The two go off the
 * page together when every point of the layer is resolved and hidden.
 * @param {Layer} layer
 * @param {ReadonlyArray<Point>} points
 * @param {ReadonlySet<string>} paths
 * @param {PrState} state
 * @param {ReadonlyMap<string, string>} [posted] point fingerprint → the url it was posted as
 */
export function layerPointsHtml(layer, points, paths, state, posted) {
  const own = points.filter(p => p.layerId === layer.id)
  if (own.length === 0) {
    return ''
  }
  const active = openPoints(own, state).length
  const cards = own.map(p =>
    pointCardHtml(p, posted === undefined ? { paths, state } : { paths, state, posted })
  )
  return `<div class="layer-points"><h3 class="lbl sub">Attention points · <span class="point-count">${pointCountText(active)}</span>${pointsDensityToggleHtml()}</h3><ol class="findings">${cards.join('')}</ol></div>`
}

/**
 * Whether a card stays open whatever its `collapsed` level says: a discussion or an attention
 * point on the file is what the reviewer came to see.
 * @param {LayerFile} lf
 * @param {string} layerId
 * @param {ReviewArtifact} artifact
 * @param {ReadonlySet<string> | undefined} commentPaths paths with a review comment
 * @returns {boolean}
 */
export function cardKeepsOpen(lf, layerId, artifact, commentPaths) {
  return (
    commentPaths?.has(lf.path) === true ||
    artifact.points.some(p => p.path === lf.path && p.layerId === layerId)
  )
}

/**
 * What the counters and the discussion rule read of the page: the canvas, its diff, the comments,
 * and the pending drafts in the state, which belong to `headSha`.
 * @typedef {Pick<RenderContext, 'artifact' | 'files' | 'comments' | 'state' | 'headSha' | 'mergeBaseSha'>} CountContext
 * @typedef {import('./reading-level.js').HiddenCounts} HiddenCounts
 */

/**
 * What the discussion keeps open in one card: a comment or an attention point stops it
 * collapsing, and a thread or a pending draft in its chunks stops every fold. The card's folds and
 * its counter both read this one answer, from the comments and drafts on the page now, so they
 * cannot disagree.
 * @param {LayerFile} lf
 * @param {string} layerId
 * @param {CountContext} ctx
 * @param {ReadonlySet<string>} commentPaths paths with a review comment
 * @returns {import('./fold-levels.js').Discussion}
 */
function cardDiscussion(lf, layerId, ctx, commentPaths) {
  const entry = ctx.files.find(f => f.path === lf.path)
  const hunkIds = new Set(lf.hunks)
  return {
    keepsOpen: cardKeepsOpen(lf, layerId, ctx.artifact, commentPaths),
    discussed:
      entry !== undefined &&
      (threadsForHunks(ctx.comments, entry, hunkIds).length > 0 ||
        draftsForCard(ctx, entry, hunkIds).length > 0),
  }
}

/** @param {CountContext} ctx */
function commentPathsOf(ctx) {
  return new Set(ctx.comments.map(comment => comment.path))
}

/**
 * How many diff lines a level hides in one layer, against what the layer shows in all. Counted
 * from the model, so a card that has not drawn its diff yet still counts, and with the card's own
 * discussion rule.
 * @param {Layer} layer
 * @param {CountContext} ctx
 * @param {import('./contract-types.js').FoldLevel} level
 * @returns {HiddenCounts}
 */
export function layerHiddenLines(layer, ctx, level) {
  const commentPaths = commentPathsOf(ctx)
  let total = 0
  let hidden = 0
  for (const lf of layer.files) {
    const entry = ctx.files.find(f => f.path === lf.path)
    const counts = hiddenLines(lf, entry?.hunks ?? [], level, cardDiscussion(lf, layer.id, ctx, commentPaths))
    total += counts.total
    hidden += counts.hidden
  }
  return { total, hidden }
}

/**
 * The same over every layer, for the hint under the control and the sign-off note.
 * @param {CountContext} ctx
 * @param {import('./contract-types.js').FoldLevel} level
 * @returns {HiddenCounts}
 */
export function canvasHiddenLines(ctx, level) {
  return ctx.artifact.layers.reduce(
    (sum, layer) => {
      const counts = layerHiddenLines(layer, ctx, level)
      return { total: sum.total + counts.total, hidden: sum.hidden + counts.hidden }
    },
    { total: 0, hidden: 0 }
  )
}

/**
 * The card a command belongs to, and the part of it that collapses.
 * @param {Element} el
 * @returns {{ card: HTMLElement, body: HTMLElement, chevron: Element | null } | null}
 */
export function cardOf(el) {
  const card = el.closest('article.file, section.layer')
  const body = card?.querySelector(':scope > .file-body, :scope > .layer-body')
  if (!(card instanceof HTMLElement && body instanceof HTMLElement)) {
    return null
  }
  return { card, body, chevron: card.querySelector(':scope > .file-h > .chev, :scope > .layer-h > .chev') }
}

/**
 * The layers and files that the reader opened or closed, by a press, a key, or a link into them, by id. A page
 * drawn again keeps them so. A mark or a reading level that folds a card takes it out.
 * @type {Map<string, boolean>}
 */
const openedByHand = new Map()

/** What `openByHand` takes, as plain data for the history entry. */
export const handOpened = () => Object.fromEntries(openedByHand)

/**
 * Opens and closes the cards of a page just drawn as the reader left them.
 * @param {ParentNode} root
 * @param {Record<string, boolean>} left
 */
export function openByHand(root, left) {
  for (const [id, open] of Object.entries(left)) {
    const card = root.querySelector(`#${cssEscape(id)}`)
    if (card !== null) setCardOpen(card, open)
  }
}

/**
 * Opens or collapses one card. Nothing else on the card changes, so clicking the chevron never
 * touches the reviewed box and the other way round.
 * @param {Element} el an element inside the card
 * @param {boolean} [collapsed] the state to set; the opposite of the current one when omitted, as the reader's
 *   own press or key does
 */
export function setCardCollapsed(el, collapsed) {
  const parts = cardOf(el)
  if (parts === null) {
    return null
  }
  const next = collapsed ?? !parts.body.hidden
  if (collapsed === undefined) openedByHand.set(parts.card.id, !next)
  else openedByHand.delete(parts.card.id)
  parts.body.toggleAttribute('hidden', next)
  parts.chevron?.setAttribute('aria-expanded', next ? 'false' : 'true')
  parts.chevron?.setAttribute(
    'aria-label',
    chevronLabel(parts.card.matches('section.layer') ? 'layer' : 'file', next)
  )
  return next
}

/**
 * What a card's chevron does when pressed, which changes with the card: a closed one expands.
 * @param {'layer' | 'file'} kind
 * @param {boolean} collapsed
 */
function chevronLabel(kind, collapsed) {
  return `${collapsed ? 'Expand' : 'Collapse'} ${kind}`
}

/**
 * Opens or closes a layer or a file as the reader does. The Other layer wraps its body in a disclosure.
 * @param {Element} target
 * @param {boolean} open
 */
function setCardOpen(target, open) {
  const details = target.matches('pr-layer > section') ? target.querySelector(':scope > details') : null
  if (target.matches('section.layer, article.file')) setCardCollapsed(target, !open)
  else if (details instanceof HTMLDetailsElement) details.open = open
  else return
  openedByHand.set(target.id, open)
}

/** Opens a layer or file the reader navigated to. @param {Element} target */
export const openCard = target => setCardOpen(target, true)

/**
 * Opens the collapsed cards and closed details around whatever the page goes to,
 * so a key or a link never lands on something hidden. Returns the function that stops it.
 * @param {HTMLElement} root
 */
export function wireCardReveal(root) {
  /** @param {Event} event */
  const reveal = event => {
    const target = event.target
    // A resolved point is off the page until the reader shows the resolved ones; a link to it, or
    // into it, shows that one point.
    if (target instanceof Element) {
      target.closest('[data-point].is-resolved')?.setAttribute('data-revealed', '')
      // The sender can leave the card itself as it is.
      if (!(event instanceof CustomEvent) || event.detail?.openTarget !== false) {
        openCard(target)
      }
    }
    for (
      let node = target instanceof Element ? target.parentElement : null;
      node !== null;
      node = node.parentElement
    ) {
      if (node instanceof HTMLDetailsElement) {
        node.open = true
      } else if (node instanceof HTMLElement && node.hidden && node.matches('.file-body, .layer-body')) {
        if (node.parentElement !== null) openCard(node.parentElement)
      } else if (node instanceof HTMLElement && node.hidden && node.matches('.diff-host')) {
        // A card on its rendered view hides the code the link points into.
        const card = node.closest('article.file')
        if (card instanceof HTMLElement) showView(card, 'source')
      }
    }
  }
  // The browser opens and closes the disclosure of Other changes, and tells of it after.
  const disclosed = (/** @type {Event} */ { target }) => {
    if (target instanceof HTMLDetailsElement && target.matches('pr-layer > section > details')) {
      openedByHand.set(/** @type {Element} */ (target.parentElement).id, target.open)
    }
  }
  root.addEventListener('reveal-code', reveal)
  root.addEventListener('toggle', disclosed, true)
  return () => {
    root.removeEventListener('reveal-code', reveal)
    root.removeEventListener('toggle', disclosed, true)
  }
}

/**
 * @param {LayerFile} lf
 * @param {FileEntry | undefined} entry
 * @param {Layer} layer
 * @param {{ hunkIndex: Map<string, { layer: Layer, index: number }>, paths: ReadonlySet<string>, cardId: string, reviewed?: boolean, keepOpen?: boolean }} ctx
 *   `cardId` is the card's id, as the page order names it (`cardIds` in nav.js)
 * @returns {string}
 */
export function renderFileCard(lf, entry, layer, ctx) {
  const key = entry?.key ?? sanitizeKey(lf.path)
  const cardReviewed = ctx.reviewed === true
  const collapsed = startCollapsed || cardReviewed || (collapsesAt(lf, foldLevel) && ctx.keepOpen !== true)
  const id = ctx.cardId
  const pills = entry
    ? `<span class="pill add">+${entry.additions}</span><span class="pill del">&minus;${entry.deletions}</span>`
    : ''
  const status =
    entry && entry.status !== 'modified' ? `<span class="status">${esc(entry.status)}</span>` : ''
  const path =
    entry?.oldPath !== undefined
      ? `<span class="old">${esc(entry.oldPath)} &rarr; </span>${esc(lf.path)}`
      : esc(lf.path)
  const testTag = lf.isTest ? ' <span class="pill test-tag">test</span>' : ''
  const note = lf.note
    ? `<div class="note"><span class="lbl">Reviewer note</span><div class="prose">${renderMarkdown(lf.note, { paths: ctx.paths })}</div></div>`
    : ''
  const elsewhere = elsewhereHtml(lf, entry, layer, ctx.hunkIndex)
  const views = entry !== undefined && hasRenderedView(entry) ? viewSwitchHtml() : ''
  // A renamed file copies its new path, the one the reader opens; every card of a file copies the same path.
  const copyPath = `<button class="cmd" type="button" data-copy="${esc(lf.path)}" title="Copy path" aria-label="Copy path">copy</button>`
  return (
    `<pr-file><article class="file${lf.isTest ? ' test' : ''}${cardReviewed ? ' is-reviewed' : ''}" id="${esc(id)}" data-key="${esc(key)}" data-path="${esc(lf.path)}" data-layer="${esc(layer.id)}" aria-labelledby="${esc(id)}-h">` +
    `<div class="file-h">${chevronHtml(chevronLabel('file', collapsed), !collapsed, { act: 'toggle-card' })}<h3 id="${esc(id)}-h" class="path" data-act="toggle-card">${path}${testTag}</h3>${status}${pills}${views}` +
    `<label class="chk"><input type="checkbox" data-reviewed${cardReviewed ? ' checked' : ''}> reviewed</label>` +
    `<span class="tbtns">${copyPath}${askButtonHtml({ kind: 'file', path: lf.path }, { title: 'Ask AI Chat about this file' })}</span></div>` +
    `<div class="file-body"${collapsed ? ' hidden' : ''}>${note}<div class="diff-host" data-key="${esc(key)}" data-hunks="${esc(lf.hunks.join(','))}"><div class="loading">Loading diff…</div></div>${elsewhere}</div></article></pr-file>`
  )
}

/**
 * "2 more chunks in layer 4 · title" when a file's other hunks live in other layers.
 * @param {LayerFile} lf
 * @param {FileEntry | undefined} entry
 * @param {Layer} layer
 * @param {Map<string, { layer: Layer, index: number }>} hunkIndex
 */
export function elsewhereHtml(lf, entry, layer, hunkIndex) {
  if (!entry) {
    return ''
  }
  /** @type {Map<string, { n: number, layer: Layer, index: number }>} */
  const others = new Map()
  for (const h of entry.hunks) {
    if (lf.hunks.includes(h.id)) {
      continue
    }
    const where = hunkIndex.get(h.id)
    if (!where || where.layer.id === layer.id) {
      continue
    }
    const cur = others.get(where.layer.id) ?? { n: 0, layer: where.layer, index: where.index }
    cur.n++
    others.set(where.layer.id, cur)
  }
  if (others.size === 0) {
    return ''
  }
  const parts = [...others.values()].map(
    o =>
      `${o.n} more ${o.n === 1 ? 'chunk' : 'chunks'} in <a href="#${esc(layerAnchorId(o.layer.key))}">${o.layer.kind === 'other' ? titleHtml(o.layer.title) : `layer ${o.index + 1} · ${titleHtml(o.layer.title)}`}</a>`
  )
  return `<div class="more-hunks">${parts.join(' · ')}</div>`
}

/**
 * @param {Layer} layer
 * @param {number} index 0-based position among all layers
 * @param {ReviewArtifact} artifact
 * @param {ReadonlyArray<FileEntry>} files
 * @param {PrState} state
 * @param {{ hunkIndex: Map<string, { layer: Layer, index: number }>, paths: ReadonlySet<string>, cardIds: ReadonlyMap<string, ReadonlyMap<string, string>>, state?: PrState, posted?: ReadonlyMap<string, string>, comments: ReadonlyArray<ReviewComment>, headSha: string, mergeBaseSha: string }} ctx
 * @returns {string}
 */
export function renderLayerSection(layer, index, artifact, files, state, ctx) {
  const byPath = new Map(files.map(f => [f.path, f]))
  const commentPaths = new Set(ctx.comments.map(comment => comment.path))
  const ids = ctx.cardIds.get(layer.key)
  const cards = layer.files
    .map(lf => {
      const cardId = ids?.get(lf.path)
      if (cardId === undefined) {
        throw new Error(`${lf.path} in layer ${layer.key} is not in the page order`)
      }
      return renderFileCard(lf, byPath.get(lf.path), layer, {
        ...ctx,
        cardId,
        reviewed: isReviewed(marksOf([lf], artifact.files), state),
        keepOpen: cardKeepsOpen(lf, layer.id, artifact, commentPaths),
      })
    })
    .join('')
  const id = layerAnchorId(layer.key)
  if (layer.kind === 'other') {
    return (
      `<pr-layer><section class="panel" id="${esc(id)}" aria-labelledby="${esc(id)}-h"><details>${detailsSummaryHtml(`<h2 id="${esc(id)}-h">${titleHtml(layer.title)} <span class="muted">&mdash; ${fileCount(layer.files.length)}, ignored</span></h2>`, 'Toggle other changes')}` +
      `<div class="body"><div class="rationale prose">${renderMarkdown(layer.rationale, { paths: ctx.paths, diagrams: true })}</div>${layerDiagramHtml(layer)}</div>${cards}</details></section></pr-layer>`
    )
  }
  const semanticIndex = artifact.layers.filter(l => l.kind !== 'other').findIndex(l => l.id === layer.id)
  const total = artifact.layers.filter(l => l.kind !== 'other').length
  const risks =
    layer.risk.length > 0
      ? `<span class="risks">${layer.risk
          .map(
            r =>
              `<span class="pill risk ${r.source}"${r.reason ? ` title="${esc(r.reason)}"` : ''}>${esc(r.label)}</span>`
          )
          .join('')}</span>`
      : ''
  const reviewed = layerProgress(layer, artifact.files, state) === 'done'
  // A reviewed layer starts closed; with startCollapsed, so does every layer after the first.
  const collapsed = reviewed || (startCollapsed && semanticIndex > 0)
  return (
    `<pr-layer><section class="layer${reviewed ? ' is-reviewed' : ''}" id="${esc(id)}" data-layer="${esc(layer.id)}" aria-labelledby="${esc(id)}-h">` +
    `<div class="panel-h layer-h">${chevronHtml(chevronLabel('layer', collapsed), !collapsed, { act: 'toggle-card' })}<h2 id="${esc(id)}-h"><span class="lbl">Layer ${semanticIndex + 1} of ${total}</span>${titleHtml(layer.title)}${risks}</h2>` +
    `<div class="layer-ctl"><label class="chk"><input type="checkbox" data-reviewed${reviewed ? ' checked' : ''}> reviewed</label>` +
    `${askButtonHtml({ kind: 'layer', layerId: layer.id }, { label: 'ask about this layer', title: 'Ask AI Chat about this layer' })}</div></div>` +
    `<div class="layer-body"${collapsed ? ' hidden' : ''}>` +
    `<div class="body"><div class="rationale prose">${renderMarkdown(layer.rationale, { paths: ctx.paths, diagrams: true })}</div>${layerDiagramHtml(layer)}${judgmentHtml(layer, ctx.paths)}</div>` +
    testMapHtml(layer, artifact.points, ctx.paths) +
    layerPointsHtml(layer, artifact.points, ctx.paths, state, ctx.posted) +
    `<h3 class="lbl sub">Files · ${layer.files.length}<span class="fold-count" data-layer="${esc(layer.id)}">${esc(foldCountText(layerHiddenLines(layer, { artifact, files, comments: ctx.comments, state, headSha: ctx.headSha, mergeBaseSha: ctx.mergeBaseSha }, foldLevel)))}</span></h3><div class="files">${cards}</div>` +
    `<div class="layer-end"><button class="cmd" type="button" data-act="mark-layer">mark layer as reviewed</button></div>` +
    '</div></section></pr-layer>'
  )
}

/**
 * Every layer section in order.
 * @param {ReviewArtifact} artifact
 * @param {ReadonlyArray<FileEntry>} files
 * @param {PrState} state
 * @param {ReadonlyArray<ReviewComment>} [comments] so a point that was posted says so
 * @param {import('./pending.js').DiffOnScreen} [on] the diff the page's drafts belong to, as in the render context
 */
export function renderLayers(artifact, files, state, comments = [], on = artifact.pr) {
  const ctx = {
    hunkIndex: hunkLayerIndex(artifact),
    paths: pathSet(files),
    cardIds: cardIds(artifact),
    state,
    posted: postedUrls(state, comments),
    comments,
    headSha: on.headSha,
    mergeBaseSha: on.mergeBaseSha,
  }
  return artifact.layers.map((layer, i) => renderLayerSection(layer, i, artifact, files, state, ctx)).join('')
}

/** Above this many patch lines a file card waits for a click before it draws its diff. */
export const DEFERRED_DIFF_LINES = 2000

/**
 * @param {string} patch
 * @returns {number}
 */
export function patchLineCount(patch) {
  return patch === '' ? 0 : patch.split('\n').length
}

/**
 * Renders the diff of one card from the render context and applies its decorations. A patch of
 * more than DEFERRED_DIFF_LINES lines draws a `[ show diff ]` command instead, so one huge file
 * does not stall the page; `force` draws it anyway.
 * @param {HTMLElement} card the <article class="file">
 * @param {RenderContext} ctx
 * @param {{ force?: boolean }} [opts]
 * @returns {{ rendered: boolean, deferred: boolean, placed: number, missed: number }}
 */
export function hydrateFileCard(card, ctx, opts = {}) {
  const host = card.querySelector('.diff-host')
  const key = card.getAttribute('data-key')
  const layerId = card.getAttribute('data-layer')
  if (!(host instanceof HTMLElement) || key === null || layerId === null) {
    return { rendered: false, deferred: false, placed: 0, missed: 0 }
  }
  host.style.minHeight = ''
  const entry = ctx.files.find(f => f.key === key)
  const patch = ctx.patches?.[key]
  if (!entry || patch === undefined) {
    host.innerHTML =
      '<div class="unavailable">Diff not available locally. Fetch the PR head and reload.</div>'
    return { rendered: false, deferred: false, placed: 0, missed: 0 }
  }
  const lines = patchLineCount(patch)
  if (opts.force !== true && lines > DEFERRED_DIFF_LINES) {
    const panel = document.createElement('div')
    panel.className = 'deferred'
    const hint = document.createElement('p')
    hint.className = 'hint'
    hint.textContent = `${lines} diff lines, above the ${DEFERRED_DIFF_LINES}-line limit for drawing a file on sight.`
    const show = document.createElement('button')
    show.className = 'cmd fill'
    show.type = 'button'
    show.setAttribute('data-act', 'show-diff')
    show.textContent = 'show diff'
    show.addEventListener('click', () => {
      void runCommand(
        show,
        async () => {
          hydrateFileCard(card, ctx, { force: true })
          // The host element now holds a drawn diff, so a later link into it leaves it alone.
          const fileHost = card.closest('pr-file')
          if (fileHost instanceof PrFileElement) {
            fileHost.rendered = true
            fileHost.deferred = false
          }
        },
        { pendingLabel: 'drawing…' }
      )
    })
    panel.append(hint, show)
    host.replaceChildren(panel)
    return { rendered: false, deferred: true, placed: 0, missed: 0 }
  }
  const hunkIds = new Set((host.getAttribute('data-hunks') ?? '').split(',').filter(Boolean))
  host.innerHTML = renderDiff({ key: entry.key, path: entry.path, lang: entry.lang }, patch, { hunkIds })
  const lf = layerFileOf(ctx, layerId, entry.path)
  const { placed, missed } = decorateCard(card, ctx, { key, layerId, entry, hunkIds })
  const discussed = lf !== undefined && cardDiscussion(lf, layerId, ctx, commentPathsOf(ctx)).discussed
  applyCodeFolds(card, key, lf?.folds ?? [], foldLevel, discussed)
  // On the diff, which each draw replaces, so a redraw adds no second listener.
  const diff = host.querySelector('.diff-wrap')
  if (diff instanceof HTMLElement) wireFoldReveal(diff)
  cardRenderedHook?.(card)
  return { rendered: true, deferred: false, placed, missed }
}

/**
 * @param {RenderContext} ctx
 * @param {string} layerId
 * @param {string} path
 */
function layerFileOf(ctx, layerId, path) {
  return ctx.artifact.layers.find(l => l.id === layerId)?.files.find(f => f.path === path)
}

/**
 * Puts every decoration on one drawn card: the annotations of its layer, the attention points and
 * comment threads of the hunks it shows, and the pending comments anchored in it. The call is
 * idempotent, so it is also how a card is brought up to date after the state changed.
 * @param {HTMLElement} card
 * @param {RenderContext} ctx
 * @param {{ key: string, layerId: string, entry: FileEntry, hunkIds: ReadonlySet<string> }} at
 */
function decorateCard(card, ctx, at) {
  return applyDecorations(card, at.key, decorationsOf(ctx, at))
}

/**
 * @param {RenderContext} ctx
 * @param {{ layerId: string, entry: FileEntry, hunkIds: ReadonlySet<string> }} at
 */
function decorationsOf(ctx, at) {
  return {
    annotations: layerFileOf(ctx, at.layerId, at.entry.path)?.annotations ?? [],
    points: ctx.artifact.points.filter(
      p => p.path === at.entry.path && at.hunkIds.has(hunkIdForPoint(p, at.entry))
    ),
    threads: threadsForHunks(ctx.comments, at.entry, at.hunkIds),
    pending: draftsForCard(ctx, at.entry, at.hunkIds),
    paths: pathSet(ctx.files),
    now: ctx.now,
    state: ctx.state,
    posted: postedUrls(ctx.state, ctx.comments),
    hiddenThreads: new Set(Object.keys(ctx.state.hiddenThreads).map(Number)),
  }
}

/**
 * Drafts only belong to the diff and hunk they were written on. The server moves a draft of an
 * earlier diff onto the head's diff when its file did not change; the rest are listed in the review
 * tab, to be moved or deleted.
 * @param {CountContext} ctx
 * @param {FileEntry} entry
 * @param {ReadonlySet<string>} hunkIds
 */
function draftsForCard(ctx, entry, hunkIds) {
  return pendingForPath(ctx.state, entry.path).filter(
    p => writtenOn(p, ctx) && hunkIds.has(hunkForLine(entry.hunks, p.side, p.line)?.id ?? '')
  )
}

/** Update only drafts and newly posted threads; preserve existing decorations and editors.
 * @param {ParentNode} root
 * @param {RenderContext} ctx
 * @param {ReadonlySet<string>} paths
 * @param {ReadonlyArray<ReviewComment>} [submitted]
 */
export function refreshCardDecorations(root, ctx, paths = pathSet(ctx.files), submitted = []) {
  let redrawn = 0
  for (const card of root.querySelectorAll('article.file')) {
    if (!(card instanceof HTMLElement) || !paths.has(card.getAttribute('data-path') ?? '')) continue
    const key = card.getAttribute('data-key')
    const host = card.querySelector('.diff-host')
    const entry = ctx.files.find(f => f.key === key)
    if (key === null || entry === undefined || host === null || host.querySelector('table.diff') === null)
      continue
    const hunkIds = new Set((host.getAttribute('data-hunks') ?? '').split(',').filter(Boolean))
    refreshPendingRows(card, key, draftsForCard(ctx, entry, hunkIds), ctx.now)
    for (const thread of threadsForHunks(submitted, entry, hunkIds)) {
      if (card.querySelector(`[data-thread="${thread.root.id}"]`) === null) {
        insertThreadRow(card, key, thread, { now: ctx.now })
      }
    }
    cardRenderedHook?.(card)
    redrawn++
  }
  return redrawn
}

/**
 * The hunk id that contains a point's line on its side, or '' when outside every hunk.
 * @param {Point} p
 * @param {FileEntry} entry
 */
export function hunkIdForPoint(p, entry) {
  return hunkForLine(entry.hunks, p.side ?? 'new', p.line)?.id ?? ''
}

/**
 * Threads anchored on lines of the given hunks.
 * @param {ReadonlyArray<ReviewComment>} comments
 * @param {FileEntry} entry
 * @param {ReadonlySet<string>} hunkIds
 * @returns {Thread[]}
 */
export function threadsForHunks(comments, entry, hunkIds) {
  const { byAnchor } = buildThreads(comments.filter(c => c.path === entry.path))
  /** @type {Thread[]} */
  const out = []
  for (const h of entry.hunks) {
    if (!hunkIds.has(h.id)) {
      continue
    }
    for (const side of /** @type {const} */ (['new', 'old'])) {
      const start = side === 'new' ? h.newStart : h.oldStart
      const count = side === 'new' ? h.newLines : h.oldLines
      for (let line = start; line <= start + Math.max(count, 1) - 1; line++) {
        out.push(...(byAnchor.get(anchorKey(entry.path, side, line)) ?? []))
      }
    }
  }
  return out
}

/**
 * Light-DOM element: renders its diff once, when it first becomes visible (at once without
 * IntersectionObserver). The render context must be set before the element connects.
 */
export class PrFileElement extends HTMLElement {
  rendered = false
  /** The card shows the `[ show diff ]` command because its patch is over the line limit. */
  deferred = false
  /** @type {IntersectionObserver | null} */
  observer = null
  /** The rows of a card that waits, kept so that a change of width counts only how they wrap. */
  /** @type {ReturnType<typeof diffRows> | null} */
  rows = null

  /**
   * Draws the diff now instead of waiting to be seen. A link into a card the reader has not
   * scrolled to calls this with `force`, so the row it points at exists before the jump even
   * when the card is holding a huge patch back.
   * @param {boolean} [force]
   * @returns {boolean} true when this call drew it
   */
  renderNow(force = false) {
    const card = this.querySelector('article.file')
    const ctx = getRenderContext()
    if (!(card instanceof HTMLElement) || ctx === null) {
      return false
    }
    const redraws = force && this.deferred
    if (this.rendered && redraws === false) {
      return false
    }
    this.stopObserving()
    const result = hydrateFileCard(card, ctx, force ? { force: true } : {})
    this.rendered = true
    this.deferred = result.deferred
    return true
  }

  connectedCallback() {
    if (this.rendered || !(this.querySelector('article.file') instanceof HTMLElement)) {
      return
    }
    if (typeof IntersectionObserver === 'undefined') {
      this.renderNow()
      return
    }
    // Moving the element re-runs this callback; the watcher of the previous run is dropped first.
    this.stopObserving()
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        this.stopObserving()
        this.renderNow()
      }
    })
    this.observer = io
    io.observe(this)
  }

  disconnectedCallback() {
    this.stopObserving()
  }

  stopObserving() {
    this.observer?.disconnect()
    this.observer = null
  }
}

/**
 * Draws every drawn diff again, as when the layout changes, with the folds, threads and points
 * as the reader left them. A card still waiting to be drawn draws in the new layout when it is seen.
 * @param {ParentNode} root
 */
export function redrawDiffs(root) {
  const ctx = renderContext
  if (ctx === null) {
    return
  }
  for (const card of root.querySelectorAll('article.file')) {
    const key = card.getAttribute('data-key')
    if (card instanceof HTMLElement && key !== null && card.querySelector('.diff-host table.diff') !== null) {
      const restore = [holdFolds(card, key), holdDecorations(card)]
      hydrateFileCard(card, ctx, { force: true })
      for (const put of restore) put()
    }
  }
  // A layout has rows of its own.
  for (const el of root.querySelectorAll('pr-file')) if (el instanceof PrFileElement) el.rows = null
  reserveHeights(root)
}

/** The width of a character of code, and of the line numbers, margins and edge of a side of the split layout. */
const CHAR_WIDTH = 7.2
const SPLIT_SIDE = 123
/** A point or a comment between the lines. Most are about this high. */
const BETWEEN_LINES = 100

/**
 * Gives every card that waits to be drawn about the height it will have, so that little moves when it draws.
 * @param {ParentNode} root
 */
export function reserveHeights(root) {
  const ctx = renderContext
  if (ctx === null) return
  const shown = root.querySelector(':is(#overview, pr-layer > section):not([hidden])')
  const width = shown?.getBoundingClientRect().width ?? 0
  const columns =
    drawnDiffLayout() === 'split' ? (width / 2 - SPLIT_SIDE) / CHAR_WIDTH : Number.POSITIVE_INFINITY
  const { hideInline, hideInlineKinds } = getInlineHide()
  for (const el of root.querySelectorAll('pr-file')) {
    const host = el.querySelector('.diff-host')
    if (!(el instanceof PrFileElement && host instanceof HTMLElement) || el.rendered) continue
    const key = host.getAttribute('data-key') ?? ''
    const entry = ctx.files.find(f => f.key === key)
    const patch = ctx.patches?.[key]
    if (!entry || patch === undefined || patchLineCount(patch) > DEFERRED_DIFF_LINES) continue
    const hunkIds = new Set((host.getAttribute('data-hunks') ?? '').split(','))
    const layerId = host.closest('article')?.getAttribute('data-layer') ?? ''
    const { points, threads, pending } = decorationsOf(ctx, { layerId, entry, hunkIds })
    const between = Object.entries({ points, comments: threads, pending })
      .filter(([kind]) => !hideInline || !hideInlineKinds.some(hidden => hidden === kind))
      .reduce((n, [, rows]) => n + rows.length, 0)
    el.rows ??= diffRows(key, patch, hunkIds)
    host.style.minHeight = `${diffHeight(el.rows, columns) + between * BETWEEN_LINES}px`
  }
}

export class PrLayerElement extends HTMLElement {}

/** Registers the custom elements once. */
export function defineLayerElements() {
  if (!customElements.get('pr-file')) {
    customElements.define('pr-file', PrFileElement)
  }
  if (!customElements.get('pr-layer')) {
    customElements.define('pr-layer', PrLayerElement)
  }
}

/**
 * Draws now every card on screen that still waits to be seen, and says how many it drew. A scroll
 * calls it before the browser paints: a card left to draw after the scroll grows under the reader
 * and pushes what the scroll brought into view off the screen.
 * @param {ParentNode} root
 * @returns {number}
 */
export function drawCardsOnScreen(root) {
  let drawn = 0
  for (const el of Array.from(root.querySelectorAll('pr-file'))) {
    if (!(el instanceof PrFileElement) || el.rendered) {
      continue
    }
    // A card in a closed details keeps its size, so its box alone can look like it is on screen.
    const box = el.getBoundingClientRect()
    if (box.bottom > 0 && box.top < window.innerHeight && el.checkVisibility() && el.renderNow()) {
      drawn++
    }
  }
  return drawn
}

/**
 * Hydrates every card under root now. Tests use it to render a whole page in one call.
 * @param {ParentNode} root
 * @param {RenderContext} ctx
 */
export function hydrateAll(root, ctx) {
  let rendered = 0
  for (const card of Array.from(root.querySelectorAll('article.file'))) {
    if (card instanceof HTMLElement && hydrateFileCard(card, ctx).rendered) {
      rendered++
    }
  }
  return rendered
}

/**
 * True when the reading level hides a file whole. A file with points or comments stays open.
 * @param {LayerFile} lf
 * @param {string} layerId
 * @param {ReviewArtifact} artifact
 * @param {ReadonlySet<string>} commentPaths
 */
function levelHides(lf, layerId, artifact, commentPaths) {
  return collapsesAt(lf, foldLevel) && !cardKeepsOpen(lf, layerId, artifact, commentPaths)
}

/**
 * True for a file card that the page's reading level hides whole.
 * @param {Element} card
 */
export function hiddenByLevel(card) {
  const ctx = renderContext
  if (ctx === null) {
    return false
  }
  const layerId = card.getAttribute('data-layer') ?? ''
  const lf = layerFileOf(ctx, layerId, card.getAttribute('data-path') ?? '')
  return lf !== undefined && levelHides(lf, layerId, ctx.artifact, commentPathsOf(ctx))
}

/**
 * Switches how much code the page hides. A card the reader opened or closed by hand follows the
 * new level too: changing the level is a request to change exactly that. With startCollapsed the
 * reader opens what they read, so the level only closes the cards it hides whole and opens none.
 * The folds and counters then follow as refreshFolds says.
 * @param {ParentNode} root
 * @param {import('./contract-types.js').FoldLevel} level
 */
export function setFoldLevel(root, level) {
  foldLevel = level
  const ctx = renderContext
  if (ctx === null) {
    return
  }

  const commentPaths = commentPathsOf(ctx)
  for (const card of Array.from(root.querySelectorAll('article.file'))) {
    const lf =
      card instanceof HTMLElement
        ? layerFileOf(ctx, card.getAttribute('data-layer') ?? '', card.getAttribute('data-path') ?? '')
        : undefined
    if (card instanceof HTMLElement && lf !== undefined) {
      const hidden = levelHides(lf, card.getAttribute('data-layer') ?? '', ctx.artifact, commentPaths)
      if (hidden || !startCollapsed) {
        setCardCollapsed(card, hidden || card.classList.contains('is-reviewed'))
      }
    }
  }
  refreshFolds(root)
}

/**
 * Points every drawn card's folds, and every layer's counter, at the level and at the comments
 * on the page now. Each card switches which of its wired folds are active without rebuilding its
 * diff, so an open composer or a thread keeps its place; a card with a thread folds nothing. A
 * card waiting to be drawn picks both up when it draws. Called when the level changes and when a
 * comment is posted, and leaves alone which cards the reader opened.
 * @param {ParentNode} root
 */
export function refreshFolds(root) {
  const ctx = renderContext
  if (ctx === null) {
    return
  }

  for (const counter of Array.from(root.querySelectorAll('.fold-count'))) {
    const layer = ctx.artifact.layers.find(l => l.id === counter.getAttribute('data-layer'))
    if (layer !== undefined) {
      counter.textContent = foldCountText(layerHiddenLines(layer, ctx, foldLevel))
    }
  }

  const commentPaths = commentPathsOf(ctx)
  for (const card of Array.from(root.querySelectorAll('article.file'))) {
    const lf =
      card instanceof HTMLElement
        ? layerFileOf(ctx, card.getAttribute('data-layer') ?? '', card.getAttribute('data-path') ?? '')
        : undefined
    if (card instanceof HTMLElement) {
      const layerId = card.getAttribute('data-layer') ?? ''
      const discussed = lf !== undefined && cardDiscussion(lf, layerId, ctx, commentPaths).discussed
      setCodeFoldLevel(card, foldLevel, discussed)
    }
  }
}
