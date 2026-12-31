import { toggleMarkdownPreview } from './composer.js'
// @ts-check
// Everything the reader can do on the review screen, wired once. One delegated click handler,
// one change handler, one pointer pair for line selection, and one key handler; each command
// carries a `data-act` that names what it does.
/** @typedef {import('./contract-types.js').Point} Point */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewComment} ReviewComment */
/** @typedef {import('./review-session.js').ReviewSession} ReviewSession */
/** @typedef {import('./selection.js').Selection} Selection */
import { cssEscape, drawCardOf, drawCardsOf, fileCardOf, findRow, parseLineId } from './anchors.js'
import { fetchReviewBody, saveSettings } from './api.js'
import { chatContextFromElement, WHOLE_PR } from './chat-context.js'
import { setFoldShown } from './code-folds.js'
import { errorText, runCommand, runControl, showCommandError, toast } from './commands.js'
import {
  applyCapabilityGating,
  closeComposers,
  composerBody,
  composerHtml,
  composerInput,
  composerPendingInput,
  composerRowHtml,
  concealForComposer,
  focusComposer,
  liftComposer,
  revealConcealed,
  setDisabledReason,
  refreshComposerCommands,
} from './composer.js'
import { commentHtml, setThreadCollapsed, threadRowHtml } from './diff-decorations.js'
import { conversationHtml } from './overview.js'
import { flash, focusLanding, scrollIntoViewSafe } from './dom.js'
import { currentHost, hostLabel, isPendingOnHost, isViewer, setPendingOnHost } from './host.js'
import { drawnDiffLayout, nextDiffLayout, setChosenDiffLayout, setDrawnDiffLayout } from './diff-layouts.js'
import { isFoldLevel, nextFoldLevel } from './fold-levels.js'
import { refreshProgress } from './header.js'
import { keyAction, openHelpDialog } from './keyboard.js'
import { pointAnchorId, reviewedId } from './keys.js'
import {
  canvasHiddenLines,
  cardOf,
  getFoldLevel,
  getRenderContext,
  getStartCollapsed,
  hiddenByLevel,
  pathSet,
  refreshCardDecorations,
  refreshFolds,
  scrollToDrawn,
  setCardCollapsed,
  setCardRenderedHook,
  redrawDiffs,
  setFoldLevel,
  wireCardReveal,
  setRenderContext,
  updateRenderState,
} from './layers.js'
import { buildNavOrder, layerOf, readingItem, step } from './nav.js'
import { inHiddenSection, isPageSection } from './one-layer.js'
import { issueCommentHtml } from './overview.js'
import { pendingCount, pendingLabel, refreshPendingBar, refreshResolvedDrafts } from './pending.js'
import { refreshReviewPanel } from './review-panel.js'
import {
  applyPointStates,
  openPoints,
  pointStatusesHtml,
  pointSwitches,
  pointToMarkdown,
  postedUrls,
  pointCollapses,
  readPageDensity,
  setPointExpanded,
  setPointsDensity,
} from './points.js'
import { openSettleBox, resolvePoint, selfReviewActions, setSettled } from './self-review.js'
import { layerProgress } from './progress.js'
import { stepRailFiles } from './rail.js'
import {
  getInlineHide,
  inlineKindsText,
  isHiddenRow,
  itemRowSelector,
  setInlineHide,
  showRow,
} from './inline-hide.js'
import { FOLD_LEVEL_SELECT_ID, hiddenLabel, refreshFoldLevel } from './reading-level.js'
import { switchCardView } from './rich-diff.js'
import { initLayoutSwitch, TOO_NARROW } from './layout-switch.js'
import { confineTextSelection, lineRefFromEvent, markSelection, selectionReducer } from './selection.js'
import {
  fillSignoffDialog,
  fillSignoffPending,
  openSignoffDialog,
  showSignoffError,
  setSignoffFolds,
  showSignoffResult,
} from './signoff.js'

/** @typedef {NonNullable<ReturnType<typeof import('./chat.js').wireChat>>} ChatHandle */
/** @typedef {import('./nav.js').NavItem} NavItem */

const NO_CHAT_NOTE = 'the AI Chat pane is off; press ? for the key map'

/** Pixels left above a card scrolled to the top, so its focus ring shows: its `scroll-margin-top`. */
const FOCUS_GAP = 8
/** The card kind and direction each step key moves by. */
/** @type {Record<'next-layer' | 'prev-layer' | 'next-file' | 'prev-file', ['layer' | 'file', 1 | -1]>} */
const STEPS = {
  'next-layer': ['layer', 1],
  'prev-layer': ['layer', -1],
  'next-file': ['file', 1],
  'prev-file': ['file', -1],
}
/** How far below the top of the screen a card's top may sit and still be the one being read. */
const READING_SLACK = 16

/**
 * An element's top in viewport pixels, or null when it is not drawn: hidden, in a closed details,
 * whose content keeps its size, or on a page without layout.
 * @param {Element} el
 */
function drawnTop(el) {
  const rect = el.getBoundingClientRect()
  return (rect.width === 0 && rect.height === 0) || !el.checkVisibility() ? null : rect.top
}

/**
 * The element, or when it is not drawn the nearest one around it that is and has an id, such as its card.
 * @param {Element | null} el
 */
function drawnAround(el) {
  let node = el
  while (node !== null && drawnTop(node) === null) {
    node = node.parentElement?.closest('[id]') ?? null
  }
  return node
}

/**
 * False for an element a key should not stop at: inside a closed details, a closed file card, or
 * a layer marked reviewed. A layer the page is not showing, or one not opened yet, does not count:
 * the key lands there and `reveal-code` opens it.
 * @param {Element} el
 */
function isShown(el) {
  for (
    let hider = el.closest('[hidden]');
    hider !== null;
    hider = hider.parentElement?.closest('[hidden]') ?? null
  ) {
    if (!isPageSection(hider) && !hider.matches('section.layer:not(.is-reviewed) > .layer-body')) {
      return false
    }
  }
  return (el.parentElement?.closest('details:not([open])') ?? null) === null
}

/**
 * The event a sign-off dialog is set to. An attribute that names none reads as a comment-only
 * review, the one of the three that claims nothing.
 * @param {string | null} raw
 * @returns {import('./contract-types.js').ReviewEvent}
 */
export function signoffEvent(raw) {
  return raw === 'APPROVE' || raw === 'REQUEST_CHANGES' ? raw : 'COMMENT'
}

/**
 * The first element of an HTML string built by this app's renderers.
 * @param {Document} doc
 * @param {string} html
 * @returns {Element | null}
 */
export function nodeFrom(doc, html) {
  const template = doc.createElement('template')
  template.innerHTML = html
  return template.content.firstElementChild
}

/**
 * The row of an HTML string that is a `<tr>`, which needs a table around it to parse.
 * @param {Document} doc
 * @param {string} html
 * @returns {HTMLTableRowElement | null}
 */
export function rowFrom(doc, html) {
  return nodeFrom(doc, `<table><tbody>${html}</tbody></table>`)?.querySelector('tr') ?? null
}

/**
 * The layer or file card a reviewed id belongs to.
 * @param {ParentNode} root
 * @param {string} id
 */
export function cardForReviewedId(root, id) {
  const input = root.querySelector(`input[data-reviewed-id="${cssEscape(id)}"]`)
  return input === null ? null : cardOf(input)
}

/**
 * Where the reader goes after marking something reviewed: the first layer or file that is still
 * open, after the one they just finished. One layer at a time, that card must be on screen: the
 * reader leaves a layer by the rail or the keys, never by finishing it.
 * @param {ParentNode} root
 * @param {ReviewSession} session
 * @param {string} fromId the anchor id of the card that was just marked
 * @param {'layer' | 'file'} kind
 */
export function nextUnreviewedTarget(root, session, fromId, kind) {
  const order = buildNavOrder(session.artifact)
  const from = order.findIndex(i => i.id === fromId)
  for (let i = from + 1; i < order.length; i++) {
    const item = order[i]
    if (item === undefined || item.kind !== kind || item.other) {
      continue
    }
    const id = item.kind === 'file' ? reviewedId(item.layerKey, item.path) : reviewedId(item.layerKey)
    if (!session.isReviewed(id)) {
      const card = root.querySelector(`#${cssEscape(item.id)}`)
      // The one-point view's lens shows no other card than the one marked.
      return card !== null && (inHiddenSection(card) || card.closest('[data-lens]') !== null) ? null : card
    }
  }
  return null
}

/**
 * What the `a` key asks about: the selection if there is one, else the attention point in focus,
 * else the card in focus, else the whole pull request.
 * @param {Element | null} focused what the keys act on
 * @param {Selection | null} selection
 * @returns {import('./chat-context.js').ChatContext}
 */
export function askTargetFor(focused, selection) {
  if (selection !== null) {
    return {
      kind: 'lines',
      path: selection.path,
      side: selection.side,
      start: selection.start,
      end: selection.end,
    }
  }
  // A point in focus asks about the point, even when the ring is on its row in the diff. A line a
  // link landed on asks about its file.
  const item = focused?.closest('[data-point]') ?? focused?.closest('article.file') ?? focused
  const ask = item?.querySelector('[data-act="ask"]')
  return ask instanceof HTMLElement ? chatContextFromElement(ask) : WHOLE_PR
}

/**
 * Keeps the page's scroll padding at the height of the sticky outdated bar, which changes as the
 * bar wraps. Every scroll to a target then stops under the bar: a rail or canvas link the browser
 * follows on its own, back and forward, and the step keys. Returns the undo.
 * @param {Document} doc
 * @param {Element | null} bar
 * @returns {() => void}
 */
export function padUnderStickyBar(doc, bar) {
  if (bar === null) {
    return () => {}
  }
  const page = doc.documentElement
  const pad = () => {
    page.style.scrollPaddingTop = `${bar.getBoundingClientRect().height}px`
  }
  const observer = new ResizeObserver(pad)
  observer.observe(bar)
  pad()
  return () => {
    observer.disconnect()
    page.style.removeProperty('scroll-padding-top')
  }
}

/**
 * Wires the whole review screen. Returns a stop function, so a re-render never leaves two sets
 * of listeners behind.
 * @param {HTMLElement} root
 * @param {ReviewSession} session
 * @param {{
 *   document?: Document,
 *   fetchReviewBody?: typeof fetchReviewBody,
 *   chat?: () => ChatHandle | null,
 *   openSettings?: (el: HTMLElement) => void,
 *   setLayerView?: (view: string, place?: string) => void,
 *   foldDir?: (dir: string, folded: boolean) => void,
 *   stepStop?: (direction: 1 | -1, fits: (stop: import('./point-steps.js').Stop) => boolean, here?: boolean) => HTMLElement | null | undefined,
 *   openAtTop?: (el: Element | null) => boolean,
 *   openReview?: () => void,
 *   uncover?: () => void,
 * }} [opts]
 */
export function wireReview(root, session, opts = {}) {
  const doc = opts.document ?? document
  const readReviewBody = opts.fetchReviewBody ?? fetchReviewBody
  /** @type {Selection | null} */
  let selection = null
  /** The element that holds the focus ring: a card, an attention point, or a point's row. */
  /** @type {HTMLElement | null} */
  let focusedEl = null
  let pendingG = false
  /** The card toggle the last single click flipped, so the second click of a double-click can undo it. */
  /** @type {HTMLElement | null} */
  let toggledByClick = null
  let composerSeq = 0
  let signoffOpening = 0

  const paths = () => pathSet(getRenderContext()?.files ?? [])
  /** The diff key of a path, which is what the row ids are built from. */
  const keyForPath = (/** @type {string} */ path) =>
    getRenderContext()?.files.find(f => f.path === path)?.key ?? null
  /** The time the page was drawn, which the comments it adds are timed against. */
  const renderNow = () => getRenderContext()?.now ?? new Date()
  /** @param {import('./contract-types.js').FoldLevel} level */
  const hiddenAt = level =>
    canvasHiddenLines(
      getRenderContext() ?? {
        artifact: session.artifact,
        files: [],
        comments: [],
        state: session.state,
        headSha: session.headSha,
        mergeBaseSha: session.mergeBaseSha,
      },
      level
    )

  /**
   * Whether a card counts as reviewed, read the same way the page was first drawn: a layer is
   * reviewed when its own mark is set or when every one of its files is.
   * @param {string} id
   * @param {PrState} state
   */
  const isCardReviewed = (id, state) => {
    if (id.includes('/file:')) {
      return state.reviewed[id] === true
    }
    const layer = session.artifact.layers.find(l => reviewedId(l.key) === id)
    return layer === undefined ? state.reviewed[id] === true : layerProgress(layer, state) === 'done'
  }

  /** Whether a comment on a line can only join a review: one kept here, or one GitHub holds. */
  const reviewOpen = () => pendingCount(session.state) > 0 || isPendingOnHost()

  let drawnPending = session.pending
  let drawnComments = session.submittedComments
  let drawnIssues = session.issueComments
  /** Draws everything the local state decides, after it changed. */
  const onState = (/** @type {PrState} */ state) => {
    // The viewer's drafts are the review GitHub holds, which comes and goes with them. A mark changes
    // none of them, and the review can also hold comments the page does not draw.
    if (isViewer() && pendingCount(state) !== drawnPending.length) setPendingOnHost(pendingCount(state) > 0)
    updateRenderState(state)
    if (session.issueComments !== null && session.issueComments !== drawnIssues) {
      const conversation = root.querySelector('.pr-conversation')
      if (conversation instanceof HTMLDetailsElement) {
        const replacement = doc.createElement('template')
        replacement.innerHTML = conversationHtml(session.issueComments, new Date())
        const next = /** @type {HTMLDetailsElement} */ (replacement.content.firstElementChild)
        // The block stays open or closed as the reader left it.
        next.open = conversation.open
        const composer = conversation.querySelector('.pr-composer-host')
        const focused = doc.activeElement
        if (composer !== null) {
          const slot = /** @type {Element} */ (next.querySelector('.pr-composer-host'))
          slot.replaceWith(composer)
        }
        conversation.replaceWith(next)
        if (focused instanceof HTMLElement && composer?.contains(focused)) focused.focus()
      }
      drawnIssues = session.issueComments
    }
    const ctx = getRenderContext()
    if (ctx !== null) {
      const changedPaths = new Set()
      const previous = new Map(drawnPending.map(p => [p.id, p]))
      for (const draft of state.pending) {
        const old = previous.get(draft.id)
        if (old === undefined || old.body !== draft.body) changedPaths.add(draft.path)
        previous.delete(draft.id)
      }
      for (const draft of previous.values()) changedPaths.add(draft.path)
      const added = session.submittedComments.filter(c => !drawnComments.some(old => old.id === c.id))
      for (const comment of added) changedPaths.add(comment.path)
      const next = { ...ctx, comments: [...ctx.comments, ...added] }
      setRenderContext(next)
      refreshCardDecorations(root, next, changedPaths, added)
      if (changedPaths.size > 0) {
        // A thread a submitted review adds, or a draft saved or deleted, changes what keeps a
        // card's code open, as a posted comment does.
        refreshFolds(root)
        refreshFoldLevel(root, getFoldLevel(), hiddenAt(getFoldLevel()))
      }
      drawnPending = state.pending
      drawnComments = session.submittedComments
    }
    // Settled points leave the rail's count too, so they are known before the rail is drawn.
    setSettled(session.settled)
    refreshProgress(root, session.artifact, state)
    applyPointStates(root, session.artifact.points, state, {
      paths: paths(),
      layers: session.artifact.layers,
      posted: postedUrls(state, getRenderContext()?.comments ?? []),
    })
    for (const input of Array.from(root.querySelectorAll('input[data-reviewed-id]'))) {
      const id = input.getAttribute('data-reviewed-id')
      if (!(input instanceof HTMLInputElement) || id === null) {
        continue
      }
      const reviewed = isCardReviewed(id, state)
      input.checked = reviewed
      // A card marked reviewed closes, and one the server reopened (unmarking a layer reopens its
      // files) opens. With startCollapsed it stays closed like every file at first; markReviewed
      // opens the card whose box the reader unticked.
      const parts = cardOf(input)
      if (parts !== null && parts.card.classList.contains('is-reviewed') !== reviewed) {
        parts.card.classList.toggle('is-reviewed', reviewed)
        if (reviewed || !getStartCollapsed()) setCardCollapsed(parts.card, reviewed)
      }
    }
    refreshPendingBar(root, state, session)
    refreshReviewPanel(root, state, { on: session, points: session.artifact.points })
    // A draft about a point the author resolved since says so, wherever it is drawn.
    refreshResolvedDrafts(root, state)
    refreshComposerCommands(root, reviewOpen())
    opts.chat?.()?.refreshProposed()
    applyCapabilityGating(root, session.capabilities)
  }
  const unsubscribe = session.subscribe(onState)
  // The review tab is drawn from the state too; the rest of the page came drawn with it.
  refreshReviewPanel(root, session.state, { on: session, points: session.artifact.points })

  /** @param {import('./contract-types.js').PostCommentInput} input */
  const postComment = async input => {
    const answer = await session.postComment(input)
    const ctx = getRenderContext()
    if (answer.kind === 'review' && ctx !== null) {
      setRenderContext({
        ...ctx,
        comments: [...ctx.comments.filter(c => c.id !== answer.comment.id), answer.comment],
      })
      // A new thread keeps its card's code open at every level, and the counters say so.
      refreshFolds(root)
      refreshFoldLevel(root, getFoldLevel(), hiddenAt(getFoldLevel()))
      onState(session.state)
    }
    return answer
  }
  // A card drawn later carries posting commands of its own, which the same rules apply to.
  setCardRenderedHook(card => applyCapabilityGating(card, session.capabilities))

  /** The height of the outdated-canvas bar, which sticks to the top of the screen over the cards. */
  const stickyTop = () => {
    const bar = root.querySelector('.outdated-bar')
    return bar === null ? 0 : bar.getBoundingClientRect().height
  }
  const stopPaddingUnderBar = padUnderStickyBar(doc, root.querySelector('.outdated-bar'))

  /** @param {string} id */
  const byId = id => root.querySelector(`#${cssEscape(id)}`)

  /**
   * Makes `el` what the keys act on, in place of what they acted on before.
   * @param {HTMLElement | null} el
   * @param {boolean} [ringed] whether it shows the ring
   */
  const setFocused = (el, ringed = true) => {
    for (const marked of Array.from(root.querySelectorAll('.is-focused'))) {
      marked.classList.remove('is-focused')
    }
    focusedEl = el
    el?.classList.toggle('is-focused', ringed)
  }

  /**
   * Where the reader landed, by a link or as one section took the place of another, is what the keys
   * act on next. It is ringed as a key's step is when it took the focus from the keyboard; after a
   * click it has no ring.
   * @param {Event} event
   */
  const onLanded = event => {
    if (event.target instanceof HTMLElement) {
      setFocused(event.target, event.target.matches(':focus-visible'))
    }
  }

  /**
   * @param {Element | null} el
   * @param {ScrollLogicalPosition | null} [block] `start` for a card, `center` for a point, and
   *   null for what a stop of the one-point view shows, which the stop already put on screen
   * @param {{ openTarget?: boolean }} [reveal] `openTarget: false` keeps a closed card closed
   */
  const focusItem = (el, block = 'start', reveal = {}) => {
    if (el instanceof HTMLElement && block !== null) {
      // Scrolls first, which opens what hides the element: a hidden element cannot take the
      // focus, and showing its section lands there. `reveal` can keep the card itself closed.
      scrollToDrawn(root, el, block, reveal)
    }
    setFocused(el instanceof HTMLElement ? el : null)
    if (el instanceof HTMLElement) {
      // The ring follows the keyboard, so the focus does too: a screen reader reads the card
      // the reader moved to instead of the command they pressed the key on.
      el.tabIndex = -1
      el.focus({ preventScroll: true })
    }
  }

  /**
   * The element last focused, while it is still on the page, shown or not: where a step between
   * points goes on from. What a key acts on is `here`.
   */
  const focused = () => (focusedEl?.isConnected === true ? focusedEl : null)

  /**
   * The card at the top of the screen, or null on a page without layout.
   * @param {ReadonlyArray<NavItem>} order
   */
  const readingCard = order => {
    const reading = readingItem(
      order,
      item => {
        const card = byId(item.id)
        return card === null ? null : drawnTop(card)
      },
      stickyTop() + READING_SLACK
    )
    return reading === null ? null : byId(reading.id)
  }

  /**
   * Where the item in focus shows: the item, or what holds it when it is not drawn. A point shows in
   * two places, its card and its row in the diff. Null once the reader has scrolled both away, or on
   * to a card inside the item.
   * @param {ReadonlyArray<NavItem>} order
   * @returns {Element | null}
   */
  const focusOnScreen = order => {
    const card = readingCard(order)
    if (card === null) {
      return focused()
    }
    const line = stickyTop() + READING_SLACK
    const el = drawnAround(focused())
    const point = el?.closest('[data-point]')?.getAttribute('data-point') ?? ''
    const row = drawnAround(root.querySelector(`tr[data-point="${cssEscape(point)}"]`))
    const shown = [el, row].find(place => {
      if (place === null || (place !== card && place.contains(card))) return false
      const { top, bottom } = place.getBoundingClientRect()
      return bottom > line && top < window.innerHeight
    })
    return shown ?? null
  }

  /**
   * What the keys act on and the layers and files step from: the item in focus where it shows, else
   * the card at the top of the screen.
   * @param {ReadonlyArray<NavItem>} order
   */
  const here = order => focusOnScreen(order) ?? readingCard(order)

  /**
   * The attention point that holds an element, in its card or in its row in the diff.
   * @param {ReadonlyArray<Point>} points
   * @param {Element | null} el
   */
  const pointAround = (points, el) => {
    const id = el?.closest('[data-point]')?.getAttribute('data-point')
    return points.find(p => p.id === id)
  }

  /**
   * The id of the layer or file card that holds an element, or the element's own id when it is one.
   * @param {ReadonlyArray<NavItem>} order
   * @param {Element | null} el
   */
  const itemAround = (order, el) => {
    for (
      let node = el?.closest('[id]') ?? null;
      node !== null;
      node = node.parentElement?.closest('[id]') ?? null
    ) {
      const id = node.id
      if (order.some(i => i.id === id)) {
        return id
      }
    }
    return null
  }

  /** @param {NavItem} item */
  const isCardShown = item => {
    const el = byId(item.id)
    return el !== null && isShown(el)
  }

  /**
   * The next or previous attention point in page order, from where the reader is.
   * @param {ReadonlyArray<NavItem>} order
   * @param {ReadonlyArray<Point>} points
   * @param {1 | -1} direction
   */
  const stepPoint = (order, points, direction) => {
    // From the item in focus itself, not from where it shows: a point's row comes after the other
    // points of its layer, and a point just dismissed may not be drawn.
    const from = focusOnScreen(order) === null ? readingCard(order) : focused()
    /** @type {Set<Element>} */
    const drawn = new Set()
    /**
     * Where a point sits on the page: its card, or for a point of the Other layer, which has no
     * card, its row in the diff. A diff not drawn yet stands in with its file card.
     * @param {Point} point
     * @returns {{ point: Point, el: Element, exact: boolean } | null}
     */
    const place = point => {
      const el = byId(pointAnchorId(point.id)) ?? root.querySelector(`[data-point="${cssEscape(point.id)}"]`)
      if (el !== null) {
        return { point, el, exact: true }
      }
      const card = fileCardOf(root, point.path, point.layerId)
      return card === null || drawn.has(card) ? null : { point, el: card, exact: false }
    }
    const pick = () => {
      const onPage = points
        .map(place)
        .filter(p => p !== null)
        .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      if (from === null) {
        return direction === 1 ? onPage[0] : onPage.at(-1)
      }
      // A card not drawn yet counts as ahead of itself, so `]` from a file card finds its points.
      return direction === 1
        ? onPage.find(
            p =>
              (!p.exact && p.el === from) ||
              (from.compareDocumentPosition(p.el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
          )
        : onPage.findLast(p => (from.compareDocumentPosition(p.el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
    }
    let found = pick()
    // Draws only the diff that holds the target, then picks again, since its rows order the
    // points inside it. Each round draws one more card, so the loop ends.
    while (found !== undefined && !found.exact) {
      drawn.add(found.el)
      drawCardOf(root, found.point.path, found.point.layerId)
      found = pick()
    }
    if (found !== undefined) {
      // A point of the Other layer has only its row, which the inline switch may hide.
      goToHidden(found.el)
      focusItem(found.el, 'center')
    }
  }

  /** @param {Selection | null} next */
  const setSelection = next => {
    selection = next
    markSelection(root, selection)
    applyCapabilityGating(root, session.capabilities)
  }

  /**
   * Opens one composer, closing whatever was open before it.
   * @param {Element} anchor the row or host the composer goes under
   * @param {import('./composer.js').ComposerOptions} options
   * @param {'row' | 'block'} shape
   */
  const openComposer = (anchor, options, shape) => {
    closeComposers(root)
    options = { ...options, pendingActive: reviewOpen() }
    const node =
      shape === 'row' ? rowFrom(doc, composerRowHtml(options)) : nodeFrom(doc, composerHtml(options))
    if (node === null) {
      return null
    }
    if (shape === 'row') {
      anchor.insertAdjacentElement('afterend', node)
    } else {
      anchor.append(node)
    }
    applyCapabilityGating(root, session.capabilities)
    focusComposer(root, options.id)
    return node
  }

  /**
   * @param {{ key: string, path: string, side: 'new' | 'old', line: number, startLine?: number }} target
   */
  const openLineComposer = target => {
    const row = findRow(root, target.key, target.side, target.line)
    if (row === null) {
      return null
    }
    composerSeq += 1
    /** @type {import('./composer.js').ComposerOptions} */
    const options = {
      id: `composer-${composerSeq}`,
      label: `Comment on ${target.path}:${target.line}`,
      kind: 'inline',
      path: target.path,
      line: target.line,
      side: target.side,
    }
    if (target.startLine !== undefined && target.startLine !== target.line) {
      options.startLine = target.startLine
    }
    return openComposer(row, options, 'row')
  }

  /** The inline comment that a posted review comment becomes on the page. */
  const insertPostedReviewComment = (
    /** @type {Element} */ composerNode,
    /** @type {ReviewComment} */ comment
  ) => {
    const thread = root.querySelector(
      `tr.thread[data-thread="${cssEscape(String(comment.inReplyToId ?? comment.id))}"]`
    )
    const now = getRenderContext()?.now ?? new Date()
    if (comment.inReplyToId !== undefined && thread !== null) {
      const full = thread.querySelector('.thread-full')
      const tbtns = full?.querySelector('.tbtns')
      const template = doc.createElement('template')
      template.innerHTML = commentHtml(comment, now)
      const node = template.content.firstElementChild
      if (node !== null) {
        tbtns?.before(node)
      }
      composerNode.remove()
      return
    }
    const template = doc.createElement('template')
    template.innerHTML = `<table><tbody>${threadRowHtml({ root: comment, replies: [], resolved: false, outdated: comment.outdated, path: comment.path, side: comment.side, line: comment.line }, { now })}</tbody></table>`
    const row = template.content.querySelector('tr')
    const host = composerNode.closest('tr') ?? composerNode
    if (row !== null) {
      host.insertAdjacentElement('afterend', row)
    }
    host.remove()
  }

  /**
   * @param {HTMLElement} button
   * @param {Element} box
   */
  const postFromComposer = (button, box) => {
    const input = composerInput(box)
    if (input === null) {
      showCommandError(button, 'write something first')
      return
    }
    // While it waits for GitHub the box stays, even if the reader opens another one.
    box.setAttribute('data-posting', '1')
    void runCommand(
      button,
      async () => {
        const answer = await postComment(input)
        if (answer.kind === 'issue') {
          const node = nodeFrom(doc, issueCommentHtml(answer.comment, renderNow()))
          if (node !== null) {
            root.querySelector('.conversation .pr-composer-host')?.before(node)
            const count = root.querySelector('.pr-conversation .conversation-count')
            if (count !== null) count.textContent = String(Number(count.textContent) + 1)
          }
          // Only the box that posted goes away; a draft the reader started meanwhile stays.
          box.remove()
        } else {
          insertPostedReviewComment(box, answer.comment)
        }
        toast(root, 'comment posted to github')
        applyCapabilityGating(root, session.capabilities)
      },
      { pendingLabel: 'posting…' }
    ).finally(() => box.removeAttribute('data-posting'))
  }

  /** @param {string} pointId */
  const pointById = pointId => session.artifact.points.find(p => p.id === pointId)

  /**
   * @param {HTMLElement} button
   * @param {Point} point
   */
  const postPoint = (button, point) => {
    void runCommand(
      button,
      async () => {
        // The answer's state marks the point posted, so it collapses with its link wherever it is.
        await postComment({
          kind: 'inline',
          path: point.path,
          line: point.line,
          side: point.side ?? 'new',
          body: pointToMarkdown(point),
          pointFingerprint: point.fingerprint,
        })
        toast(root, 'attention point posted to github')
      },
      { pendingLabel: 'posting…' }
    )
  }

  /**
   * @param {HTMLElement} button
   * @param {string} id
   * @param {boolean} reviewed
   * @param {'layer' | 'file'} kind
   * @param {{ quiet?: boolean }} [reviewOptions] `quiet` keeps a checkbox label intact while it runs
   */
  const markReviewed = (button, id, reviewed, kind, reviewOptions = {}) => {
    const run = async () => {
      await session.setReviewed(id, reviewed)
      const parts = cardForReviewedId(root, id)
      if (parts !== null) {
        setCardCollapsed(parts.card, reviewed)
        parts.card.classList.toggle('is-reviewed', reviewed)
        if (reviewed) {
          const next = nextUnreviewedTarget(root, session, parts.card.id, kind)
          if (next instanceof HTMLElement) {
            // The next card opens, but not a file that the reading level hides whole.
            focusItem(next, 'start', { openTarget: !hiddenByLevel(next) })
          }
        }
      }
      toast(root, reviewed ? `${kind} marked reviewed` : `${kind} reopened`)
    }
    void (reviewOptions.quiet === true
      ? runControl(button, run)
      : runCommand(button, run, { pendingLabel: reviewed ? 'marking…' : 'unmarking…' }))
  }

  /** @param {HTMLElement} button @param {string} fingerprint @param {boolean} dismissed */
  const setDismissed = (button, fingerprint, dismissed) => {
    const point = button.closest('[data-point]')
    void runCommand(
      button,
      async () => {
        try {
          await session.setDismissed(fingerprint, dismissed)
        } catch (err) {
          // The page showed the change before the server answered, which drew the point again:
          // the reason goes next to the command as it is drawn now.
          const now = point?.querySelector(`[data-act="${button.getAttribute('data-act')}"]`)
          if (!(now instanceof HTMLElement) || now === button) throw err
          showCommandError(now, err instanceof Error ? err.message : String(err))
          return
        }
        toast(root, dismissed ? 'attention point dismissed' : 'attention point restored')
      },
      { pendingLabel: dismissed ? 'dismissing…' : 'restoring…' }
    )
  }

  /**
   * The text box of a draft being edited whose text is not the draft's as saved. A submission
   * posts the saved text and closes the box, so the edit would be gone without a word.
   * @returns {HTMLTextAreaElement | null}
   */
  const unsavedDraftEdit = () => {
    for (const box of Array.from(root.querySelectorAll('.composer-box[data-pending-id]'))) {
      const draft = session.pending.find(p => p.id === box.getAttribute('data-pending-id'))
      const input = box.querySelector('textarea')
      if (draft !== undefined && input !== null && composerBody(box) !== draft.body) {
        return input
      }
    }
    return null
  }

  /** @param {HTMLElement} button @param {import('./contract-types.js').ReviewEvent} event */
  const openSignoff = (button, event) => {
    const unsaved = unsavedDraftEdit()
    if (unsaved !== null) {
      showCommandError(button, 'save or cancel the draft you are editing first')
      unsaved.focus()
      return
    }
    const dialog = openSignoffDialog(root, { event })
    const level = getFoldLevel()
    const counts = hiddenAt(level)
    setSignoffFolds(dialog, counts.hidden === 0 ? '' : `Read at the ${level} level · ${hiddenLabel(counts)}`)
    applyCapabilityGating(root, session.capabilities)
    signoffOpening += 1
    const opening = signoffOpening
    void runCommand(
      button,
      async () => {
        try {
          const preview = await readReviewBody(session.prNumber)
          // A body that belongs to an earlier opening is not put in the dialog on screen.
          if (opening === signoffOpening) {
            fillSignoffDialog(dialog, preview)
          }
        } catch (err) {
          // The command that opened the dialog sits behind it, so the reason is shown inside.
          if (opening === signoffOpening) {
            showSignoffError(dialog, errorText(err))
          }
          throw err
        }
      },
      { pendingLabel: 'loading…' }
    )
  }

  /** @param {HTMLElement} button */
  const postSignoff = async button => {
    const dialog = button.closest('dialog')
    if (!(dialog instanceof HTMLDialogElement)) {
      return
    }
    const event = signoffEvent(dialog.getAttribute('data-event'))
    const body = composerBody(dialog)
    const editor = dialog.querySelector('textarea')
    const submittedText = editor?.value ?? ''
    const posted = await runCommand(
      button,
      async () => {
        const { review, submitted, warnings } = await session.postReview(
          event,
          body === '' ? undefined : body
        )
        // GitHub took the comments and not the verdict, so the summary is still only here and the
        // dialog keeps it to post again. GitLab took the summary, and approval is given there.
        const verdictLeft =
          currentHost().kind === 'github' && event !== 'COMMENT' && review.state === 'COMMENTED'
        if (editor && !verdictLeft) editor.defaultValue = submittedText
        const verdict =
          review.state === 'APPROVED'
            ? 'approved'
            : review.state === 'CHANGES_REQUESTED'
              ? 'changes requested'
              : 'review posted'
        const receipt = `${verdict}${submitted > 0 ? ` with ${submitted} comment${submitted === 1 ? '' : 's'}` : ''}`
        // A warning is the one thing still to read in the dialog, which shows the receipt with it.
        if (warnings.length > 0) {
          showSignoffResult(dialog, review, receipt)
          for (const warning of warnings) {
            dialog.querySelector('.signoff-result')?.append(document.createTextNode(` ${warning}`))
          }
          return !verdictLeft
        }
        // The page behind already shows what the review changed, so the dialog gets out of the way,
        // and so does a pane floating over the page, which would cover the receipt.
        dialog.close()
        opts.uncover?.()
        toast(root, receipt, { link: { url: review.url, text: `see it on ${hostLabel()}` } })
        return true
      },
      { pendingLabel: 'posting…' }
    )
    if (posted === true) {
      setDisabledReason(button, 'This review has already been posted')
      button.textContent = 'posted'
    } else if (posted === false) {
      fillSignoffPending(dialog, { pending: 0 })
    }
  }

  /**
   * Switches how much code the page hides, from the control or from the `f` key. The hint under
   * the control says what the new level hides and how much of the diff that is.
   * @param {string} value
   */
  const applyFoldLevel = value => {
    if (!isFoldLevel(value) || value === getFoldLevel()) {
      return
    }
    setFoldLevel(root, value)
    refreshFoldLevel(root, value, hiddenAt(value))
    toast(root, `hiding code: ${value}`, { tone: 'note' })
  }

  /** @param {boolean} on */
  const switchInline = on => {
    setInlineHide({ ...getInlineHide(), hideInline: on }, root)
    toast(root, `${inlineKindsText(getInlineHide().hideInlineKinds)} ${on ? 'hidden' : 'shown'}`)
    saveSettings({ hideInline: on }).catch(() => {
      toast(root, 'could not save the inline switch; it holds for this page only')
    })
  }

  /**
   * Shows a hidden row the reader went to, or turns hiding off, as hiddenItemClick says.
   * @param {Element | null} row
   */
  const goToHidden = row => {
    if (row === null || !isHiddenRow(row, doc.documentElement)) {
      return
    }
    if (getInlineHide().hiddenItemClick === 'show-all') {
      switchInline(false)
    } else {
      showRow(row)
    }
  }

  /**
   * Runs in the capture phase, before the link scrolls to its line, so the page lands with the row
   * in place. It draws the row's file first, because a card draws its diff only when on screen.
   * @param {MouseEvent} event
   */
  const onItemLink = event => {
    const link = event.target instanceof Element ? event.target.closest('a[data-item-link]') : null
    const item = link?.closest('[data-point], [data-pending-id]') ?? null
    if (item === null || !getInlineHide().hideInline) {
      return
    }
    const pointId = item.getAttribute('data-point')
    const draftId = item.getAttribute('data-pending-id') ?? ''
    const path =
      pointId === null
        ? session.pending.find(p => p.id === draftId)?.path
        : session.artifact.points.find(p => p.id === pointId)?.path
    if (path !== undefined) drawCardsOf(root, path)
    goToHidden(
      root.querySelector(
        pointId === null
          ? itemRowSelector('pending', cssEscape(draftId))
          : itemRowSelector('points', cssEscape(pointId))
      )
    )
  }

  /**
   * Draws every diff again in `layout`, keeping the line at the top of the screen where it was, and
   * the open composer, the selection, and the keys' ring on their lines.
   * @param {import('./diff-layouts.js').DiffLayout} layout
   */
  const relayout = layout => {
    const keepPlace = holdReadingPlace()
    const restoreComposer = liftComposer(root)
    const ringed = focused()?.closest('tr.ifind')?.getAttribute('data-fingerprint') ?? null
    setDrawnDiffLayout(layout)
    redrawDiffs(root)
    restoreComposer()
    markSelection(root, selection)
    if (ringed !== null)
      focusItem(root.querySelector(`tr.ifind[data-fingerprint="${cssEscape(ringed)}"]`), null)
    keepPlace()
  }

  /**
   * The line row, or else the card or the element, at the top of the canvas column, and what
   * scrolls it back to the same height once the diffs are drawn again.
   */
  const holdReadingPlace = () => {
    const box = root.querySelector('main')?.getBoundingClientRect()
    if (box === undefined) {
      return () => {}
    }
    const x = box.left + box.width / 2
    const edge = Math.max(box.top, stickyTop())
    // Mid-file the file's header sticks over the top of the column and never moves, so the
    // reader's first line is the one under it.
    const header = doc.elementFromPoint(x, edge + FOCUS_GAP)?.closest('.file-h')
    const hit = doc.elementFromPoint(x, (header?.getBoundingClientRect().bottom ?? edge) + FOCUS_GAP)
    let row = hit?.closest('table.diff tr') ?? null
    while (row !== null && row.id === '') row = row.previousElementSibling
    const line = row === null ? null : parseLineId(row.id)
    const held = line === null ? (hit?.closest('article.file') ?? hit) : row
    if (held === null || held === undefined) {
      return () => {}
    }
    const top = held.getBoundingClientRect().top
    return () => {
      const now = line === null ? held : findRow(root, line.key, line.side, line.line)
      // A card, or anything outside the cards, outlives the redraw; a line may not be drawn again.
      if (now !== null) doc.defaultView?.scrollBy(0, now.getBoundingClientRect().top - top)
    }
  }

  const layoutSwitch = initLayoutSwitch(root, relayout)

  /**
   * Switches the diffs to the other layout from the header's button or the `s` key, and saves it
   * as the reader's choice. Split waits for a column wide enough to hold it.
   */
  const toggleDiffLayout = () => {
    const layout = nextDiffLayout(drawnDiffLayout())
    if (layout === 'split' && !layoutSwitch.fits()) {
      toast(root, TOO_NARROW, { tone: 'note' })
      return
    }
    setChosenDiffLayout(layout)
    layoutSwitch.apply()
    void saveSettings({ diffLayout: layout }).catch(() =>
      toast(root, 'could not save the diff layout to settings.yml', { tone: 'failed' })
    )
  }

  /**
   * Adds what a composer holds to the pending review instead of posting it.
   * @param {HTMLElement} button
   * @param {Element} box
   */
  const queueFromComposer = (button, box) => {
    const input = composerPendingInput(box)
    if (input === null) {
      showCommandError(button, 'write something first')
      return
    }
    box.setAttribute('data-posting', '1')
    void runCommand(
      button,
      async () => {
        await session.addPending(input)
        box.closest('tr.composer')?.remove()
        box.remove()
        toast(root, 'comment added to your review')
      },
      { pendingLabel: 'adding…' }
    ).finally(() => box.removeAttribute('data-posting'))
  }

  /**
   * Saves an edit to a draft that is already in the review.
   * @param {HTMLElement} button
   * @param {Element} box
   */
  const savePending = (button, box) => {
    const id = box.getAttribute('data-pending-id')
    const body = composerBody(box)
    if (id === null) {
      return
    }
    if (body === '') {
      showCommandError(button, 'write something first')
      return
    }
    void runCommand(
      button,
      async () => {
        await session.editPending(id, body)
        const host = box.parentElement
        box.remove()
        if (host !== null) revealConcealed(host.parentNode ?? root)
        toast(root, 'draft updated')
      },
      { pendingLabel: 'saving…' }
    )
  }

  /**
   * Puts an attention point's text in the pending review instead of posting it. The point is
   * tagged with its fingerprint, so once the review lands the point shows the comment it became.
   * @param {HTMLElement} button
   * @param {Point} point
   */
  const queuePoint = (button, point) => {
    void runCommand(
      button,
      async () => {
        await session.addPending({
          path: point.path,
          line: point.line,
          side: point.side ?? 'new',
          body: pointToMarkdown(point),
          pointFingerprint: point.fingerprint,
        })
        toast(root, 'attention point added to your review')
      },
      { pendingLabel: 'adding…' }
    )
  }

  /**
   * @param {HTMLElement} button
   * @param {string} id
   */
  const deletePending = (button, id) => {
    void runCommand(
      button,
      async () => {
        await session.deletePending(id)
        toast(root, 'draft deleted')
      },
      { pendingLabel: 'deleting…' }
    )
  }

  /**
   * Moves a draft of an earlier diff to its attention point's line on the diff on screen: a new
   * draft with the same text takes its place.
   * @param {HTMLElement} button
   * @param {string} id
   */
  const movePendingToPoint = (button, id) => {
    const draft = session.pending.find(p => p.id === id)
    const point = session.artifact.points.find(q => q.fingerprint === draft?.pointFingerprint)
    if (draft === undefined || point === undefined) {
      return
    }
    void runCommand(
      button,
      async () => {
        await session.addPending({
          path: point.path,
          line: point.line,
          side: point.side ?? 'new',
          body: draft.body,
          pointFingerprint: point.fingerprint,
          ...(draft.proposalFingerprint === undefined
            ? {}
            : { proposalFingerprint: draft.proposalFingerprint }),
        })
        await session.deletePending(draft.id)
        toast(root, 'draft moved to the point')
      },
      { pendingLabel: 'moving…' }
    )
  }

  /**
   * Flips one of the overview's switches; see `.is-handled` and `.is-resolved` in CSS.
   * @param {HTMLElement} el the switch
   * @param {'hiding' | 'showingResolved'} which
   */
  const flipSwitch = (el, which) => {
    const line = el.closest('.point-statuses')
    if (line === null) return
    const switches = { ...pointSwitches(line), [which]: el.getAttribute('aria-pressed') !== 'true' }
    const next = nodeFrom(doc, pointStatusesHtml(session.artifact.points, session.state, switches))
    if (next !== null) {
      line.replaceWith(next)
      const toggle = next.querySelector(`[data-act="${el.getAttribute('data-act')}"]`)
      if (toggle instanceof HTMLElement) toggle.focus()
    }
  }

  /**
   * A click on a file's or a point's title, or its toggle, flips what it heads. A double or triple
   * click selects the title to copy it: its first click already flipped it, so the second flips it
   * back and the third does nothing. The click that ends a drag selecting the title flips nothing.
   * @param {HTMLElement} el the title or toggle clicked
   * @param {MouseEvent} event
   * @param {() => void} flip
   */
  const toggleFromTitle = (el, event, flip) => {
    if (event.detail > 1) {
      if (event.detail === 2 && toggledByClick === el) {
        flipInPlace(el, flip)
      }
      toggledByClick = null
      return
    }
    const picked = window.getSelection()
    if (picked !== null && !picked.isCollapsed && el.contains(picked.anchorNode)) {
      toggledByClick = null
      return
    }
    flipInPlace(el, flip)
    toggledByClick = el
  }

  /**
   * Flips what a title heads and keeps the title where it was on screen. Near the end of the page
   * the browser's scroll anchoring would otherwise move it as the body opens or closes: the reader
   * would see the end of a file instead of its start, and the second click of a double click would
   * land on whatever moved under the pointer.
   * @param {HTMLElement} el the title or toggle clicked
   * @param {() => void} flip
   */
  const flipInPlace = (el, flip) => {
    const before = el.getBoundingClientRect().top
    flip()
    const moved = el.getBoundingClientRect().top - before
    if (moved !== 0) {
      window.scrollBy(0, moved)
    }
  }

  /** @type {Record<string, (el: HTMLElement, event: MouseEvent) => void>} */
  const actions = {
    'diff-layout': toggleDiffLayout,
    'rich-diff': el => void switchCardView(el, getRenderContext()),
    'toggle-card': (el, event) => toggleFromTitle(el, event, () => setCardCollapsed(el)),
    'mark-layer': el => {
      const id = el.getAttribute('data-reviewed-id') ?? ''
      markReviewed(el, id, !session.isReviewed(id), 'layer')
    },
    'point-dismiss': el => setDismissed(el, el.getAttribute('data-fingerprint') ?? '', true),
    'point-restore': el => setDismissed(el, el.getAttribute('data-fingerprint') ?? '', false),
    'point-expand': (el, event) => {
      const point = el.closest('[data-point]')
      if (point !== null) {
        toggleFromTitle(el, event, () => setPointExpanded(point))
      }
    },
    'points-density': () => {
      const page = doc.documentElement
      const storage = typeof localStorage === 'undefined' ? null : localStorage
      setPointsDensity(page, readPageDensity(page) === 'compact' ? 'detailed' : 'compact', storage)
      // A point opened by hand closes with the switch, so the list reads as the switch says.
      for (const point of Array.from(root.querySelectorAll('.findings > li[data-expanded]'))) {
        setPointExpanded(point, false)
      }
    },
    'toggle-handled': el => flipSwitch(el, 'hiding'),
    'toggle-resolved': el => flipSwitch(el, 'showingResolved'),
    ...selfReviewActions(session, message => toast(root, message)),
    'point-post': el => {
      const point = pointById(el.getAttribute('data-point') ?? '')
      if (point !== undefined) {
        postPoint(el, point)
      }
    },
    'point-queue': el => {
      const point = pointById(el.getAttribute('data-point') ?? '')
      if (point !== undefined) {
        queuePoint(el, point)
      }
    },
    'comment-line': el => {
      const key = el.getAttribute('data-key') ?? ''
      const path = session.pathForKey(key)
      const line = Number(el.getAttribute('data-line'))
      if (path === undefined || !Number.isInteger(line) || line <= 0) {
        return
      }
      openLineComposer({ key, path, side: el.getAttribute('data-side') === 'old' ? 'old' : 'new', line })
    },
    'comment-selection': () => {
      if (selection !== null) {
        openLineComposer({ ...selection, line: selection.end, startLine: selection.start })
      }
    },
    'composer-post': el => {
      const box = el.closest('.composer-box')
      if (box !== null) {
        postFromComposer(el, box)
      }
    },
    'composer-queue': el => {
      const box = el.closest('.composer-box')
      if (box !== null) {
        queueFromComposer(el, box)
      }
    },
    'pending-edit': el => {
      const id = el.getAttribute('data-pending-id')
      const draft = session.pending.find(p => p.id === id)
      const host = el.closest('.pending-cmt')
      if (draft === undefined || host === null) {
        return
      }
      composerSeq += 1
      // The box replaces the draft it edits, so the reader sees one of the two at a time.
      const node = openComposer(
        host,
        {
          id: `composer-${composerSeq}`,
          label: `Edit your comment on ${draft.path}:${draft.line}`,
          kind: 'inline',
          body: draft.body,
          pendingId: draft.id,
        },
        'block'
      )
      if (node !== null) {
        concealForComposer(host)
      }
    },
    'pending-save': el => {
      const box = el.closest('.composer-box')
      if (box !== null) {
        savePending(el, box)
      }
    },
    'pending-delete': el => {
      const id = el.getAttribute('data-pending-id')
      if (id !== null) {
        deletePending(el, id)
      }
    },
    'pending-to-point': el => {
      const id = el.getAttribute('data-pending-id')
      if (id !== null) {
        movePendingToPoint(el, id)
      }
    },
    'pending-to-summary': el => {
      const draft = session.pending.find(p => p.id === el.getAttribute('data-pending-id'))
      if (draft !== undefined) {
        void runCommand(
          el,
          async () => {
            await session.movePendingToSummary(draft)
            toast(root, 'draft moved to the review summary')
          },
          { pendingLabel: 'moving…' }
        )
      }
    },
    'show-review': () => {
      opts.openReview?.()
    },
    'pending-finish': el => {
      // Finishing a review is the same dialog the sign-off commands open; a review being written
      // usually has something to say, so it opens on the verdict that claims nothing.
      openSignoff(el, 'COMMENT')
    },
    'pending-discard': el => {
      // In the viewer the drafts are the reader's review on GitHub, perhaps begun on GitHub's own
      // page: discarding deletes it there.
      const count = pendingCount(session.state)
      if (
        isViewer() &&
        !window.confirm(`Delete your pending review on GitHub, with its ${pendingLabel(count)}?`)
      ) {
        return
      }
      void runCommand(
        el,
        async () => {
          await session.discardPending()
          toast(root, `${count} pending comment${count === 1 ? '' : 's'} discarded`)
        },
        { pendingLabel: 'discarding…' }
      )
    },
    'markdown-toggle': el => toggleMarkdownPreview(el),
    'composer-cancel': () => {
      closeComposers(root)
    },
    'thread-hide': el => {
      const id = Number(el.getAttribute('data-thread'))
      const row = el.closest('tr.thread')
      void runCommand(
        el,
        async () => {
          await session.setThreadHidden(id, true)
          if (row !== null) {
            setThreadCollapsed(row, true)
          }
        },
        { pendingLabel: 'hiding…' }
      )
    },
    'thread-collapse': el => {
      const row = el.closest('tr.thread')
      if (row !== null) {
        setThreadCollapsed(row, true)
      }
    },
    'thread-show': el => {
      const row = el.closest('tr.thread')
      if (row === null) {
        return
      }
      if (!row.classList.contains('hidden-thread')) {
        // A resolved thread is only folded away on screen, so opening it is local.
        setThreadCollapsed(row, false)
        return
      }
      const id = Number(el.getAttribute('data-thread'))
      void runCommand(
        el,
        async () => {
          await session.setThreadHidden(id, false)
          setThreadCollapsed(row, false)
        },
        { pendingLabel: 'showing…' }
      )
    },
    'thread-reply': el => {
      const full = el.closest('.thread-full')
      const id = Number(el.getAttribute('data-thread'))
      if (full === null || !Number.isInteger(id)) {
        return
      }
      composerSeq += 1
      openComposer(
        full,
        { id: `composer-${composerSeq}`, label: 'Reply', kind: 'reply', inReplyToId: id },
        'block'
      )
    },
    'pr-comment': () => {
      const host = root.querySelector('.conversation .pr-composer-host')
      if (host !== null) {
        composerSeq += 1
        openComposer(
          host,
          { id: `composer-${composerSeq}`, label: 'Comment on this pull request', kind: 'issue' },
          'block'
        )
      }
    },
    signoff: el => {
      openSignoff(el, signoffEvent(el.getAttribute('data-event')))
    },
    'signoff-post': el => void postSignoff(el),
    'signoff-close': el => {
      el.closest('dialog')?.close()
    },
    ask: el => {
      const chat = opts.chat?.() ?? null
      if (chat === null) {
        toast(root, NO_CHAT_NOTE, { tone: 'note' })
        return
      }
      chat.ask(chatContextFromElement(el))
    },
    'show-fold': el => {
      const summary = el.closest('tr.more.fold')
      if (summary instanceof HTMLTableRowElement) {
        setFoldShown(summary, el.getAttribute('aria-expanded') !== 'true')
      }
    },
    'jump-line': el => {
      const line = Number(el.getAttribute('data-line'))
      if (!Number.isInteger(line) || line <= 0) {
        return
      }
      const side = el.getAttribute('data-side') === 'old' ? 'old' : 'new'
      const row = findRow(root, el.getAttribute('data-key') ?? '', side, line)
      if (row === null) {
        return
      }
      // scrollIntoViewSafe raises `reveal-code` first, so a target inside a fold opens on the way.
      scrollIntoViewSafe(row)
      flash(row)
      focusLanding(row)
    },
    settings: el => {
      opts.openSettings?.(el)
    },
    'fold-dir': el => {
      // The folder's list hides with it; a folder folded inside stays folded when this one opens.
      const folded = el.getAttribute('aria-expanded') !== 'false'
      el.setAttribute('aria-expanded', String(!folded))
      opts.foldDir?.(el.getAttribute('data-dir') ?? '', folded)
    },
    'layer-view': el => {
      // A link names the place to open on; the rail's switch keeps the reader's.
      if (el.getAttribute('aria-pressed') !== 'true') {
        opts.setLayerView?.(el.getAttribute('data-view') ?? '', el.getAttribute('href') ?? undefined)
      }
    },
    'toggle-inline': () => {
      switchInline(!getInlineHide().hideInline)
    },
    help: () => {
      openHelpDialog(root)
    },
  }

  /** @param {Event} event */
  const onClick = event => {
    const el = event.target instanceof Element ? event.target.closest('[data-act]') : null
    if (!(el instanceof HTMLElement) || el.hasAttribute('disabled')) {
      return
    }
    const act = actions[el.getAttribute('data-act') ?? '']
    if (act !== undefined) {
      event.preventDefault()
      act(el, /** @type {MouseEvent} */ (event))
    }
  }

  /** @param {Event} event */
  const onChange = event => {
    const input = event.target
    if (input instanceof HTMLSelectElement && input.id === FOLD_LEVEL_SELECT_ID) {
      applyFoldLevel(input.value)
      return
    }
    if (!(input instanceof HTMLInputElement)) {
      return
    }
    const id = input.getAttribute('data-reviewed-id')
    if (id === null) {
      return
    }
    const kind = id.includes('/file:') ? 'file' : 'layer'
    const label = input.closest('label')
    markReviewed(label instanceof HTMLElement ? label : input, id, input.checked, kind, { quiet: true })
  }

  /** @param {PointerEvent} event */
  const onPointerDown = event => {
    confineTextSelection(root, event)
    const target = lineRefFromEvent(event, key => session.pathForKey(key))
    if (target === null) {
      return
    }
    event.preventDefault()
    setSelection(
      selectionReducer(
        selection,
        event.shiftKey ? { type: 'shift-click', target } : { type: 'click', target }
      )
    )
    if (selection !== null && !event.shiftKey) {
      setSelection(selectionReducer(selection, { type: 'drag-start', target }))
    }
  }

  /** @param {PointerEvent} event */
  const onPointerOver = event => {
    if (selection?.dragging !== true) {
      return
    }
    const target = lineRefFromEvent(event, key => session.pathForKey(key))
    if (target !== null) {
      setSelection(selectionReducer(selection, { type: 'drag-over', target }))
    }
  }

  const onPointerUp = () => {
    if (selection?.dragging === true) {
      setSelection(selectionReducer(selection, { type: 'commit' }))
    }
  }

  /** @param {KeyboardEvent} event */
  const onKeyDown = event => {
    const decided = keyAction(event, { pendingG })
    pendingG = decided.pendingG
    if (decided.action === null) {
      return
    }
    // While a dialog is open it owns the keyboard, Esc included: the browser closes it, and the
    // page behind it keeps its selection and its open composer.
    if (doc.querySelector('dialog[open]') !== null) {
      return
    }
    event.preventDefault()
    const order = buildNavOrder(session.artifact)
    const points = openPoints(session.artifact.points, session.state)
    switch (decided.action) {
      case 'next-layer':
      case 'prev-layer':
      case 'next-file':
      case 'prev-file': {
        const [kind, direction] = STEPS[decided.action]
        // The one-point view walks its stops: j and k the layers' openings, n and p every stop.
        const stop = opts.stepStop?.(direction, s => kind !== 'layer' || s.kind === 'layer')
        if (stop !== undefined) {
          if (stop !== null) focusItem(stop, null)
          break
        }
        const item = step(order, itemAround(order, here(order)), kind, direction, isCardShown)
        if (item !== null) {
          const el = byId(item.id)
          // openAtTop writes the history entry itself.
          const opened = kind === 'layer' && opts.openAtTop?.(el) === true
          if (kind === 'layer' && !opened) window.history.pushState(null, '', `#${item.id}`)
          focusItem(el, opened ? null : 'start')
        }
        break
      }
      case 'next-point':
      case 'prev-point': {
        const direction = decided.action === 'next-point' ? 1 : -1
        // The open points' stops, the one on screen first while nothing shown in it has the focus.
        const open = new Set(points.map(p => p.id))
        // The section, or a line a link landed on, is not the point: a point shown there is still
        // the next one.
        const onPoint = (focused()?.closest('[data-point]') ?? null) !== null
        const stop = opts.stepStop?.(direction, s => s.kind === 'point' && open.has(s.point.id), !onPoint)
        if (stop === undefined) {
          stepPoint(order, points, direction)
        } else if (stop !== null) {
          focusItem(stop, null)
        }
        break
      }
      case 'toggle': {
        // A point drawn as its title line opens or collapses itself.
        const at = here(order)
        const collapsible = at?.closest('[data-point]')
        if (collapsible !== null && collapsible !== undefined && pointCollapses(collapsible)) {
          setPointExpanded(collapsible)
          break
        }
        // An open point in focus stands for the file card that holds its line, not the layer it is listed in.
        const point = pointAround(points, at)
        const el = point === undefined ? at : fileCardOf(root, point.path, point.layerId)
        if (el !== null) {
          setCardCollapsed(el)
        }
        break
      }
      case 'reviewed-file':
      case 'reviewed-layer': {
        // A point in focus stands for the file card that holds its line, as with `o`, also once it
        // was acted on, while the page still shows it.
        const at = here(order)
        const point = pointAround(session.artifact.points, at)
        const itemId = itemAround(
          order,
          point === undefined ? at : fileCardOf(root, point.path, point.layerId)
        )
        const item = order.find(i => i.id === itemId)
        const wanted = decided.action === 'reviewed-file' ? 'file' : 'layer'
        const found =
          item?.kind === wanted ? item : wanted === 'layer' && itemId !== null ? layerOf(order, itemId) : null
        if (found === null || found === undefined || found.kind === 'overview') {
          break
        }
        const id = found.kind === 'file' ? reviewedId(found.layerKey, found.path) : reviewedId(found.layerKey)
        const parts = cardForReviewedId(root, id)
        const box = parts?.card.querySelector('input[data-reviewed-id]')
        if (box instanceof HTMLElement) {
          markReviewed(box, id, !session.isReviewed(id), found.kind, { quiet: true })
        }
        break
      }
      case 'comment': {
        if (selection !== null) {
          openLineComposer({ ...selection, line: selection.end, startLine: selection.start })
          break
        }
        // With nothing selected, c comments on the line of the attention point in focus while it shows, open or not.
        const point = pointAround(session.artifact.points, here(order))
        const key = point === undefined ? null : keyForPath(point.path)
        if (point !== undefined && key !== null) {
          const target = { key, path: point.path, side: point.side ?? 'new', line: point.line }
          // The point's diff may be undrawn, off screen, or in a collapsed card.
          drawCardOf(root, point.path, point.layerId)
          const row = findRow(root, key, target.side, target.line)
          if (row !== null) {
            scrollIntoViewSafe(row)
          }
          openLineComposer(target)
        }
        break
      }
      case 'dismiss': {
        const point = pointAround(points, here(order))
        const button =
          point === undefined
            ? null
            : root.querySelector(`[data-point="${cssEscape(point.id)}"] [data-act="point-dismiss"]`)
        if (button instanceof HTMLElement && point !== undefined) {
          setDismissed(button, point.fingerprint, true)
        }
        break
      }
      case 'fold-level':
        // The key steps through the levels, so the reader can open the code up without the mouse.
        applyFoldLevel(nextFoldLevel(getFoldLevel()))
        break
      case 'toggle-inline':
        switchInline(!getInlineHide().hideInline)
        break
      case 'diff-layout':
        toggleDiffLayout()
        break
      case 'overview': {
        const el = byId('overview')
        focusItem(el, opts.openAtTop?.(el) === true ? null : 'start')
        break
      }
      case 'help':
        openHelpDialog(root)
        break
      case 'ask': {
        // `a` asks about whatever is in focus: an attention point, a selection, or the card.
        const chat = opts.chat?.() ?? null
        const target = askTargetFor(here(order), selection)
        if (chat === null) {
          toast(root, NO_CHAT_NOTE, { tone: 'note' })
          break
        }
        chat.ask(target)
        break
      }
      case 'focus-chat':
        opts.chat?.()?.focusInput()
        break
      case 'escape':
        if (closeComposers(root) === 0) {
          setSelection(selectionReducer(selection, { type: 'clear' }))
        }
        break
    }
  }

  root.addEventListener('click', onClick)
  root.addEventListener('change', onChange)
  root.addEventListener('landed', onLanded)
  root.addEventListener('keydown', stepRailFiles)
  root.addEventListener('pointerdown', /** @type {EventListener} */ (onPointerDown))
  root.addEventListener('pointerover', /** @type {EventListener} */ (onPointerOver))
  doc.addEventListener('pointerup', onPointerUp)
  doc.addEventListener('pointercancel', onPointerUp)
  doc.addEventListener('keydown', /** @type {EventListener} */ (onKeyDown))
  doc.addEventListener('click', onItemLink, true)
  const stopCardReveal = wireCardReveal(root)
  applyCapabilityGating(root, session.capabilities)

  return {
    /**
     * What the chat's proposed-resolution card does: resolve the point with the agent's reason as
     * it stands, posting nothing, or open the point's own reason box with it, where the reason can
     * change and also go out as a comment on the point's line. The card offers both only where the
     * point itself offers resolve, so the box opens under the point's own resolve command.
     * @param {'save' | 'edit'} what
     * @param {import('./proposed-comment.js').ProposedResolution} resolution
     * @param {HTMLElement} el
     */
    onProposedResolution(what, resolution, el) {
      const { fingerprint } = resolution.point
      if (what === 'save') {
        const notify = /** @param {string} message */ message => toast(root, message)
        void resolvePoint(session, el, fingerprint, { reason: resolution.reason, comment: false }, notify)
        return
      }
      const fp = cssEscape(fingerprint)
      const point = session.artifact.points.find(p => p.fingerprint === fingerprint)
      if (point !== undefined) {
        // A point of the Other layer sits in its file's diff, which may not be drawn yet.
        drawCardOf(root, point.path, point.layerId)
      }
      const command =
        root.querySelector(`li.finding[data-fingerprint="${fp}"] [data-act="point-settle"]`) ??
        root.querySelector(`tr.ifind[data-fingerprint="${fp}"] [data-act="point-settle"]`)
      if (command === null || point === undefined) {
        showCommandError(el, 'that point is not on this page')
        return
      }
      // The box opens on the canvas, which a floating pane would cover.
      opts.uncover?.()
      const holder = command.closest('[data-point]')
      if (holder !== null) {
        setPointExpanded(holder, true)
      }
      // Scrolling first opens a collapsed card or a hidden layer around the point, so the box can
      // take the focus.
      scrollIntoViewSafe(command)
      openSettleBox(command, point, session, resolution.reason)
    },
    /**
     * What the chat's proposed-comment card does: post it straight away, add it to the pending
     * review, or open the same composer the rest of the page uses, prefilled.
     * @param {import('./chat.js').ProposedAct} what
     * @param {import('./proposed-comment.js').ProposedComment} comment
     * @param {HTMLElement} el
     */
    onProposedComment(what, comment, el) {
      const key = keyForPath(comment.path)
      if (what === 'edit') {
        if (key === null) {
          showCommandError(el, `${comment.path} is not a file of this pull request`)
          return
        }
        composerSeq += 1
        /** @type {import('./composer.js').ComposerOptions} */
        const options = {
          id: `composer-${composerSeq}`,
          label: `Comment on ${comment.path}:${comment.line}`,
          kind: 'inline',
          path: comment.path,
          line: comment.line,
          side: comment.side,
          body: comment.body,
          ...(comment.proposalFingerprint === undefined
            ? {}
            : { proposalFingerprint: comment.proposalFingerprint }),
          ...(comment.point === undefined ? {} : { pointFingerprint: comment.point.fingerprint }),
        }
        if (comment.startLine !== undefined && comment.startLine !== comment.line) {
          options.startLine = comment.startLine
        }
        // The line's diff may not be drawn yet, as in a collapsed Other layer.
        drawCardsOf(root, comment.path)
        const row = findRow(root, key, comment.side, comment.line)
        if (row === null) {
          showCommandError(el, 'that line is not on screen; open the file card first')
          return
        }
        opts.uncover?.()
        // Brings the line on screen: its layer, or the stop that shows it.
        scrollIntoViewSafe(row)
        openComposer(row, options, 'row')
        return
      }
      const target = {
        path: comment.path,
        line: comment.line,
        side: comment.side,
        body: comment.body,
        ...(comment.proposalFingerprint === undefined
          ? {}
          : { proposalFingerprint: comment.proposalFingerprint }),
        // A comment the agent tied to an attention point acts on it, as the point's own text would.
        ...(comment.point === undefined ? {} : { pointFingerprint: comment.point.fingerprint }),
        ...(comment.startLine === undefined || comment.startLine === comment.line
          ? {}
          : { startLine: comment.startLine }),
      }
      // The card draws its commands from the state these change: see `refreshProposed`.
      if (what === 'queue') {
        void runCommand(
          el,
          async () => {
            await session.addPending(target)
            toast(root, 'comment added to your review')
          },
          { pendingLabel: 'adding…' }
        )
        return
      }
      void runCommand(
        el,
        async () => {
          await postComment({ kind: /** @type {const} */ ('inline'), ...target })
          toast(root, 'comment posted to github')
        },
        { pendingLabel: 'posting…' }
      )
    },
    /** Draws the diffs in the layout the settings chose, as far as the column allows. */
    applyDiffLayout() {
      layoutSwitch.apply()
    },
    /** Lets the caller re-apply the gating after the probe answers. */
    refreshCapabilities() {
      applyCapabilityGating(root, session.capabilities)
    },
    stop() {
      unsubscribe()
      setCardRenderedHook(null)
      root.removeEventListener('click', onClick)
      root.removeEventListener('change', onChange)
      root.removeEventListener('landed', onLanded)
      root.removeEventListener('keydown', stepRailFiles)
      root.removeEventListener('pointerdown', /** @type {EventListener} */ (onPointerDown))
      root.removeEventListener('pointerover', /** @type {EventListener} */ (onPointerOver))
      doc.removeEventListener('pointerup', onPointerUp)
      doc.removeEventListener('pointercancel', onPointerUp)
      doc.removeEventListener('keydown', /** @type {EventListener} */ (onKeyDown))
      doc.removeEventListener('click', onItemLink, true)
      stopCardReveal()
      stopPaddingUnderBar()
      layoutSwitch.stop()
    },
  }
}
