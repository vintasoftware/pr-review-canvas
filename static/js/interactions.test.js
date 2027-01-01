// @ts-check
// @vitest-environment happy-dom
// The review screen as the reader works it: collapsing cards, marking them reviewed, dismissing
// attention points, posting comments, hiding threads, and signing off.
import { emptyState } from '../../src/contract/state.js'
import { toPatchMap } from '../../src/git/diff-collector.js'
import { mapIssueComment, mapReviewComment } from '../../src/github/comments.js'
import {
  APP_MARK,
  GH_ISSUE_COMMENTS,
  GH_REVIEW_COMMENTS,
  RUN_PATH_MARKS,
  SYNTHETIC_FILES,
  syntheticArtifact,
} from '../../src/testing/synthetic.js'
import { setChatEnabled } from './ask.js'
import { wireFoldReveal } from './code-folds.js'
import { chosenDiffLayout, setChosenDiffLayout, setDrawnDiffLayout } from './diff-layouts.js'
import { renderDiff } from './diff-renderer.js'
import { renderHeader } from './header.js'
import { setHost, setPendingOnHost, setViewer } from './host.js'
import { carriedOverBarHtml } from './empty-state.js'
import { askTargetFor, nextUnreviewedTarget, padUnderStickyBar, wireReview } from './interactions.js'
import { renderChatShell, wireChat } from './chat.js'
import {
  cardOf,
  defineLayerElements,
  hydrateAll,
  getRenderContext,
  hydrateFileCard,
  PrFileElement,
  renderLayers,
  setCardCollapsed,
  setRenderContext,
  setStartCollapsed,
} from './layers.js'
import { initPlace } from './place.js'
import { withMarks } from './progress.js'
import { renderRail } from './rail.js'
import { renderOverview } from './overview.js'
import { createReviewSession } from './review-session.js'
import { setSelfReview } from './self-review.js'

const NOW = new Date('2026-09-10T12:00:00.000Z')
const artifact = syntheticArtifact()
const files = artifact.files
const patches = toPatchMap(SYNTHETIC_FILES)
const comments = GH_REVIEW_COMMENTS.map(c => mapReviewComment(c, new Set([1001, 1002])))
const issueComments = GH_ISSUE_COMMENTS.map(mapIssueComment)
const BASE = emptyState(NOW.toISOString())
/** The synthetic canvas with its drawn point, fp-1, marked for the author, who may settle it. */
const authored = {
  ...artifact,
  points: artifact.points.map(p =>
    p.fingerprint === 'fp-1' ? { ...p, audience: /** @type {const} */ ('author') } : p
  ),
}
const HEAD = artifact.pr.headSha
const MERGE_BASE = artifact.pr.mergeBaseSha

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

/**
 * @param {import('./contract-types.js').PrState} state
 * @param {import('./contract-types.js').ReviewArtifact} [canvas]
 */
function bundleFor(state, canvas = artifact) {
  return /** @type {import('./contract-types.js').PrBundle} */ ({
    status: 'ready',
    pr: artifact.pr,
    files,
    derivable: true,
    artifact: canvas,
    canvas: {
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      source: 'local',
      manifest: null,
    },
    skillCommand: '/pr-review-canvas 42',
    comments: {
      fetchedAt: NOW.toISOString(),
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      reviewComments: comments,
      issueComments,
    },
    state,
    capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
    chat: { enabled: false, acpx: true },
    largePr: false,
    selfReview: false,
    authorSignOffReason: null,
    mentionCanvas: true,
    canvasComment: true,
    warnings: [],
  })
}

/**
 * The whole review screen, hydrated and wired, with a fake API in place of the server.
 * @param {{ selfReview?: boolean, state?: import('./contract-types.js').PrState, api?: Partial<import('./review-session.js').SessionApi>, capabilities?: import('./contract-types.js').Capabilities, comments?: ReadonlyArray<import('./contract-types.js').ReviewComment>, fetchReviewBody?: (n: import('./contract-types.js').ReviewKey) => Promise<import('./contract-types.js').ReviewBodyResponse>, chat?: () => ReturnType<typeof import('./chat.js').wireChat>, openSettings?: (el: HTMLElement) => void, uncover?: () => void, artifact?: import('./contract-types.js').ReviewArtifact, drawn?: boolean, view?: import('./layer-views.js').PageView }} [opts]
 *   `drawn: false` leaves every diff waiting to be seen, as cards below the fold do in a browser.
 */
function setup(opts = {}) {
  const state = opts.state ?? BASE
  const threadComments = opts.comments ?? comments
  const canvas = opts.artifact ?? artifact
  const bundle = bundleFor(state, canvas)
  setSelfReview(opts.selfReview ?? false, canvas.settled)
  const ctx = {
    artifact: canvas,
    headSha: artifact.pr.headSha,
    mergeBaseSha: artifact.pr.mergeBaseSha,
    files,
    patches,
    comments: threadComments,
    state,
    now: NOW,
  }
  setRenderContext(ctx)
  if (opts.drawn === false) {
    // An observer that never sees a card, so each <pr-file> waits for a key or a link to draw it.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
    defineLayerElements()
  }
  const paths = new Set(files.map(f => f.path))
  document.body.innerHTML =
    `<pr-app id="root">${renderHeader(bundle, { host: 'localhost:3010', theme: 'auto', skin: 'terminal', now: NOW })}` +
    `<div class="layout">${renderRail(artifact, state)}<main id="main">${renderOverview(bundle, { paths, now: NOW })}` +
    `${renderLayers(canvas, files, state, threadComments)}</main></div></pr-app>`
  const root = document.querySelector('#root')
  if (!(root instanceof HTMLElement)) {
    throw new Error('no root')
  }
  if (opts.drawn !== false) {
    hydrateAll(root, ctx)
  }
  /** @type {Array<[string, unknown]>} */
  const calls = []
  // What the server holds, which the page does not get to write directly.
  let stored = state
  /** @type {Record<string, import('./contract-types.js').Settlement>} */
  let settled = { ...canvas.settled }
  let pendingSeq = 0
  /** @type {import('./review-session.js').SessionApi} */
  const api = {
    putReviewed: async (_pr, marks, reviewed) => {
      calls.push(['reviewed', { marks, reviewed }])
      stored = { ...stored, reviewed: withMarks(stored.reviewed, marks, reviewed) }
      return { prNumber: 42, state: stored }
    },
    putDismissed: async (_pr, fingerprint, dismissed) => {
      calls.push(['dismissed', { fingerprint, dismissed }])
      const next = { ...stored.dismissed }
      if (dismissed) {
        next[fingerprint] = { at: NOW.toISOString() }
      } else {
        delete next[fingerprint]
      }
      stored = { ...stored, dismissed: next }
      return { prNumber: 42, state: stored }
    },
    putSettled: async (_pr, fingerprint, input) => {
      calls.push(['settled', { fingerprint, ...input }])
      const { [fingerprint]: _old, ...rest } = settled
      settled = input.settled
        ? { ...rest, [fingerprint]: { reason: input.reason ?? '', at: NOW.toISOString() } }
        : rest
      return {
        settled,
        state: stored,
        sharing: { status: 'shared', url: 'https://github.com/acme/widgets/pull/42#issuecomment-9' },
      }
    },
    putThreadHidden: async (_pr, id, hidden) => {
      calls.push(['hidden', { id, hidden }])
      const next = { ...stored.hiddenThreads }
      if (hidden) {
        next[String(id)] = { at: NOW.toISOString() }
      } else {
        delete next[String(id)]
      }
      stored = { ...stored, hiddenThreads: next }
      return { prNumber: 42, state: stored }
    },
    postComment: async (_pr, input) => {
      calls.push(['comment', input])
      const comment = input.kind === 'issue' ? postedIssueComment() : postedReviewComment(input)
      stored = {
        ...stored,
        posted: [
          ...stored.posted,
          {
            commentId: comment.id,
            at: NOW.toISOString(),
            ...(input.kind === 'inline' && input.pointFingerprint !== undefined
              ? { pointFingerprint: input.pointFingerprint }
              : {}),
          },
        ],
      }
      return input.kind === 'issue'
        ? { kind: 'issue', comment: postedIssueComment(), state: stored }
        : { kind: 'review', comment: postedReviewComment(input), state: stored }
    },
    postReview: async (_pr, input) => {
      calls.push(['review', input])
      // The route sends back the state with the drafts cleared, and says how many went out.
      const drafts = input.includePending === false ? [] : stored.pending
      const created = drafts.map((p, index) => ({
        ...postedReviewComment({ ...p, kind: 'inline' }),
        id: 8001 + index,
        url: `https://github.com/acme/widgets/pull/42#discussion_r${8001 + index}`,
      }))
      const submitted = drafts.length
      if (submitted > 0) {
        stored = {
          ...stored,
          pending: [],
          posted: [
            ...stored.posted,
            ...drafts.map((p, index) => ({
              commentId: 8001 + index,
              at: NOW.toISOString(),
              ...(p.pointFingerprint === undefined ? {} : { pointFingerprint: p.pointFingerprint }),
            })),
          ],
        }
      }
      return {
        review: {
          id: 7001,
          state:
            input.event === 'APPROVE'
              ? 'APPROVED'
              : input.event === 'REQUEST_CHANGES'
                ? 'CHANGES_REQUESTED'
                : 'COMMENTED',
          url: 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001',
          submittedAt: null,
        },
        submitted,
        comments: created,
        warnings: [],
        state: stored,
      }
    },
    addPending: async (_pr, input) => {
      calls.push(['pending-add', input])
      if ('inReplyTo' in input) throw new Error('the local app keeps no reply drafts')
      pendingSeq += 1
      stored = {
        ...stored,
        pending: [
          ...stored.pending,
          {
            id: `p${pendingSeq}`,
            path: input.path,
            line: input.line,
            side: input.side,
            ...(input.startLine === undefined ? {} : { startLine: input.startLine }),
            body: input.body,
            ...(input.pointFingerprint === undefined ? {} : { pointFingerprint: input.pointFingerprint }),
            headSha: HEAD,
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
          },
        ],
      }
      return { prNumber: 42, state: stored }
    },
    editPending: async (_pr, id, body, edit = {}) => {
      const inSummary = edit.inSummary === true ? { inSummary: /** @type {const} */ (true) } : {}
      calls.push(['pending-edit', { id, body, ...inSummary }])
      stored = {
        ...stored,
        pending: stored.pending.map(p => (p.id === id ? { ...p, body, ...inSummary } : p)),
      }
      return { prNumber: 42, state: stored }
    },
    deletePending: async (_pr, id) => {
      calls.push(['pending-delete', { id }])
      stored = { ...stored, pending: stored.pending.filter(p => p.id !== id) }
      return { prNumber: 42, state: stored }
    },
    discardPending: async () => {
      calls.push(['pending-discard', {}])
      stored = { ...stored, pending: [] }
      return { prNumber: 42, state: stored }
    },
    ...opts.api,
  }
  const session = createReviewSession({
    prNumber: 42,
    artifact: canvas,
    files,
    state,
    capabilities: opts.capabilities ?? { canComment: true, tokenKind: 'classic', login: 'octocat' },
    headSha: artifact.pr.headSha,
    mergeBaseSha: artifact.pr.mergeBaseSha,
    api,
  })
  const place = initPlace(root, { view: opts.view ?? 'all' })
  const wiring = wireReview(root, session, {
    place,
    ...(opts.fetchReviewBody ? { fetchReviewBody: opts.fetchReviewBody } : {}),
    ...(opts.chat ? { chat: opts.chat } : {}),
    ...(opts.openSettings ? { openSettings: opts.openSettings } : {}),
    ...(opts.uncover ? { uncover: opts.uncover } : {}),
  })
  wirings.push(place, wiring)
  return { root, session, calls, wiring }
}

/** @param {import('./contract-types.js').PostCommentInput} input */
function postedReviewComment(input) {
  const inReplyToId = input.kind === 'reply' ? input.inReplyToId : undefined
  return /** @type {import('./contract-types.js').ReviewComment} */ ({
    id: 5001,
    author: 'octocat',
    body: input.body,
    path: input.kind === 'inline' ? input.path : 'src/app.ts',
    line: input.kind === 'inline' ? input.line : 4,
    originalLine: 4,
    side: 'new',
    outdated: false,
    commitId: artifact.pr.headSha,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    url: 'https://github.com/acme/widgets/pull/42#discussion_r5001',
    resolved: false,
    ...(inReplyToId === undefined ? {} : { inReplyToId }),
  })
}

function postedIssueComment() {
  return /** @type {import('./contract-types.js').IssueComment} */ ({
    id: 6001,
    author: 'octocat',
    body: 'looks fine',
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    url: 'https://github.com/acme/widgets/pull/42#issuecomment-6001',
  })
}

/** @param {ParentNode} root @param {string} selector */
function click(root, selector) {
  const el = root.querySelector(selector)
  if (!(el instanceof HTMLElement)) {
    throw new Error(`no element for ${selector}`)
  }
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  return el
}

/**
 * The synthetic canvas with a second semantic layer after Run path. It takes `src/new.ts` out of
 * Other, so each chunk still has one layer, as publish checks.
 */
function withSecondLayer() {
  const [runPath, other] = artifact.layers
  if (runPath === undefined || other === undefined) {
    throw new Error('fixture changed')
  }
  const moved = (/** @type {{ path: string }} */ f) => f.path === 'src/new.ts'
  const second = {
    ...runPath,
    id: 'second',
    key: 'second',
    title: 'Second',
    files: other.files.filter(moved),
  }
  const rest = { ...other, files: other.files.filter(f => !moved(f)) }
  return { ...artifact, layers: [runPath, second, rest] }
}

/** @type {Array<{ stop: () => void }>} */
const wirings = []

afterEach(() => {
  for (const wiring of wirings.splice(0)) {
    wiring.stop()
  }
  setRenderContext(null)
  setStartCollapsed(false)
  setHost(undefined)
  setPendingOnHost(false)
  // A test that picks the points' density leaves the page without one, as compactPoints off does.
  delete document.documentElement.dataset['points']
})

describe('card toggles', () => {
  it('collapses and opens a file card without touching anything else', () => {
    const { root } = setup()
    const card = root.querySelector('article.file#file-src_app_ts')
    const checkbox = card?.querySelector('input[data-reviewed]')
    const otherCard = root.querySelector('article.file#file-src_new_name_ts')
    click(root, 'article.file#file-src_app_ts .file-h .chev')
    expect(card?.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    expect(card?.querySelector('.chev')?.getAttribute('aria-expanded')).toBe('false')
    expect(checkbox instanceof HTMLInputElement ? checkbox.checked : true).toBe(false)
    expect(otherCard?.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
    click(root, 'article.file#file-src_app_ts .file-h .chev')
    expect(card?.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
  })

  it('toggles a file card from its name, but not when the click ends a selection in it', () => {
    const { root } = setup()
    const body = root.querySelector('article.file#file-src_app_ts > .file-body')
    const title = root.querySelector('article.file#file-src_app_ts .file-h .path')
    click(root, 'article.file#file-src_app_ts .file-h .path')
    expect(body?.hasAttribute('hidden')).toBe(true)
    click(root, 'article.file#file-src_app_ts .file-h .path')
    expect(body?.hasAttribute('hidden')).toBe(false)

    const text = title?.firstChild
    if (text === null || text === undefined) {
      throw new Error('file title has no text')
    }
    window.getSelection()?.setBaseAndExtent(text, 0, text, 3)
    click(root, 'article.file#file-src_app_ts .file-h .path')
    expect(body?.hasAttribute('hidden')).toBe(false)
    // A selection in the title does not stop the chevron.
    click(root, 'article.file#file-src_app_ts .file-h .chev')
    expect(body?.hasAttribute('hidden')).toBe(true)
    window.getSelection()?.removeAllRanges()
  })

  it('leaves the card as it was after a double or triple click selects the file name', () => {
    const { root } = setup()
    const body = root.querySelector('article.file#file-src_app_ts > .file-body')
    const title = root.querySelector('article.file#file-src_app_ts .file-h .path')
    if (!(title instanceof HTMLElement) || title.firstChild === null) {
      throw new Error('file title has no text')
    }
    const text = title.firstChild
    /** The clicks a browser sends for one press sequence; from the second on, the name is selected. */
    const clicks = (/** @type {number} */ count) => {
      for (let detail = 1; detail <= count; detail++) {
        if (detail === 2) {
          window.getSelection()?.setBaseAndExtent(text, 0, text, 3)
        }
        title.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
      }
      window.getSelection()?.removeAllRanges()
    }
    clicks(2)
    expect(body?.hasAttribute('hidden')).toBe(false)
    clicks(3)
    expect(body?.hasAttribute('hidden')).toBe(false)
    clicks(1)
    expect(body?.hasAttribute('hidden')).toBe(true)
    clicks(2)
    expect(body?.hasAttribute('hidden')).toBe(true)

    // A click that ended a drag flipped nothing, so a second click right after it undoes nothing.
    window.getSelection()?.setBaseAndExtent(text, 0, text, 3)
    title.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    title.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
    window.getSelection()?.removeAllRanges()
    expect(body?.hasAttribute('hidden')).toBe(true)
  })

  it('collapses a layer section from its own chevron', () => {
    const { root } = setup()
    click(root, 'section.layer .layer-h .chev')
    expect(root.querySelector('section.layer > .layer-body')?.hasAttribute('hidden')).toBe(true)
  })

  it('answers null for an element that is in no card', () => {
    document.body.innerHTML = '<div id="x"></div>'
    const el = document.querySelector('#x')
    expect(el === null ? null : cardOf(el)).toBeNull()
    expect(el === null ? null : setCardCollapsed(el)).toBeNull()
  })
})

describe('reviewed state', () => {
  it('marks a file reviewed, collapses it, and counts it in the rail', async () => {
    const { root, calls } = setup()
    const box = root.querySelector('article.file#file-src_app_ts input[data-reviewed]')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    box.checked = true
    box.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    expect(calls).toEqual([['reviewed', { marks: [APP_MARK], reviewed: true }]])
    expect(root.querySelector('article.file#file-src_app_ts .file-body')?.hasAttribute('hidden')).toBe(true)
    expect(root.querySelector('.tree .layers .m')?.textContent).toContain('1 of 3 files')
    expect(root.querySelector('.toast')?.textContent).toBe('file marked reviewed')
  })

  it('marks the layer reviewed from the command under its files, and fills the progress line', async () => {
    const { root, calls } = setup()
    click(root, '.layer-end [data-act="mark-layer"]')
    await flush()
    expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }]])
    expect(root.querySelector('.ptext')?.textContent).toBe('1 of 1 layers reviewed')
    expect(root.querySelector('.pline span')?.getAttribute('style')).toContain('100%')
    expect(root.querySelector('section.layer > .layer-body')?.hasAttribute('hidden')).toBe(true)
    expect(root.querySelector('#approve')?.hasAttribute('disabled')).toBe(false)
    const box = root.querySelector('section.layer input[data-reviewed]')
    expect(box instanceof HTMLInputElement && box.checked).toBe(true)
  })

  it('takes the mark back and says why when the server refuses', async () => {
    const { root } = setup({ api: { putReviewed: () => Promise.reject(new Error('offline')) } })
    const box = root.querySelector('section.layer input[data-reviewed]')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    box.checked = true
    box.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    expect(box.checked).toBe(false)
    expect(root.querySelector('.ptext')?.textContent).toBe('0 of 1 layers reviewed')
    expect(root.querySelector('.cmd-err')?.textContent).toBe('offline')
  })

  it.each([false, true])(
    'opens the layer the reader unmarks and, with startCollapsed %s, its files',
    async startCollapsed => {
      setStartCollapsed(startCollapsed)
      const reviewed = {
        ...BASE,
        reviewedCanvasSha: artifact.pr.headSha,
        reviewed: withMarks({}, RUN_PATH_MARKS, true),
      }
      const { root } = setup({
        state: reviewed,
        // Reopening a layer reopens its files, which is what the real store does.
        api: {
          putReviewed: async () => ({ prNumber: 42, state: { ...reviewed, reviewed: {} } }),
        },
      })
      const card = root.querySelector('article.file#file-src_app_ts')
      expect(card?.classList.contains('is-reviewed')).toBe(true)
      const box = root.querySelector('.layer-ctl input')
      if (!(box instanceof HTMLInputElement)) {
        throw new Error('no checkbox')
      }
      box.checked = false
      box.dispatchEvent(new Event('change', { bubbles: true }))
      await flush()
      expect(root.querySelector('#layer-run-path > .layer-body')?.hasAttribute('hidden')).toBe(false)
      expect(card?.classList.contains('is-reviewed')).toBe(false)
      // The files reopen with the layer, unless the page starts its files closed.
      expect(card?.querySelector('.file-body')?.hasAttribute('hidden')).toBe(startCollapsed)
    }
  )

  it('leaves a layer that is reviewed through its files alone when something else changes', async () => {
    const byFiles = {
      ...BASE,
      reviewed: withMarks({}, RUN_PATH_MARKS, true),
    }
    const { root } = setup({ state: byFiles })
    const layer = root.querySelector('section.layer')
    expect(layer?.classList.contains('is-reviewed')).toBe(true)
    // Dismissing a point redraws the state; the layer stays reviewed and folded away.
    click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-dismiss"]')
    await flush()
    expect(layer?.classList.contains('is-reviewed')).toBe(true)
    expect(root.querySelector('section.layer > .layer-body')?.hasAttribute('hidden')).toBe(true)
  })

  it('opens a reviewed card again when it is unmarked', async () => {
    const reviewed = { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) }
    const { root } = setup({ state: reviewed })
    expect(root.querySelector('section.layer > .layer-body')?.hasAttribute('hidden')).toBe(true)
    const box = root.querySelector('section.layer input[data-reviewed]')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    box.checked = false
    box.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    expect(root.querySelector('section.layer > .layer-body')?.hasAttribute('hidden')).toBe(false)
  })

  it('finds the next card that still needs a look', () => {
    const { root, session } = setup()
    expect(nextUnreviewedTarget(root, session, 'file-src_app_ts', 'file')?.id).toBe('file-src_new_name_ts')
    expect(nextUnreviewedTarget(root, session, 'overview', 'layer')?.id).toBe('layer-run-path')
    // The Other layer is skipped, and there is nothing after the last semantic layer.
    expect(nextUnreviewedTarget(root, session, 'layer-run-path', 'layer')).toBeNull()
  })

  it('opens the next file that Start collapsed closed when a file is marked reviewed', async () => {
    setStartCollapsed(true)
    const { root } = setup()
    const body = root.querySelector('#file-src_new_name_ts > .file-body')
    expect(body?.hasAttribute('hidden')).toBe(true)
    const box = root.querySelector('#file-src_app_ts input[data-reviewed]')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    box.checked = true
    box.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_new_name_ts')
    expect(body?.hasAttribute('hidden')).toBe(false)
  })

  it('opens the next layer after a layer is marked reviewed', async () => {
    setStartCollapsed(true)
    const { root } = setup({ artifact: withSecondLayer() })
    expect(root.querySelector('#layer-second > .layer-body')?.hasAttribute('hidden')).toBe(true)
    click(root, '#layer-run-path .layer-end [data-act="mark-layer"]')
    await flush()
    expect(root.querySelector('.is-focused')?.id).toBe('layer-second')
    expect(root.querySelector('#layer-second > .layer-body')?.hasAttribute('hidden')).toBe(false)
  })

  describe('the last open file of a layer', () => {
    const lastOpen = {
      ...BASE,
      reviewed: withMarks({}, RUN_PATH_MARKS.slice(0, 2), true),
    }
    /** @param {HTMLElement} root */
    const markLast = async root => {
      const box = root.querySelector('#file-src_app_test_ts input[data-reviewed]')
      if (!(box instanceof HTMLInputElement)) {
        throw new Error('no checkbox')
      }
      box.checked = true
      box.dispatchEvent(new Event('change', { bubbles: true }))
      await flush()
    }

    it('moves on to the next layer when every layer shows', async () => {
      const { root } = setup({ artifact: withSecondLayer(), state: lastOpen })
      await markLast(root)
      expect(root.querySelector('.is-focused')?.id).toBe('file-src_new_ts')
    })

    it('stays in its layer when one layer shows at a time', async () => {
      const { root, calls } = setup({ artifact: withSecondLayer(), state: lastOpen, view: 'one' })
      click(root, 'nav.rail a[href="#layer-run-path"]')
      await markLast(root)
      expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS.slice(2), reviewed: true }]])
      expect(root.querySelector('.is-focused')?.id).toBe('layer-run-path')
      expect(root.querySelector('#layer-run-path')?.hasAttribute('hidden')).toBe(false)
      expect(root.querySelector('#layer-second')?.hasAttribute('hidden')).toBe(true)
    })
  })

  it('leaves a file that the reading level hides whole closed when its layer is unmarked', async () => {
    const [runPath, ...rest] = artifact.layers
    if (runPath === undefined) {
      throw new Error('fixture changed')
    }
    const collapsed = runPath.files.map(f =>
      f.path === 'src/new-name.ts' ? { ...f, collapsed: /** @type {const} */ ('light') } : f
    )
    const { root } = setup({ artifact: { ...artifact, layers: [{ ...runPath, files: collapsed }, ...rest] } })
    const closed = () =>
      [...root.querySelectorAll('section.layer article.file')].map(f =>
        f.querySelector('.file-body')?.hasAttribute('hidden')
      )
    expect(closed()).toEqual([false, true, false])
    const box = root.querySelector('.layer-ctl input')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    for (const checked of [true, false]) {
      box.checked = checked
      box.dispatchEvent(new Event('change', { bubbles: true }))
      await flush()
      expect(closed()).toEqual(checked ? [true, true, true] : [false, true, false])
    }
  })

  it('reopens the layer when one of its files is unmarked, and keeps the others', async () => {
    const { root, calls } = setup({ state: { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) } })
    const box = root.querySelector('#file-src_app_ts input[data-reviewed]')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    box.checked = false
    box.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    expect(calls).toEqual([['reviewed', { marks: [APP_MARK], reviewed: false }]])
    expect(root.querySelector('section.layer')?.classList.contains('is-reviewed')).toBe(false)
    expect([...root.querySelectorAll('section.layer .is-reviewed')].map(f => f.id)).toEqual([
      'file-src_new_name_ts',
      'file-src_app_test_ts',
    ])
  })

  it('marks two files of a layer apart whose paths have the same key', async () => {
    const [runPath, ...rest] = artifact.layers
    const [app] = artifact.files
    if (runPath === undefined || app === undefined) {
      throw new Error('fixture changed')
    }
    const twins = [
      { path: 'src/a-b.ts', key: 'src_a_b_ts' },
      { path: 'src/a_b.ts', key: 'src_a_b_ts_2' },
    ].map(f => ({ ...app, ...f, hunks: app.hunks.map((h, i) => ({ ...h, id: `${f.key}#${i + 1}` })) }))
    const cards = twins.map(f => ({
      path: f.path,
      hunks: f.hunks.map(h => h.id),
      isTest: false,
      annotations: [],
    }))
    const { root } = setup({
      artifact: {
        ...artifact,
        files: [...artifact.files, ...twins],
        layers: [{ ...runPath, files: [...runPath.files, ...cards] }, ...rest],
      },
    })
    const box = root.querySelector('article.file[data-path="src/a-b.ts"] input[data-reviewed]')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no checkbox')
    }
    box.checked = true
    box.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    const reviewed = [...root.querySelectorAll('article.file.is-reviewed')]
    expect(reviewed.map(f => f.getAttribute('data-path'))).toEqual(['src/a-b.ts'])
  })

  it('keeps working after the render context is gone', async () => {
    const { root, calls } = setup()
    setRenderContext(null)
    click(root, '.layer-end [data-act="mark-layer"]')
    await flush()
    expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }]])
  })
})

describe('attention points', () => {
  const layerCard = (/** @type {HTMLElement} */ root, /** @type {string} */ fp) =>
    root.querySelector(`section.layer li.finding[data-fingerprint="${fp}"]`)

  it('dismisses a point everywhere it shows, collapses it in place, and counts only the open ones', async () => {
    const { root, calls } = setup()
    expect(root.querySelector('.sevsum')?.textContent).toContain('1')
    click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-dismiss"]')
    await flush()
    expect(calls).toEqual([['dismissed', { fingerprint: 'fp-1', dismissed: true }]])
    for (const el of [layerCard(root, 'fp-1'), root.querySelector('tr.ifind[data-fingerprint="fp-1"]')]) {
      expect(el?.hasAttribute('hidden')).toBe(false)
      expect(el?.getAttribute('data-status')).toBe('dismissed')
      expect(el?.hasAttribute('data-expanded')).toBe(false)
    }
    // The dismissed point stays on the page under the heading, which says so in words.
    expect(root.querySelector('.point-count')?.textContent).toBe('none open')
    expect(root.querySelector('.point-statuses')?.textContent).toContain('1 dismissed')
  })

  it('expands a collapsed point and collapses it again', async () => {
    const { root } = setup({ state: { ...BASE, dismissed: { 'fp-1': { at: NOW.toISOString() } } } })
    const card = layerCard(root, 'fp-1')
    const toggle = click(root, 'section.layer li.finding[data-fingerprint="fp-1"] .p-toggle')
    expect(card?.hasAttribute('data-expanded')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    // The row in the diff keeps its own view.
    expect(root.querySelector('tr.ifind[data-fingerprint="fp-1"]')?.hasAttribute('data-expanded')).toBe(false)
    // The title opens and closes it as well.
    click(root, 'section.layer li.finding[data-fingerprint="fp-1"] .p-title')
    expect(card?.hasAttribute('data-expanded')).toBe(false)
  })

  it('opens an open point of a compact list from its title, and closes every one with the switch', () => {
    document.documentElement.dataset['points'] = 'compact'
    const { root } = setup()
    const card = layerCard(root, 'fp-1')
    click(root, 'section.layer li.finding[data-fingerprint="fp-1"] .p-title')
    expect(card?.hasAttribute('data-expanded')).toBe(true)
    click(root, '[data-act="points-density"]')
    expect(document.documentElement.dataset['points']).toBe('detailed')
    expect(card?.hasAttribute('data-expanded')).toBe(false)
    // A detailed list shows the point whole, so its title opens nothing.
    click(root, 'section.layer li.finding[data-fingerprint="fp-1"] .p-title')
    expect(card?.hasAttribute('data-expanded')).toBe(false)
    click(root, '[data-act="points-density"]')
    expect(document.documentElement.dataset['points']).toBe('compact')
  })

  it('switches the points acted on off the page and back from the overview', () => {
    const { root } = setup({ state: { ...BASE, dismissed: { 'fp-1': { at: NOW.toISOString() } } } })
    const toggle = () => root.querySelector('[data-act="toggle-handled"]')
    click(root, '[data-act="toggle-handled"]')
    expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
    expect(toggle()?.textContent).toBe('show the 1 acted on')
    // The switch is drawn again from the state, and keeps the focus.
    expect(document.activeElement).toBe(toggle())
    click(root, '[data-act="toggle-handled"]')
    expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
    expect(toggle()?.textContent).toBe('hide the 1 acted on')
  })

  it('lets the author settle a point with a reason, and collapses it with the reason', async () => {
    const { root, calls } = setup({ selfReview: true, artifact: authored })
    expect(root.querySelector('.self-review-note')?.textContent).toContain('3 points are marked yours')
    click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-settle"]')
    const box = root.querySelector('.findings .settle-box')
    expect(box?.querySelector('input[name="settle-comment"]')).not.toBeNull()
    // Opening it again keeps the one box.
    click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-settle"]')
    expect(root.querySelectorAll('.findings .settle-box')).toHaveLength(1)
    click(root, '.settle-box [data-act="settle-save"]')
    expect(
      root.querySelector('.settle-box .cmd-error, .settle-box [role="alert"]')?.textContent ?? ''
    ).toContain('reason')
    const reason = box?.querySelector('textarea')
    if (!(reason instanceof HTMLTextAreaElement)) throw new Error('no reason box')
    reason.value = 'Covered by the e2e suite.'
    click(root, '.settle-box [data-act="settle-save"]')
    await flush()
    expect(calls).toEqual([
      [
        'settled',
        {
          fingerprint: 'fp-1',
          settled: true,
          reason: 'Covered by the e2e suite.',
          comment: true,
          headSha: artifact.pr.headSha,
          mergeBaseSha: artifact.pr.mergeBaseSha,
        },
      ],
    ])
    expect(root.querySelector('.settle-box')).toBeNull()
    const card = layerCard(root, 'fp-1')
    expect(card?.getAttribute('data-status')).toBe('resolved')
    expect(card?.querySelector('.p-summary')?.textContent).toContain('Covered by the e2e suite.')
    expect(card?.querySelector('.settled-reason')?.textContent).toContain('Covered by the e2e suite.')
    expect(root.querySelector('.point-statuses')?.textContent).toContain('1 resolved')
    expect(root.querySelector('.self-review-note')?.textContent).toContain('2 points are marked yours')
    expect(root.querySelector('.toast')?.textContent).toContain('canvas comment is updated')
  })

  it('reopens a settled point for the author, and offers settle on it again', async () => {
    const settled = { 'fp-1': { reason: 'Covered.', at: NOW.toISOString() } }
    const { root, calls } = setup({ selfReview: true, artifact: { ...authored, settled } })
    expect(layerCard(root, 'fp-1')?.getAttribute('data-status')).toBe('resolved')
    click(root, 'section.layer li.finding[data-fingerprint="fp-1"] [data-act="point-unsettle"]')
    await flush()
    expect(calls).toEqual([
      [
        'settled',
        {
          fingerprint: 'fp-1',
          settled: false,
          headSha: artifact.pr.headSha,
          mergeBaseSha: artifact.pr.mergeBaseSha,
        },
      ],
    ])
    const card = layerCard(root, 'fp-1')
    expect(card?.getAttribute('data-status')).toBe('open')
    expect(card?.querySelector('[data-act="point-settle"]')).not.toBeNull()
    expect(root.querySelector('.point-statuses')?.textContent).not.toContain('resolved')
  })

  it('shows a reviewer what the author settled, with no way to settle or reopen', () => {
    const settled = {
      'fp-1': {
        reason: 'Covered.',
        at: NOW.toISOString(),
        commentUrl: 'https://github.com/acme/widgets/pull/42#discussion_r1',
      },
    }
    const { root } = setup({ artifact: { ...authored, settled } })
    expect(root.querySelector('[data-act="point-settle"]')).toBeNull()
    expect(root.querySelector('[data-act="point-unsettle"]')).toBeNull()
    expect(root.querySelector('.self-review-note')?.hasAttribute('hidden')).toBe(true)
    const card = layerCard(root, 'fp-1')
    expect(card?.querySelector('.tbtns a')?.getAttribute('href')).toBe(settled['fp-1'].commentUrl)
    expect(card?.querySelector('.pill.audience')?.textContent).toBe('author')
  })

  it('offers resolve on a point the author dismissed only after it is restored', async () => {
    const { root, calls } = setup({ selfReview: true, artifact })
    expect(layerCard(root, 'fp-1')?.querySelector('[data-act="point-settle"]')).not.toBeNull()
    click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-dismiss"]')
    await flush()
    expect(layerCard(root, 'fp-1')?.getAttribute('data-status')).toBe('dismissed')
    expect(layerCard(root, 'fp-1')?.querySelector('[data-act="point-settle"]')).toBeNull()
    click(root, 'section.layer li.finding[data-fingerprint="fp-1"] [data-act="point-restore"]')
    await flush()
    expect(calls).toEqual([
      ['dismissed', { fingerprint: 'fp-1', dismissed: true }],
      ['dismissed', { fingerprint: 'fp-1', dismissed: false }],
    ])
    const card = layerCard(root, 'fp-1')
    expect(card?.getAttribute('data-status')).toBe('open')
    expect(card?.querySelector('[data-act="point-settle"]')).not.toBeNull()
    expect(card?.querySelector('[data-act="point-dismiss"]')).not.toBeNull()
  })

  it.each([false, true])(
    'keeps the card open and shows why when the server refuses a dismissal (self-review %s)',
    async selfReview => {
      const { root } = setup({
        selfReview,
        artifact,
        api: { putDismissed: () => Promise.reject(new Error('offline')) },
      })
      click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-dismiss"]')
      await flush()
      const card = layerCard(root, 'fp-1')
      expect(card?.getAttribute('data-status')).toBe('open')
      expect(card?.querySelector('.cmd-err')?.textContent).toBe('offline')
    }
  )

  it('shows why a restore failed next to the restore command', async () => {
    const { root } = setup({
      state: { ...BASE, dismissed: { 'fp-1': { at: NOW.toISOString() } } },
      api: { putDismissed: () => Promise.reject(new Error('offline')) },
    })
    click(root, 'section.layer li.finding[data-fingerprint="fp-1"] [data-act="point-restore"]')
    await flush()
    const card = layerCard(root, 'fp-1')
    expect(card?.getAttribute('data-status')).toBe('dismissed')
    expect(card?.querySelector('[data-act="point-restore"] + .cmd-err')?.textContent).toBe('offline')
  })

  it.each([false, true])(
    'restores a dismissed point with its usual commands (self-review %s)',
    async selfReview => {
      const { root } = setup({ selfReview, artifact })
      click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-dismiss"]')
      await flush()
      click(root, 'section.layer li.finding[data-fingerprint="fp-1"] [data-act="point-restore"]')
      await flush()
      const card = layerCard(root, 'fp-1')
      expect(card?.classList.contains('is-handled')).toBe(false)
      expect(card?.querySelector('[data-act="point-restore"]')).toBeNull()
      expect(card?.querySelector('[data-act="point-dismiss"]')).not.toBeNull()
      expect(card?.querySelector('[data-act="point-settle"]') !== null).toBe(selfReview)
    }
  )

  it('resolves a point with the reason AI Chat proposed, posting nothing', async () => {
    const { root, calls, wiring } = setup({ selfReview: true, artifact: authored })
    const button = document.createElement('button')
    root.append(button)
    wiring.onProposedResolution(
      'save',
      { point: { fingerprint: 'fp-1', title: 't' }, reason: 'We keep it.' },
      button
    )
    await flush()
    expect(calls).toEqual([
      [
        'settled',
        {
          fingerprint: 'fp-1',
          settled: true,
          reason: 'We keep it.',
          comment: false,
          headSha: artifact.pr.headSha,
          mergeBaseSha: artifact.pr.mergeBaseSha,
        },
      ],
    ])
    expect(layerCard(root, 'fp-1')?.getAttribute('data-status')).toBe('resolved')
  })

  it("opens the point's own reason box with the reason AI Chat proposed", () => {
    // The point waits in the review, so it is collapsed; the box opens on the expanded point.
    const { root, calls, wiring } = setup({
      selfReview: true,
      artifact: authored,
      state: {
        ...BASE,
        pending: [
          {
            id: 'd1',
            path: 'src/app.ts',
            line: 4,
            side: 'new',
            body: 'x',
            pointFingerprint: 'fp-1',
            headSha: artifact.pr.headSha,
            mergeBaseSha: artifact.pr.mergeBaseSha,
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
          },
        ],
      },
    })
    const button = document.createElement('button')
    root.append(button)
    wiring.onProposedResolution(
      'edit',
      { point: { fingerprint: 'fp-1', title: 't' }, reason: 'We keep it.' },
      button
    )
    const card = layerCard(root, 'fp-1')
    expect(card?.hasAttribute('data-expanded')).toBe(true)
    const reason = card?.querySelector('.settle-box textarea')
    if (!(reason instanceof HTMLTextAreaElement)) throw new Error('no reason box')
    expect(reason.value).toBe('We keep it.')
    expect(card?.querySelector('input[name="settle-comment"]')).not.toBeNull()
    expect(calls).toEqual([])
  })

  it('says so when the point has no commands on the page to open the reason box under', () => {
    const { root, wiring } = setup({ selfReview: true, artifact: authored })
    const button = document.createElement('button')
    root.append(button)
    const resolution = { point: { fingerprint: 'fp-unknown', title: 'x' }, reason: 'x' }
    wiring.onProposedResolution('edit', resolution, button)
    expect(root.querySelector('.cmd-err')?.textContent).toBe('that point is not on this page')
  })

  it('closes the reason box on cancel', () => {
    const { root } = setup({ selfReview: true, artifact: authored })
    click(root, '.findings [data-fingerprint="fp-1"] [data-act="point-settle"]')
    click(root, '.settle-box [data-act="settle-cancel"]')
    expect(root.querySelector('.settle-box')).toBeNull()
  })

  it('shows a point that was posted before it was dismissed as posted, with its link', () => {
    const { root } = setup({
      state: {
        ...BASE,
        dismissed: { 'fp-1': { at: NOW.toISOString() } },
        posted: [{ commentId: 1001, pointFingerprint: 'fp-1', at: NOW.toISOString() }],
      },
    })
    const card = layerCard(root, 'fp-1')
    expect(card?.getAttribute('data-status')).toBe('posted')
    expect(card?.querySelector('.tbtns a')?.getAttribute('href')).toBe(
      'https://github.com/acme/widgets/pull/42#discussion_r1001'
    )
  })

  it('posts a point anchored on the old side', async () => {
    setRenderContext({
      artifact,
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      files,
      patches,
      comments,
      state: BASE,
      now: NOW,
    })
    document.body.innerHTML =
      '<div id="root"><button data-act="point-post" data-point="p-3">post</button></div>'
    const root = document.querySelector('#root')
    if (!(root instanceof HTMLElement)) {
      throw new Error('no root')
    }
    /** @type {Array<unknown>} */
    const sent = []
    const session = createReviewSession({
      prNumber: 42,
      artifact,
      files,
      state: BASE,
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        postComment: async (_pr, input) => {
          sent.push(input)
          return { kind: 'review', comment: postedReviewComment(input), state: BASE }
        },
      },
    })
    const place = initPlace(root, { view: 'all' })
    wirings.push(place, wireReview(root, session, { place }))
    click(root, '[data-act="point-post"]')
    await flush()
    expect(sent).toEqual([
      {
        kind: 'inline',
        path: 'src/gone.ts',
        line: 1,
        side: 'old',
        body: expect.stringContaining('Deleted file had no owner'),
        pointFingerprint: 'fp-3',
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
      },
    ])
  })

  it('posts a point as an inline comment and marks the card posted', async () => {
    const { root, calls } = setup()
    click(root, '.findings [data-point="p-1"] [data-act="point-post"]')
    await flush()
    expect(calls).toEqual([
      [
        'comment',
        {
          kind: 'inline',
          path: 'src/app.ts',
          line: 4,
          side: 'new',
          body: expect.stringContaining('**Sum instead of product**'),
          pointFingerprint: 'fp-1',
          headSha: artifact.pr.headSha,
          mergeBaseSha: artifact.pr.mergeBaseSha,
        },
      ],
    ])
    expect(root.querySelector('li.finding[data-point="p-1"] .tbtns a')?.getAttribute('href')).toBe(
      'https://github.com/acme/widgets/pull/42#discussion_r5001'
    )
    expect(root.querySelector('li.finding[data-point="p-1"] [data-act="point-post"]')).toBeNull()
    expect(root.querySelector('tr.ifind[data-point="p-1"] .tbtns a')?.textContent).toBe('view comment')
  })

  it('keeps the posting button when GitHub refuses the point', async () => {
    const { root } = setup({
      api: {
        postComment: async () => {
          throw new Error('github is unavailable')
        },
      },
    })
    click(root, '.findings [data-point="p-1"] [data-act="point-post"]')
    await flush()
    expect(root.querySelector('.findings [data-act="point-post"]')?.textContent).toBe('post to github')
    expect(root.querySelector('.findings .cmd-err')?.textContent).toBe('github is unavailable')
    expect(root.querySelector('.findings .tbtns a')).toBeNull()
  })
})

describe('comment composers', () => {
  it('opens a composer from the gutter, posts it, and shows the comment', async () => {
    const { root, calls } = setup()
    click(root, '#L-src_app_ts-new-4 .plus')
    const box = root.querySelector('tr.composer .composer-box')
    expect(box?.getAttribute('data-path')).toBe('src/app.ts')
    const area = box?.querySelector('textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'look here'
    click(root, 'tr.composer [data-act="composer-post"]')
    await flush()
    expect(calls).toEqual([
      [
        'comment',
        {
          kind: 'inline',
          path: 'src/app.ts',
          line: 4,
          side: 'new',
          body: 'look here',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
        },
      ],
    ])
    expect(root.querySelector('tr.composer')).toBeNull()
    expect(root.querySelector('tr.thread[data-thread="5001"] .cmt .prose')?.textContent).toContain(
      'look here'
    )
    expect(root.querySelector('.toast')?.textContent).toBe('comment posted to github')
  })

  /**
   * The review screen with one moderate fold over the body of the test in src/app.test.ts, and no
   * comments yet, at light.
   */
  function foldedPage() {
    const folded = {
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
    const page = setup({ artifact: folded, comments: [] })
    const select = page.root.querySelector('#fold-level')
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('no level control')
    }
    return {
      ...page,
      counter: page.root.querySelector('.fold-count'),
      line: () => page.root.querySelector('#L-src_app_test_ts-new-3'),
      pick: (/** @type {string} */ level) => {
        select.value = level
        select.dispatchEvent(new Event('change', { bubbles: true }))
      },
      /** @param {string} body */
      write: body => {
        click(page.root, '#L-src_app_test_ts-new-3 .plus')
        const area = page.root.querySelector('tr.composer textarea')
        if (!(area instanceof HTMLTextAreaElement)) {
          throw new Error('no textarea')
        }
        area.value = body
      },
    }
  }

  it.each([
    ['posted alone', 'composer-post'],
    ['submitted in a review', 'composer-queue'],
  ])('opens the code of a new thread %s at a raised level, and counts it open', async (_how, act) => {
    const { root, session, counter, line, pick, write } = foldedPage()

    // Without a thread the fold hides the test body at moderate, and the counter says so.
    pick('moderate')
    expect(line()?.hasAttribute('hidden')).toBe(true)
    expect(counter?.textContent).toContain('lines hidden')
    pick('light')

    write('why this value?')
    // The level rises while the comment is still in the composer, so only the post can reopen
    // the code.
    pick('moderate')
    expect(line()?.hasAttribute('hidden')).toBe(true)
    click(root, `tr.composer [data-act="${act}"]`)
    await flush()
    if (act === 'composer-queue') {
      await session.postReview('COMMENT', undefined)
    }

    expect(line()?.hasAttribute('hidden')).toBe(false)
    expect(root.querySelector('#file-src_app_test_ts .code-fold:not([hidden])')).toBeNull()
    expect(counter?.textContent).toBe('')
  })

  it('keeps a pending draft and its code open at a raised level, and after the card redraws', async () => {
    const { root, counter, line, pick, write } = foldedPage()
    write('needs a guard')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    const draft = () => root.querySelector('#file-src_app_test_ts tr.pending-row')

    pick('moderate')
    expect([line()?.hasAttribute('hidden'), draft()?.hasAttribute('hidden')]).toEqual([false, false])
    expect(counter?.textContent).toBe('')

    const card = root.querySelector('#file-src_app_test_ts')
    const ctx = getRenderContext()
    if (!(card instanceof HTMLElement) || ctx === null) {
      throw new Error('no card')
    }
    hydrateFileCard(card, ctx, { force: true })
    expect([line()?.hasAttribute('hidden'), draft()?.hasAttribute('hidden')]).toEqual([false, false])
    expect(card.querySelector('.code-fold:not([hidden])')).toBeNull()
  })

  it('refuses to post an empty box and keeps it open', async () => {
    const { root, calls } = setup()
    click(root, '#L-src_app_ts-new-4 .plus')
    click(root, 'tr.composer [data-act="composer-post"]')
    await flush()
    expect(calls).toEqual([])
    expect(root.querySelector('tr.composer')).not.toBeNull()
    expect(root.querySelector('.cmd-err')?.textContent).toBe('write something first')
  })

  it('keeps the draft and shows the error when GitHub refuses', async () => {
    const { root } = setup({ api: { postComment: () => Promise.reject(new Error('422 line not in diff')) } })
    click(root, '#L-src_app_ts-new-4 .plus')
    const area = root.querySelector('tr.composer textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'look here'
    click(root, 'tr.composer [data-act="composer-post"]')
    await flush()
    expect(root.querySelector('tr.composer textarea')).toBe(area)
    expect(area.value).toBe('look here')
    expect(root.querySelector('.cmd-err')?.textContent).toBe('422 line not in diff')
  })

  it('cancels a composer, and opens only one at a time', () => {
    const { root } = setup()
    click(root, '#L-src_app_ts-new-4 .plus')
    click(root, '#L-src_app_ts-new-2 .plus')
    expect(root.querySelectorAll('tr.composer').length).toBe(1)
    click(root, 'tr.composer [data-act="composer-cancel"]')
    expect(root.querySelector('tr.composer')).toBeNull()
  })

  it('comments on a deleted line, on the old side', async () => {
    const { root, calls } = setup()
    click(root, '#L-src_app_ts-old-3 .plus')
    const area = root.querySelector('tr.composer textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'why'
    click(root, 'tr.composer [data-act="composer-post"]')
    await flush()
    expect(calls).toEqual([
      [
        'comment',
        {
          kind: 'inline',
          path: 'src/app.ts',
          line: 3,
          side: 'old',
          body: 'why',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
        },
      ],
    ])
  })

  it('adds the comment even after the render context is gone', async () => {
    const { root } = setup()
    click(root, '[data-act="pr-comment"]')
    const area = root.querySelector('.pr-composer-host textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'looks fine'
    setRenderContext(null)
    click(root, '.pr-composer-host [data-act="composer-post"]')
    await flush()
    expect([...root.querySelectorAll('.conversation > .cmt .prose')].at(-1)?.textContent).toContain(
      'looks fine'
    )
  })

  it('replies under a thread', async () => {
    const { root, calls } = setup({ comments: comments.map(c => ({ ...c, resolved: false })) })
    click(root, 'tr.thread[data-thread="1001"] [data-act="thread-reply"]')
    const area = root.querySelector('.thread-full .composer-box textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'agreed'
    click(root, '.thread-full [data-act="composer-post"]')
    await flush()
    expect(calls).toEqual([
      [
        'comment',
        { kind: 'reply', inReplyToId: 1001, body: 'agreed', headSha: HEAD, mergeBaseSha: MERGE_BASE },
      ],
    ])
    expect(root.querySelector('.thread-full .composer-box')).toBeNull()
    expect(
      [...root.querySelectorAll('tr.thread[data-thread="1001"] .cmt .prose')].at(-1)?.textContent
    ).toContain('agreed')
  })

  it('comments on the pull request itself', async () => {
    const { root, calls } = setup()
    expect(root.querySelector('.pr-conversation > summary')?.textContent).toBe('Conversation · 2')
    click(root, '[data-act="pr-comment"]')
    const area = root.querySelector('.pr-composer-host textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'looks fine'
    click(root, '.pr-composer-host [data-act="composer-post"]')
    await flush()
    expect(calls).toEqual([
      ['comment', { kind: 'issue', body: 'looks fine', headSha: HEAD, mergeBaseSha: MERGE_BASE }],
    ])
    expect([...root.querySelectorAll('.conversation > .cmt .prose')].at(-1)?.textContent).toContain(
      'looks fine'
    )
    expect(root.querySelector('.pr-composer-host .composer-box')).toBeNull()
    expect(root.querySelector('.pr-conversation > summary')?.textContent).toBe('Conversation · 3')
  })
})

describe('what the page remembers after a reload', () => {
  it('shows the point as posted, with the link, from the state', () => {
    const posted = {
      ...BASE,
      posted: [{ commentId: 1001, pointFingerprint: 'fp-1', at: NOW.toISOString() }],
    }
    const { root } = setup({ state: posted })
    const card = root.querySelector('li.finding[data-fingerprint="fp-1"] .tbtns a')
    expect(card?.getAttribute('href')).toBe('https://github.com/acme/widgets/pull/42#discussion_r1001')
    expect(root.querySelector('tr.ifind[data-fingerprint="fp-1"] .tbtns a')?.textContent).toBe('view comment')
  })

  it('disables the posting commands of a card that draws after the page was wired', () => {
    const { root, session } = setup({
      capabilities: { canComment: false, tokenKind: 'classic', login: 'octocat', reason: 'no repo scope' },
    })
    const ctx = {
      artifact,
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      files,
      patches,
      comments,
      state: BASE,
      now: NOW,
    }
    const card = root.querySelector('article.file#file-src_new_name_ts')
    if (!(card instanceof HTMLElement)) {
      throw new Error('no card')
    }
    // A card the reader scrolls to later draws its diff then, with its own gutter commands.
    card.querySelector('.diff-host')?.replaceChildren()
    hydrateFileCard(card, ctx)
    expect(session.capabilities.canComment).toBe(false)
    const plus = [...card.querySelectorAll('.plus')]
    expect(plus.length).toBeGreaterThan(0)
    expect(plus.filter(b => b.hasAttribute('disabled')).length).toBe(plus.length)
    expect(plus[0]?.getAttribute('title')).toBe('no repo scope')
    expect(root.querySelector('.capability-note')?.textContent).toContain('no repo scope')
  })
})

describe('threads', () => {
  it('opens and folds a resolved thread on the page without asking the server', async () => {
    const { root, calls } = setup()
    const row = root.querySelector('tr.thread.resolved')
    click(root, 'tr.thread.resolved [data-act="thread-show"]')
    await flush()
    expect(calls).toEqual([])
    expect(row?.querySelector('.thread-full')?.hasAttribute('hidden')).toBe(false)
    click(root, 'tr.thread.resolved [data-act="thread-collapse"]')
    await flush()
    expect(calls).toEqual([])
    expect(row?.querySelector('.thread-collapsed')?.hasAttribute('hidden')).toBe(false)
  })

  it('hides an open thread and shows it again through the server', async () => {
    const { root, calls } = setup({ comments: comments.map(c => ({ ...c, resolved: false })) })
    const row = root.querySelector('tr.thread[data-thread="1001"]')
    click(root, 'tr.thread[data-thread="1001"] [data-act="thread-hide"]')
    await flush()
    expect(calls).toEqual([['hidden', { id: 1001, hidden: true }]])
    expect(row?.querySelector('.thread-collapsed')?.hasAttribute('hidden')).toBe(false)
    expect(row?.classList.contains('hidden-thread')).toBe(true)
    click(root, 'tr.thread[data-thread="1001"] [data-act="thread-show"]')
    await flush()
    expect(calls).toEqual([
      ['hidden', { id: 1001, hidden: true }],
      ['hidden', { id: 1001, hidden: false }],
    ])
    expect(row?.querySelector('.thread-full')?.hasAttribute('hidden')).toBe(false)
  })
})

describe('line selection', () => {
  /** @param {ParentNode} root @param {string} selector @param {{ shiftKey?: boolean }} [opts] */
  function pointerDown(root, selector, opts = {}) {
    const cell = root.querySelector(selector)
    if (!(cell instanceof HTMLElement)) {
      throw new Error(`no cell for ${selector}`)
    }
    cell.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, shiftKey: opts.shiftKey ?? false }))
    return cell
  }

  it('selects a line, extends by dragging, and offers to comment on the range', () => {
    const { root } = setup()
    pointerDown(root, '#L-src_app_ts-new-2 td.ln:nth-child(2)')
    const over = root.querySelector('#L-src_app_ts-new-4 td.ln:nth-child(2)')
    over?.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    expect(root.querySelectorAll('tr.is-selected').length).toBe(3)
    expect(root.querySelector('tr.sel-bar .lbl')?.textContent).toBe('src/app.ts lines 2–4')
    click(root, '[data-act="comment-selection"]')
    const box = root.querySelector('.composer-box')
    expect(box?.getAttribute('data-start-line')).toBe('2')
    expect(box?.getAttribute('data-line')).toBe('4')
  })

  it('takes the side from the column that was clicked', () => {
    const { root } = setup()
    // The left column of a context row is the old file.
    pointerDown(root, '#L-src_app_ts-new-5 td.ln:nth-child(1)')
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    click(root, '[data-act="comment-selection"]')
    expect(root.querySelector('.composer-box')?.getAttribute('data-side')).toBe('old')
  })

  it('keeps the range while the pointer travels over something that is not a line', () => {
    const { root } = setup()
    pointerDown(root, '#L-src_app_ts-new-2 td.ln:nth-child(2)')
    root
      .querySelector('#L-src_app_ts-new-2 td.code')
      ?.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    expect(root.querySelectorAll('tr.is-selected').length).toBe(1)
  })

  it('leaves the page alone when Esc closes a dialog', () => {
    const { root } = setup()
    click(root, '#L-src_app_ts-new-4 .plus')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))
    expect(root.querySelector('#help-dialog')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    // The browser closes the dialog; the draft behind it is still there.
    expect(root.querySelector('.composer-box')).not.toBeNull()
  })

  it('clears the selection on Esc, after closing an open composer first', () => {
    const { root } = setup()
    pointerDown(root, '#L-src_app_ts-new-4 td.ln:nth-child(2)')
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    click(root, '[data-act="comment-selection"]')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(root.querySelector('.composer-box')).toBeNull()
    expect(root.querySelectorAll('tr.is-selected').length).toBe(1)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(root.querySelectorAll('tr.is-selected').length).toBe(0)
  })
})

describe('diff layout', () => {
  /** @param {string} name */
  const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))

  /** A page whose diff column is `width` pixels wide, with saves answered by `fetch`. */
  function wide(
    width = 1200,
    fetch = vi.fn(async (/** @type {string} */ _url, /** @type {RequestInit} */ _init) =>
      Response.json({ settings: {} })
    )
  ) {
    vi.stubGlobal('fetch', fetch)
    const page = setup()
    const main = page.root.querySelector('main')
    if (main !== null) Object.defineProperty(main, 'clientWidth', { configurable: true, value: width })
    return { ...page, fetch }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    setChosenDiffLayout('unified')
    setDrawnDiffLayout('unified')
  })

  it('s draws the diffs side by side and back, saving each choice, with the line on screen kept', async () => {
    const { root, fetch } = wide()
    click(root, '#L-src_app_ts-new-4 .plus')
    const area = root.querySelector('tr.composer textarea')
    if (area instanceof HTMLTextAreaElement) area.value = 'half written'
    key('s')
    expect(root.querySelectorAll('table.diff.split').length).toBeGreaterThan(0)
    expect(root.querySelector('table.diff:not(.split)')).toBeNull()
    expect(root.querySelector('#diff-layout-toggle')?.getAttribute('data-layout')).toBe('split')
    // The open box moved to the new row of its line, text and all.
    expect(root.querySelector('tr.composer')?.previousElementSibling?.id).toBe('L-src_app_ts-new-4')
    expect(root.querySelector('tr.composer textarea')).toBe(area)
    // The header's button switches back.
    click(root, '#diff-layout-toggle')
    await flush()
    expect(root.querySelector('table.diff.split')).toBeNull()
    expect(chosenDiffLayout()).toBe('unified')
    expect(fetch.mock.calls.map(call => JSON.parse(String(call[1]?.body)))).toEqual([
      { diffLayout: 'split' },
      { diffLayout: 'unified' },
    ])
  })

  it('keeps the line at the top of the screen, or else the element there, at the same height', () => {
    const { root } = wide()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    // A line sits lower in the unified layout, where deleted lines take rows of their own.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      /** @this {Element} */
      function () {
        const top = this.closest('table.diff') === null ? 0 : this.closest('table.split') === null ? 300 : 120
        return /** @type {DOMRect} */ ({ top, left: 0, width: 800, height: 20, bottom: top + 20, right: 800 })
      }
    )
    const at = vi.spyOn(document, 'elementFromPoint')
    at.mockImplementation(() => root.querySelector('#L-src_app_ts-new-4 td.code'))
    key('s')
    expect(scrollBy).toHaveBeenLastCalledWith(0, 120 - 300)
    // On a row without a line of its own above any line, the card holds the place.
    at.mockImplementation(() => root.querySelector('table.diff tr.hunk td'))
    key('s')
    expect(scrollBy).toHaveBeenLastCalledWith(0, 0)
    at.mockImplementation(() => null)
    key('s')
    expect(scrollBy).toHaveBeenCalledTimes(2)
    expect(root.querySelector('table.diff.split')).not.toBeNull()
    vi.restoreAllMocks()
  })

  it('leaves the page where it is when the line at the top is not drawn again', () => {
    const { root } = wide()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    // A row of a line the diff does not hold, as a stale row would be.
    root
      .querySelector('#L-src_app_ts-new-4')
      ?.insertAdjacentHTML('afterend', '<tr id="L-src_app_ts-new-999"><td class="code">gone</td></tr>')
    vi.spyOn(document, 'elementFromPoint').mockImplementation(() =>
      root.querySelector('#L-src_app_ts-new-999 td')
    )
    key('s')
    expect(root.querySelector('table.diff.split')).not.toBeNull()
    expect(root.querySelector('#L-src_app_ts-new-999')).toBeNull()
    expect(scrollBy).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('draws a card that waits to be seen in the new layout once it is seen, and none without a canvas', () => {
    const { root } = wide()
    // A card below the fold has no diff yet.
    const host = root.querySelector('#file-src_new_ts .diff-host')
    if (host !== null) host.innerHTML = '<div class="loading">Loading diff…</div>'
    key('s')
    expect(host?.querySelector('table.diff')).toBeNull()
    expect(root.querySelectorAll('table.diff.split').length).toBeGreaterThan(0)
    hydrateAll(root, /** @type {NonNullable<ReturnType<typeof getRenderContext>>} */ (getRenderContext()))
    expect(host?.querySelector('table.diff.split')).not.toBeNull()
    // With no canvas to draw from, a switch leaves the diffs as they are.
    setRenderContext(null)
    key('s')
    expect(root.querySelector('#diff-layout-toggle')?.getAttribute('data-layout')).toBe('unified')
    expect(root.querySelector('table.diff:not(.split)')).toBeNull()
  })

  it('switches a page whose canvas column is gone without looking for a place to hold', () => {
    const { root } = wide()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    root.querySelector('main')?.remove()
    key('s')
    expect(root.querySelector('#diff-layout-toggle')?.getAttribute('data-layout')).toBe('split')
    expect(scrollBy).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('follows the layout the settings dialog saved', () => {
    const { root, wiring } = wide()
    setChosenDiffLayout('split')
    wiring.applyDiffLayout()
    expect(root.querySelectorAll('table.diff.split').length).toBeGreaterThan(0)
    expect(root.querySelector('#diff-layout-toggle')?.textContent).toBe('layout: split')
    setChosenDiffLayout('unified')
    wiring.applyDiffLayout()
    expect(root.querySelector('table.diff.split')).toBeNull()
  })

  it('holds the line under a file header that sticks over the top of the column', () => {
    const { root } = wide()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const header = root.querySelector('article.file .file-h')
    // The header ends 38px down and never moves; the line under it sits lower in unified.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      /** @this {Element} */
      function () {
        const top = this.closest('table.diff') === null ? 0 : this.closest('table.split') === null ? 300 : 120
        const bottom = this === header ? 38 : top + 20
        return /** @type {DOMRect} */ ({ top, left: 0, width: 800, height: 20, bottom, right: 800 })
      }
    )
    const at = vi.spyOn(document, 'elementFromPoint')
    at.mockImplementation((_x, y) =>
      y < 38 ? (header?.querySelector('.path') ?? null) : root.querySelector('#L-src_app_ts-new-4 td.code')
    )
    key('s')
    // Probed once at the top of the column, then under the header.
    expect(at.mock.calls.map(call => call[1])).toEqual([8, 46])
    expect(scrollBy).toHaveBeenLastCalledWith(0, 120 - 300)
    // Under the header of a card with no line there, the card holds the place, not the header.
    at.mockImplementation(() => header?.querySelector('.path') ?? null)
    key('s')
    expect(scrollBy).toHaveBeenLastCalledWith(0, 0)
    vi.restoreAllMocks()
  })

  it('keeps the threads and folds the reader opened, and a reply written in one, across a switch', () => {
    const { root } = wide()
    click(root, 'tr.thread.resolved [data-act="thread-show"]')
    click(root, 'tr.thread.resolved [data-act="thread-reply"]')
    const area = root.querySelector('tr.thread.resolved textarea')
    if (area instanceof HTMLTextAreaElement) area.value = 'still here'
    click(root, '#file-src_app_ts tr.more.fold [data-act="show-fold"]')
    key('s')
    const thread = root.querySelector('tr.thread.resolved')
    expect(root.querySelector('table.diff.split')).not.toBeNull()
    expect(thread?.querySelector('.thread-full')?.hasAttribute('hidden')).toBe(false)
    expect(thread?.querySelector('textarea')).toBe(area)
    expect(
      root
        .querySelector('#file-src_app_ts tr.more.fold [data-act="show-fold"]')
        ?.getAttribute('aria-expanded')
    ).toBe('true')
  })

  it('keeps the ring on the point row it was on', () => {
    const { root } = wide()
    let ringed = null
    for (let i = 0; i < 6 && ringed === null; i++) {
      key(']')
      ringed = root.querySelector('tr.ifind.is-focused')?.getAttribute('data-fingerprint') ?? null
    }
    expect(ringed).not.toBeNull()
    key('s')
    const now = root.querySelector('.is-focused')
    expect(now?.closest('table.diff.split')).not.toBeNull()
    expect(now?.getAttribute('data-fingerprint')).toBe(ringed)
  })

  it('keeps a selection on its side across a switch', () => {
    const { root } = wide()
    const old = root.querySelector('#L-src_app_ts-old-3 td.ln')
    old?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    key('s')
    expect([...root.querySelectorAll('.is-selected')].map(c => c.getAttribute('data-side'))).toEqual([
      'old',
      'old',
      'old',
    ])
  })

  it('says why split waits in a narrow column, and says when the choice was not saved', async () => {
    const narrow = wide(600)
    key('s')
    expect(narrow.root.querySelector('table.diff.split')).toBeNull()
    expect(narrow.root.querySelector('.toast')?.textContent).toContain('split needs a diff column at least')
    expect(narrow.fetch).not.toHaveBeenCalled()
    wirings.splice(0).forEach(w => w.stop())

    const failing = wide(
      1200,
      vi.fn(async () => Promise.reject(new Error('offline')))
    )
    key('s')
    await flush()
    expect(failing.root.querySelector('.toast')?.textContent).toBe(
      'could not save the diff layout to settings.yml'
    )
  })
})

describe('keyboard', () => {
  /** @param {string} name */
  function key(name) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  }

  it('walks the layers and files and toggles the card in focus', () => {
    const { root } = setup()
    key('j')
    expect(root.querySelector('.is-focused')?.id).toBe('layer-run-path')
    key('n')
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_ts')
    // n opens the file it lands on, and o closes it again.
    expect(root.querySelector('#file-src_app_ts .file-body')?.hasAttribute('hidden')).toBe(false)
    key('o')
    expect(root.querySelector('#file-src_app_ts .file-body')?.hasAttribute('hidden')).toBe(true)
    // There is no file before the first one, so the focus stays where it is.
    key('p')
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_ts')
    // k from a file card steps back to the layer that holds it.
    key('k')
    expect(root.querySelector('.is-focused')?.id).toBe('layer-run-path')
    key('g')
    key('o')
    expect(root.querySelector('.is-focused')?.id).toBe('overview')
  })

  it('acts on the card a followed link landed on, not the one the keys left behind', async () => {
    const { root, calls } = setup()
    const body = (/** @type {string} */ id) => root.querySelector(`#${id} .file-body`)
    key('n')
    const place = initPlace(root, { view: 'all' })
    expect(place.follow('#file:src/new-name.ts')).not.toBeNull()
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_new_name_ts')
    key('o')
    expect(body('file-src_new_name_ts')?.hasAttribute('hidden')).toBe(true)
    expect(body('file-src_app_ts')?.hasAttribute('hidden')).toBe(false)
    // A line stands for the file card that holds it.
    expect(place.follow('#line:src/app.ts:4')).not.toBeNull()
    place.stop()
    expect(root.querySelector('.is-focused')?.id).toBe('L-src_app_ts-new-4')
    key('r')
    await flush()
    expect(calls).toEqual([['reviewed', { marks: [APP_MARK], reviewed: true }]])
  })

  it('shows no ring where a clicked link landed, and still acts on it', async () => {
    const { root } = setup()
    key('n')
    const card = root.querySelector('#file-src_new_name_ts')
    if (card === null) throw new Error('no card')
    vi.spyOn(card, 'matches').mockReturnValue(false)
    const place = initPlace(root, { view: 'all' })
    place.follow('#file:src/new-name.ts')
    place.stop()
    expect(root.querySelector('.is-focused')).toBeNull()
    key('o')
    expect(card.querySelector('.file-body')?.hasAttribute('hidden')).toBe(true)
    // The test DOM raises `hashchange` for a pushed entry, which a browser does not.
    await flush()
  })

  it('dismisses the point in focus, not the one the last press left behind', async () => {
    const { root, calls } = setup()
    key(']')
    key('n')
    key('d')
    await flush()
    // The focus moved to a file, so there is no point to dismiss any more.
    expect(calls).toEqual([])
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_ts')
  })

  it('steps with n into a layer not opened yet and opens it, but past a layer marked reviewed', () => {
    setStartCollapsed(true)
    const { root } = setup({ artifact: withSecondLayer() })
    const second = root.querySelector('#layer-second > .layer-body')
    expect(second?.hasAttribute('hidden')).toBe(true)
    key('j')
    for (const press of ['n', 'n', 'n', 'n']) key(press)
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_new_ts')
    expect(second?.hasAttribute('hidden')).toBe(false)

    const reviewed = { ...BASE, reviewed: withMarks({}, ['src/new.ts:added#1'], true) }
    wirings.splice(0).forEach(w => w.stop())
    const again = setup({ artifact: withSecondLayer(), state: reviewed })
    key('j')
    for (const press of ['n', 'n', 'n', 'n']) key(press)
    expect(again.root.querySelector('.is-focused')?.id).toBe('file-src_app_test_ts')
  })

  it('opens and collapses an open point of a compact list with o', () => {
    document.documentElement.dataset['points'] = 'compact'
    const { root } = setup()
    key(']')
    key('o')
    expect(root.querySelector('#point-p-1')?.hasAttribute('data-expanded')).toBe(true)
    key('o')
    expect(root.querySelector('#point-p-1')?.hasAttribute('data-expanded')).toBe(false)
  })

  it('dismisses the point in focus with d, then opens and collapses it with o', async () => {
    const { root, calls } = setup()
    key(']')
    key('d')
    await flush()
    expect(calls).toEqual([['dismissed', { fingerprint: 'fp-1', dismissed: true }]])
    const card = root.querySelector('#point-p-1')
    expect(card?.getAttribute('data-status')).toBe('dismissed')
    key('o')
    expect(card?.hasAttribute('data-expanded')).toBe(true)
    // The point's file card stays as it was.
    expect(root.querySelector('#file-src_app_ts .file-body')?.hasAttribute('hidden')).toBe(false)
    key('o')
    expect(card?.hasAttribute('data-expanded')).toBe(false)
  })

  it('marks the file of a point it dismissed with r, though the point left the open ones', async () => {
    const { root, calls } = setup()
    key(']')
    key('d')
    await flush()
    expect(root.querySelector('#point-p-1')?.classList.contains('is-focused')).toBe(true)
    key('r')
    await flush()
    expect(calls.at(-1)).toEqual(['reviewed', { marks: [APP_MARK], reviewed: true }])
  })

  it('leaves the scroll to a stop of the one-point view, which puts itself on screen', () => {
    const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const { root } = setup({ view: 'points' })
    const card = root.querySelector('#point-p-1')
    if (!(card instanceof HTMLElement)) throw new Error('no point')
    const moved = vi.fn()
    card.scrollIntoView = moved
    // n goes to the point, ] on to the next one, and [ back.
    for (const press of ['n', ']', '[']) key(press)
    expect(document.activeElement).toBe(card)
    expect(card.classList.contains('is-focused')).toBe(true)
    expect(scrolled).toHaveBeenLastCalledWith({ top: 0 })
    expect(moved).not.toHaveBeenCalled()
    scrolled.mockRestore()
  })

  it('leaves the scroll of a layer to one layer at a time, which opens it under its bar', () => {
    const { root } = setup({ view: 'one' })
    const layer = root.querySelector('#layer-run-path')
    if (!(layer instanceof HTMLElement)) throw new Error('no layer')
    const moved = vi.fn()
    layer.scrollIntoView = moved
    const pushed = vi.spyOn(window.history, 'pushState')
    key('j')
    expect(document.activeElement).toBe(layer)
    expect(moved).not.toHaveBeenCalled()
    expect(pushed.mock.calls).toEqual([[{ stop: true }, '', '#layer-run-path']])
    // n steps to a file, not a layer, so it scrolls to the file itself and writes no entry.
    const file = root.querySelector('#file-src_app_ts')
    if (!(file instanceof HTMLElement)) throw new Error('no file')
    file.scrollIntoView = moved
    key('n')
    expect(moved).toHaveBeenCalledOnce()
    expect(pushed).toHaveBeenCalledOnce()
    const overview = root.querySelector('#overview')
    if (!(overview instanceof HTMLElement)) throw new Error('no overview')
    overview.scrollIntoView = moved
    key('g')
    key('o')
    expect(document.activeElement).toBe(overview)
    expect(moved).toHaveBeenCalledOnce()
    pushed.mockRestore()
  })

  it('moves the keyboard focus with the ring', () => {
    setup()
    key('j')
    expect(document.activeElement?.id).toBe('layer-run-path')
    key('n')
    expect(document.activeElement?.id).toBe('file-src_app_ts')
  })

  it('starts from the last point when the first key is the backward one', () => {
    const { root } = setup()
    key('[')
    expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-3')
  })

  it('does nothing for point keys when every point is dismissed', async () => {
    const { root, calls } = setup({
      state: {
        ...BASE,
        dismissed: {
          'fp-1': { at: NOW.toISOString() },
          'fp-2': { at: NOW.toISOString() },
          'fp-3': { at: NOW.toISOString() },
        },
      },
    })
    key(']')
    key('d')
    await flush()
    expect(calls).toEqual([])
    expect(root.querySelector('.is-focused')).toBeNull()
  })

  it('extends the selection with a shift-click and comments on it with c', () => {
    const { root } = setup()
    const first = root.querySelector('#L-src_app_ts-new-2 td.ln:nth-child(2)')
    first?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    const second = root.querySelector('#L-src_app_ts-new-4 td.ln:nth-child(2)')
    second?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, shiftKey: true }))
    expect(root.querySelectorAll('tr.is-selected').length).toBe(3)
    key('c')
    expect(root.querySelector('.composer-box')?.getAttribute('data-start-line')).toBe('2')
    // With nothing selected, c opens nothing.
    key('Escape')
    key('Escape')
    key('c')
    expect(root.querySelector('.composer-box')).toBeNull()
  })

  it('walks the attention points and dismisses the one in focus with d', async () => {
    const { root, calls } = setup()
    key(']')
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
    // The second point belongs to the Other layer, which has no cards: its row takes the ring.
    key(']')
    expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-2')
    key('[')
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
    key('d')
    await flush()
    expect(calls).toEqual([['dismissed', { fingerprint: 'fp-1', dismissed: true }]])
  })

  it('marks the file and the layer in focus reviewed with r and R', async () => {
    const { root, calls } = setup()
    key('n')
    key('r')
    await flush()
    key('R')
    await flush()
    expect(calls).toEqual([
      ['reviewed', { marks: [APP_MARK], reviewed: true }],
      ['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }],
    ])
    expect(root.querySelector('.ptext')?.textContent).toBe('1 of 1 layers reviewed')
  })

  it('reopens a layer and all its files with R, however they were marked, and marks it again', async () => {
    const { root, calls } = setup({ state: { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) } })
    key('j')
    key('R')
    await flush()
    expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS, reviewed: false }]])
    expect(root.querySelector('section.layer > .layer-body')?.hasAttribute('hidden')).toBe(false)
    expect(root.querySelector('.toast')?.textContent).toBe('layer reopened')
    expect(root.querySelectorAll('article.file.is-reviewed')).toHaveLength(0)
    key('R')
    await flush()
    expect(calls.at(-1)).toEqual(['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }])
    // Its files are ticked with it, and folded.
    const cards = [...root.querySelectorAll('section.layer article.file')]
    expect(cards.map(f => f.classList.contains('is-reviewed'))).toEqual([true, true, true])
    expect(cards.every(f => f.querySelector('.file-body')?.hasAttribute('hidden'))).toBe(true)
  })

  it('says the pane is off when a is pressed without it, and hands the keyboard to an open dialog', () => {
    const { root } = setup()
    key('a')
    expect(root.querySelector('.toast')?.textContent).toContain('the AI Chat pane is off')
    key('?')
    const dialog = root.querySelector('#help-dialog')
    expect(dialog).not.toBeNull()
    // The dialog is open, so a key of the page behind it does nothing.
    key('j')
    expect(root.querySelector('.is-focused')).toBeNull()
    if (dialog instanceof HTMLDialogElement) {
      dialog.close()
    }
    key('j')
    expect(root.querySelector('.is-focused')?.id).toBe('layer-run-path')
  })

  it('steps to the layer after the one that holds the point in focus', () => {
    const { root } = setup()
    key(']')
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
    key('j')
    expect(root.querySelector('.is-focused')?.id).toBe('layer-other')
    key(']')
    key('k')
    // The ring was on a row of the Other layer's diff, so k lands on that layer.
    expect(root.querySelector('.is-focused')?.id).toBe('layer-other')
  })

  it('steps to the points around the card in focus, in page order', () => {
    const { root } = setup({ artifact: { ...artifact, points: [...artifact.points].reverse() } })
    key(']')
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
    key('n')
    // The layer lists its points above its files, so [ from its first file goes back to them.
    key('[')
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
    key('j')
    key(']')
    expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-2')
  })

  it('goes on to the next point after dismissing one, not back to the first', async () => {
    const { root, calls } = setup()
    key(']')
    key(']')
    key('d')
    await flush()
    expect(calls).toEqual([['dismissed', { fingerprint: 'fp-2', dismissed: true }]])
    key(']')
    expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-3')
  })

  it('opens the closed Other layer to show a point in it, and n passes over its hidden files', () => {
    const { root } = setup()
    key('n')
    key('n')
    key('n')
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_test_ts')
    key('n')
    expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_test_ts')
    // The first point after the last file of the layer is in the Other layer.
    key(']')
    expect(root.querySelector('#layer-other details')?.hasAttribute('open')).toBe(true)
    expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-2')
  })

  it('opens a reviewed layer to show a point in it', () => {
    const { root } = setup({ state: { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) } })
    expect(root.querySelector('#layer-run-path .layer-body')?.hasAttribute('hidden')).toBe(true)
    key(']')
    expect(root.querySelector('#layer-run-path .layer-body')?.hasAttribute('hidden')).toBe(false)
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
  })

  it('comments on the line of the point in focus with c, collapses its file card with o, and marks its layer with R', async () => {
    const { root, calls } = setup()
    key(']')
    key('c')
    const box = root.querySelector('.composer-box')
    expect(box?.closest('tr')?.previousElementSibling?.id).toBe('L-src_app_ts-new-4')
    key('Escape')
    // o collapses the file card of the point's line, and leaves the layer it is listed in open.
    key('o')
    expect(root.querySelector('#file-src_app_ts .file-body')?.hasAttribute('hidden')).toBe(true)
    expect(root.querySelector('#layer-run-path .layer-body')?.hasAttribute('hidden')).toBe(false)
    key('R')
    await flush()
    expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }]])
  })

  it('steps from the card at the top of the screen once the focused one is scrolled away', () => {
    const { root } = setup()
    root
      .querySelector('#main')
      ?.insertAdjacentHTML('afterbegin', '<div class="stale-bar outdated-bar">outdated</div>')
    /** Viewport tops by id, as if the reader had scrolled; everything else is not drawn. */
    /** @type {Record<string, number>} */
    let tops = {
      overview: -1500,
      'layer-run-path': -900,
      'file-src_app_ts': 30,
      'file-src_new_name_ts': 400,
      'file-src_app_test_ts': 600,
      'layer-other': 900,
    }
    /** @this {Element} */
    function fakeRect() {
      const bar = this.classList.contains('outdated-bar')
      const top = bar ? 0 : tops[this.id]
      return top === undefined ? new DOMRect() : new DOMRect(0, top, 100, bar ? 40 : 100)
    }
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(fakeRect)
    try {
      // Nothing has the ring yet: the file just under the outdated bar is where the reader is.
      key('n')
      expect(root.querySelector('.is-focused')?.id).toBe('file-src_new_name_ts')
      // The focused card is on screen, so p steps from it.
      key('p')
      expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_ts')
      tops = { ...tops, 'file-src_app_ts': -700, 'file-src_new_name_ts': -400, 'file-src_app_test_ts': 20 }
      key('j')
      expect(root.querySelector('.is-focused')?.id).toBe('layer-other')
    } finally {
      rect.mockRestore()
    }
  })

  it('scrolls a card to the top of the screen under a note, which does not stick', () => {
    const { root } = setup()
    root
      .querySelector('#main')
      ?.insertAdjacentHTML(
        'afterbegin',
        carriedOverBarHtml({ canvasHeadSha: 'c'.repeat(40), currentHeadSha: 'a'.repeat(40) })
      )
    /** @type {Record<string, number>} */
    const tops = {
      overview: -1500,
      'layer-run-path': -900,
      'file-src_app_ts': 30,
      'file-src_new_name_ts': 400,
    }
    /** @this {Element} */
    function fakeRect() {
      const bar = this.classList.contains('stale-bar')
      const top = bar ? 0 : tops[this.id]
      return top === undefined ? new DOMRect() : new DOMRect(0, top, 100, bar ? 40 : 100)
    }
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(fakeRect)
    try {
      // The file 30px down is the next card: the note covers nothing, so it takes no room.
      key('n')
      expect(root.querySelector('.is-focused')?.id).toBe('file-src_app_ts')
    } finally {
      rect.mockRestore()
    }
  })

  it('comments on the new side of a point that names no side, and o collapses its card', () => {
    const { root } = setup()
    key(']')
    key(']')
    expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-2')
    key('c')
    expect(root.querySelector('.composer-box')?.closest('tr')?.previousElementSibling?.id).toBe(
      'L-src_app_ts-new-13'
    )
    key('Escape')
    // o collapses the Other layer's card that holds the point's row.
    key('o')
    expect(root.querySelector('#file-src_app_ts-other .file-body')?.hasAttribute('hidden')).toBe(true)
  })

  it('leaves the point alone once R moves the ring to the next layer', async () => {
    const { root, calls } = setup({ artifact: withSecondLayer() })
    key(']')
    expect(root.querySelector('.is-focused')?.id).toBe('point-p-1')
    key('R')
    await flush()
    expect(root.querySelector('.is-focused')?.id).toBe('layer-second')
    key('c')
    key('d')
    await flush()
    expect(root.querySelector('.composer-box')).toBeNull()
    expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }]])
  })

  it('opens the collapsed card of a point to comment on its line with c', () => {
    const { root } = setup({ state: { ...BASE, reviewed: withMarks({}, [APP_MARK], true) } })
    expect(root.querySelector('#file-src_app_ts .file-body')?.hasAttribute('hidden')).toBe(true)
    key(']')
    key('c')
    const box = root.querySelector('.composer-box')
    expect(box?.closest('tr')?.previousElementSibling?.id).toBe('L-src_app_ts-new-4')
    expect(box?.closest('[hidden]')).toBeNull()
  })

  it('draws the diff of a point that is waiting to be seen, to comment on its line with c', () => {
    const { root } = setup({ drawn: false })
    try {
      expect(root.querySelector('#file-src_app_ts .loading')).not.toBeNull()
      key(']')
      key('c')
      expect(root.querySelector('.composer-box')?.closest('tr')?.previousElementSibling?.id).toBe(
        'L-src_app_ts-new-4'
      )
      key('Escape')
      // ] draws only the diff that holds the next point, so the other Other file still waits.
      key(']')
      expect(root.querySelector('.is-focused')?.getAttribute('data-point')).toBe('p-2')
      expect(root.querySelector('#file-src_gone_ts .loading')).not.toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('draws the diff of a point not drawn yet and opens its box on the canvas, past a floating pane', () => {
    const uncover = vi.fn()
    try {
      const { root, wiring } = setup({ selfReview: true, drawn: false, uncover })
      expect(root.querySelector('tr.ifind[data-fingerprint="fp-3"]')).toBeNull()
      const button = document.createElement('button')
      root.append(button)
      wiring.onProposedResolution(
        'edit',
        { point: { fingerprint: 'fp-3', title: 't' }, reason: 'Unused.' },
        button
      )
      const reason = root.querySelector('tr.ifind[data-fingerprint="fp-3"] .settle-box textarea')
      expect(reason instanceof HTMLTextAreaElement && reason.value).toBe('Unused.')
      expect(root.querySelector('.cmd-err')).toBeNull()
      expect(uncover).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('draws the cards a key’s scroll brings on screen, then scrolls to its target again', () => {
    const { root } = setup({ drawn: false })
    const cards = Array.from(root.querySelectorAll('pr-file'))
    for (const card of cards) {
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 100, 100))
    }
    const layer = root.querySelector('#layer-run-path')
    if (!(layer instanceof HTMLElement)) throw new Error('no layer')
    const moved = vi.fn()
    layer.scrollIntoView = moved
    try {
      key('j')
      expect(moved).toHaveBeenCalledTimes(2)
      expect(cards.every(card => card instanceof PrFileElement && card.rendered)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('stops listening once the screen is torn down', () => {
    const { root, wiring } = setup()
    wiring.stop()
    key('j')
    expect(root.querySelector('.is-focused')).toBeNull()
  })
})

describe('capability gating and sign-off', () => {
  it('disables everything that posts when the token may not', () => {
    const { root } = setup({
      capabilities: { canComment: false, tokenKind: 'classic', login: 'octocat', reason: 'no repo scope' },
    })
    const plus = root.querySelector('.plus')
    expect(plus?.hasAttribute('disabled')).toBe(true)
    expect(plus?.getAttribute('title')).toBe('no repo scope')
    expect(root.querySelector('#request-changes')?.hasAttribute('disabled')).toBe(true)
    plus?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(root.querySelector('.composer-box')).toBeNull()
  })

  it('shows the generated body and posts the review', async () => {
    const preview = {
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      body: 'Reviewed 1 of 1 layer.',
      unreviewed: [],
      pending: 0,
    }
    const { root, calls } = setup({
      state: { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) },
      fetchReviewBody: async () => preview,
    })
    click(root, '#approve')
    await flush()
    const dialog = root.querySelector('#signoff-dialog')
    expect(dialog?.querySelector('textarea')?.value).toBe('Reviewed 1 of 1 layer.')
    expect(dialog?.querySelector('.signoff-target')?.textContent).toContain('on commit aaaaaaa')
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(calls).toEqual([
      [
        'review',
        { event: 'APPROVE', body: 'Reviewed 1 of 1 layer.', headSha: HEAD, mergeBaseSha: MERGE_BASE },
      ],
    ])
    // Posted with nothing to warn about: the dialog closes, and the toast links to the review.
    expect(dialog instanceof HTMLDialogElement && dialog.open).toBe(false)
    expect(root.querySelector('.toast')?.textContent).toBe('approved · see it on GitHub')
    expect(root.querySelector('.toast a')?.getAttribute('href')).toContain('pullrequestreview-7001')
  })

  it('keeps the summary to post again when GitHub takes the comments and not the verdict', async () => {
    const warning = 'Your comments are posted, but your verdict is not: HTTP 502.'
    /** @type {Array<string | undefined>} */
    const bodies = []
    const { root } = setup({
      state: { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) },
      fetchReviewBody: async () => ({ headSha: HEAD, body: 'ship it', unreviewed: [], pending: 1 }),
      api: {
        postReview: async (_pr, input) => {
          bodies.push(input.body)
          const first = bodies.length === 1
          return {
            review: {
              id: 7001,
              state: first ? 'COMMENTED' : 'APPROVED',
              url: 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001',
              submittedAt: null,
            },
            submitted: first ? 1 : 0,
            comments: [],
            warnings: first ? [warning] : [],
            state: BASE,
          }
        },
      },
    })
    click(root, '#approve')
    await flush()
    const area = root.querySelector('#signoff-dialog textarea')
    if (!(area instanceof HTMLTextAreaElement)) throw new Error('no summary box')
    area.value = 'my own summary'
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(root.querySelector('.signoff-result')?.textContent).toContain(warning)
    const post = root.querySelector('[data-act="signoff-post"]')
    expect(post?.hasAttribute('disabled')).toBe(false)
    // The comments are out, so neither the note nor the button names them again.
    expect(post?.textContent).toBe('post review')
    expect(root.querySelector('.signoff-pending')?.textContent).toBe('')
    expect(area.value).not.toBe(area.defaultValue)
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(bodies).toEqual(['my own summary', 'my own summary'])
    expect(root.querySelector('.toast')?.textContent).toBe('approved · see it on GitHub')
  })

  it('announces the returned outcome when comments publish but approval fails', async () => {
    setHost({ kind: 'gitlab', label: 'GitLab', webBase: 'https://gitlab.com' })
    const warning = 'Comments published, but approval failed. Approve the merge request in GitLab.'
    let submissions = 0
    const { root, session } = setup({
      state: { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) },
      fetchReviewBody: async () => ({ headSha: HEAD, body: 'ship it', unreviewed: [], pending: 1 }),
      api: {
        postReview: async (_pr, input) => {
          submissions++
          expect(input.event).toBe('APPROVE')
          return {
            review: {
              id: 42,
              state: 'COMMENTED',
              url: 'https://gitlab.com/acme/widgets/-/merge_requests/42',
              submittedAt: null,
            },
            submitted: 1,
            comments: [],
            warnings: [warning],
            state: BASE,
          }
        },
      },
    })
    click(root, '#approve')
    await flush()
    click(root, '[data-act="signoff-post"]')
    await flush()
    // A warning is still to read, so the dialog stays open with it, and its result line, a status
    // region of its own, carries the receipt instead of a toast.
    expect(root.querySelector('#signoff-dialog')?.hasAttribute('open')).toBe(true)
    expect(root.querySelector('.signoff-result')?.textContent).toBe(
      `review posted with 1 comment · see it on GitLab ${warning}`
    )
    expect(root.querySelector('.toast')).toBeNull()
    const post = root.querySelector('[data-act="signoff-post"]')
    expect(post?.hasAttribute('disabled')).toBe(true)
    expect(post?.textContent).toBe('posted')
    await session.setDismissed('fp-1', true)
    expect(post?.hasAttribute('disabled')).toBe(true)
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(submissions).toBe(1)
  })

  it('sends no body when the reader emptied the box, and says that changes were asked for', async () => {
    const { root, calls } = setup({
      fetchReviewBody: async () => ({
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
        body: 'body',
        unreviewed: ['Run path'],
        pending: 0,
      }),
    })
    click(root, '#request-changes')
    await flush()
    const area = root.querySelector('#signoff-dialog textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = '   '
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(calls).toEqual([['review', { event: 'REQUEST_CHANGES', headSha: HEAD, mergeBaseSha: MERGE_BASE }]])
    expect(root.querySelector('.toast')?.textContent).toBe('changes requested · see it on GitHub')
  })

  it('says inside the dialog when the body could not be read', async () => {
    const { root } = setup({
      fetchReviewBody: () => Promise.reject(new Error('the canvas is for another commit')),
    })
    click(root, '#request-changes')
    await flush()
    expect(root.querySelector('#signoff-dialog .signoff-result')?.textContent).toBe(
      'the canvas is for another commit'
    )
    expect(root.querySelector('[data-act="signoff-post"]')?.hasAttribute('disabled')).toBe(true)
  })

  it('asks for changes at any time and shows what the server said when it fails', async () => {
    const { root } = setup({
      api: { postReview: () => Promise.reject(new Error('502 github is down')) },
      fetchReviewBody: async () => ({
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
        body: 'body',
        unreviewed: ['Run path'],
        pending: 0,
      }),
    })
    click(root, '#request-changes')
    await flush()
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(root.querySelector('#signoff-dialog .cmd-err')?.textContent).toBe('502 github is down')
  })
})

describe('padUnderStickyBar', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.documentElement.style.removeProperty('scroll-padding-top')
  })

  it('keeps the page scroll padding at the bar height as it wraps, and clears it on stop', () => {
    /** @type {() => void} */
    let resized = () => {}
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(/** @type {() => void} */ callback) {
          resized = callback
        }
        observe() {}
        disconnect = disconnect
      }
    )
    let height = 40
    const bar = document.createElement('div')
    vi.spyOn(bar, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 100, height))
    const stop = padUnderStickyBar(document, bar)
    expect(document.documentElement.style.scrollPaddingTop).toBe('40px')
    height = 72
    resized()
    expect(document.documentElement.style.scrollPaddingTop).toBe('72px')
    stop()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(document.documentElement.style.scrollPaddingTop).toBe('')
  })

  it('leaves the page alone with no bar', () => {
    padUnderStickyBar(document, null)()
    expect(document.documentElement.style.scrollPaddingTop).toBe('')
  })
})

describe('a page that lost the elements a command expects', () => {
  /**
   * The same wiring over a bare page: every handler must give up quietly instead of throwing.
   * @param {string} html
   */
  function bare(html) {
    setRenderContext({
      artifact,
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      files,
      patches,
      comments,
      state: BASE,
      now: NOW,
    })
    document.body.innerHTML = `<div id="root">${html}</div>`
    const root = document.querySelector('#root')
    if (!(root instanceof HTMLElement)) {
      throw new Error('no root')
    }
    /** @type {Array<[string, unknown]>} */
    const calls = []
    const session = createReviewSession({
      prNumber: 42,
      artifact,
      files,
      state: BASE,
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: async (_pr, marks, reviewed) => {
          calls.push(['reviewed', { marks, reviewed }])
          return { prNumber: 42, state: BASE }
        },
        putDismissed: async () => {
          calls.push(['dismissed', {}])
          return { prNumber: 42, state: BASE }
        },
        putThreadHidden: async () => {
          calls.push(['hidden', {}])
          return { prNumber: 42, state: BASE }
        },
        postComment: async () => {
          calls.push(['comment', {}])
          return { kind: 'issue', comment: postedIssueComment(), state: BASE }
        },
        postReview: async () => {
          calls.push(['review', {}])
          return {
            review: { id: 1, state: 'APPROVED', url: 'https://github.com/x', submittedAt: null },
            comments: [],
            warnings: [],
            submitted: 0,
            state: BASE,
          }
        },
      },
    })
    const place = initPlace(root, { view: 'all' })
    const wiring = wireReview(root, session, { place })
    wirings.push(place, wiring)
    return { root, calls, wiring, session }
  }

  it('does nothing for commands whose target is missing', async () => {
    const { root, calls } = bare(
      '<button data-act="point-post" data-point="nope">post</button>' +
        '<button data-act="point-dismiss">dismiss</button>' +
        '<button data-act="point-restore">restore</button>' +
        '<button data-act="mark-layer">mark</button>' +
        '<button data-act="comment-line" data-key="src_app_ts" data-side="new" data-line="4">+</button>' +
        '<button data-act="point-expand">show</button>' +
        '<button data-act="comment-line" data-key="nope" data-line="0">+</button>' +
        '<button data-act="comment-selection">comment</button>' +
        '<button data-act="composer-post">post</button>' +
        '<button data-act="composer-cancel">cancel</button>' +
        '<button data-act="thread-reply" data-thread="nan">reply</button>' +
        '<button data-act="signoff-post">post review</button>' +
        '<button data-act="signoff-close">close</button>' +
        '<button data-act="pr-comment">comment</button>' +
        '<button data-act="nothing">x</button>' +
        '<input type="checkbox" data-reviewed>'
    )
    for (const el of Array.from(root.querySelectorAll('button'))) {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    await flush()
    root.querySelector('input')?.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    // Dismiss and restore reach the server; the rest find no target, a mark without its card included.
    expect(calls).toEqual([
      ['dismissed', {}],
      ['dismissed', {}],
    ])
    expect(root.querySelector('.composer-box')).toBeNull()
  })

  it('ignores keys when there is nothing to act on', async () => {
    const { root, calls } = bare('<p>nothing here</p>')
    for (const k of ['j', 'n', ']', '[', 'o', 'r', 'R', 'c', 'd', 'z']) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
    }
    await flush()
    expect(calls).toEqual([])
    expect(root.querySelector('.is-focused')).toBeNull()
  })

  it('still records a hide whose row is gone, and posts a point that names no side', async () => {
    const { root, calls } = bare(
      '<button data-act="thread-hide" data-thread="1001">hide</button>' +
        '<button data-act="thread-show" data-thread="1001">show</button>' +
        '<button data-act="point-post" data-point="p-2">post</button>'
    )
    for (const el of Array.from(root.querySelectorAll('button'))) {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    await flush()
    // Hiding is local state, so it is recorded even with no row to fold; showing needs the row.
    expect(calls).toEqual([
      ['hidden', {}],
      ['comment', {}],
    ])
  })

  it('marks a reviewed checkbox that stands outside a label, and ignores other controls', async () => {
    const { root, calls } = bare(
      '<section class="layer" id="layer-run-path"><input type="checkbox" id="a" data-reviewed checked><div class="layer-body"><input type="checkbox" id="c"><select id="b"></select></div></section>'
    )
    for (const el of Array.from(root.querySelectorAll('input, select'))) {
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
    await flush()
    expect(calls).toEqual([['reviewed', { marks: RUN_PATH_MARKS, reviewed: true }]])
  })

  it('ignores a click that lands on no command', () => {
    const { root } = bare('<p>text</p>')
    root.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const text = root.querySelector('p')
    text?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(root.querySelector('.toast')).toBeNull()
  })

  it('ignores a pointer press that is not on a line number', () => {
    const { root } = bare(
      '<table class="diff" data-key="src_app_ts"><tbody><tr><td class="code">x</td></tr></tbody></table>'
    )
    const cell = root.querySelector('td.code')
    cell?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    cell?.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    expect(root.querySelectorAll('tr.is-selected').length).toBe(0)
  })
})

describe('the AI Chat commands', () => {
  /** A stand-in for the pane: it records what the page asked it to do. */
  function fakeChat() {
    /** @type {Array<[string, unknown]>} */
    const calls = []
    return {
      calls,
      handle: {
        /** @param {unknown} context */
        ask: context => calls.push(['ask', context]),
        focusInput: () => calls.push(['focus', null]),
        refreshProposed: () => undefined,
      },
    }
  }

  it('the ask command on a file card sets the chat context to that file', () => {
    setChatEnabled(true)
    const chat = fakeChat()
    const { root } = setup({ chat: () => /** @type {never} */ (chat.handle) })
    const ask = root.querySelector('article.file [data-act="ask"]')
    if (!(ask instanceof HTMLElement)) {
      throw new Error('no ask command on the file card')
    }
    ask.click()
    expect(chat.calls).toEqual([['ask', { kind: 'file', path: 'src/app.ts' }]])
    setChatEnabled(false)
  })

  it('the ask command on a layer card names the layer', () => {
    setChatEnabled(true)
    const chat = fakeChat()
    const { root } = setup({ chat: () => /** @type {never} */ (chat.handle) })
    const ask = root.querySelector('.layer-ctl [data-act="ask"]')
    if (!(ask instanceof HTMLElement)) {
      throw new Error('no ask command on the layer card')
    }
    ask.click()
    expect(chat.calls).toEqual([['ask', { kind: 'layer', layerId: 'run-path' }]])
    setChatEnabled(false)
  })

  it('the a key asks about the selection, and / puts the cursor in the box', () => {
    setChatEnabled(true)
    const chat = fakeChat()
    const { root } = setup({ chat: () => /** @type {never} */ (chat.handle) })
    const cell = root.querySelector('#L-src_app_ts-new-2 td.ln:nth-child(2)')
    if (!(cell instanceof HTMLElement)) {
      throw new Error('no diff line')
    }
    cell.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(chat.calls[0]?.[0]).toBe('ask')
    expect(chat.calls[0]?.[1]).toMatchObject({ kind: 'lines', path: 'src/app.ts' })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }))
    expect(chat.calls[1]).toEqual(['focus', null])
    setChatEnabled(false)
  })

  it('the a key says the pane is off when there is no chat', () => {
    const { root } = setup()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(root.querySelector('.toast')?.textContent).toContain('the AI Chat pane is off')
  })

  it('the settings command opens the dialog through the page', () => {
    /** @type {string[]} */
    const opened = []
    const { root } = setup({ openSettings: el => opened.push(el.textContent ?? '') })
    const settings = root.querySelector('#settings')
    if (!(settings instanceof HTMLElement)) {
      throw new Error('no settings command')
    }
    settings.click()
    expect(opened).toEqual(['settings'])
  })

  /**
   * The page and the real AI Chat pane on one root, with an answer that proposes one comment.
   * @param {string} comment the JSON inside the answer's comment block
   */
  async function setupWithChat(comment) {
    setChatEnabled(true)
    /** @type {import('./interactions.js').ChatHandle | null} */
    let chat = null
    const page = setup({ chat: () => chat })
    page.root.querySelector('.layout')?.insertAdjacentHTML('beforeend', renderChatShell({ enabled: true }))
    chat = wireChat({
      root: page.root,
      prNumber: 42,
      session: page.session,
      storage: null,
      minimized: false,
      reducedMotion: true,
      api: {
        fetchThreads: async () => ({ threads: [], activeThread: null, agent: 'claude' }),
        fetchThreadHistory: async () => ({ name: 't', turns: [] }),
        cancelChat: async () => ({ cancelled: true }),
        streamChat: async (_pr, _input, opts) => {
          opts.onEvent({ event: 'chunk', data: { text: `\`\`\`comment\n${comment}\n\`\`\`\n` } })
        },
      },
      onProposed: (what, proposed, el) => page.wiring.onProposedComment(what, proposed, el),
    })
    const box = page.root.querySelector('#msg')
    if (!(box instanceof HTMLTextAreaElement)) {
      throw new Error('no chat box')
    }
    box.value = 'x'
    page.root
      .querySelector('#chat-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flush()
    const handle = chat
    wirings.push({ stop: () => handle?.stop() })
    return page
  }

  /** @param {ParentNode} root */
  const cardCommands = root =>
    Array.from(root.querySelectorAll('.proposed .tbtns > *')).map(el => el.textContent)

  it('draws a proposed card from the review: queued, then back when the draft is deleted', async () => {
    const { root, calls } = await setupWithChat(
      '{"path":"src/app.ts","line":3,"startLine":2,"body":"Rename."}'
    )
    expect(cardCommands(root)).toEqual(['add to review', 'post to github', 'edit', 'copy'])
    click(root, '[data-act="proposed-queue"]')
    await flush()
    expect(calls).toEqual([
      [
        'pending-add',
        {
          path: 'src/app.ts',
          line: 3,
          startLine: 2,
          side: 'new',
          body: 'Rename.',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
          proposalFingerprint: 'proposal:45747567ecdc439b',
        },
      ],
    ])
    expect(cardCommands(root)).toEqual(['in your review', 'edit', 'copy'])
    click(root, '[data-act="pending-delete"][data-pending-id="p1"]')
    await flush()
    expect(cardCommands(root)).toEqual(['add to review', 'post to github', 'edit', 'copy'])
    setChatEnabled(false)
  })

  it('draws a proposed card as posted once it goes out on its own', async () => {
    const { root, calls } = await setupWithChat('{"path":"src/app.ts","line":3,"body":"One line."}')
    click(root, '[data-act="proposed-post"]')
    await flush()
    expect(calls).toEqual([
      [
        'comment',
        {
          kind: 'inline',
          path: 'src/app.ts',
          line: 3,
          side: 'new',
          body: 'One line.',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
          proposalFingerprint: 'proposal:ef576f5b6d27a0fa',
        },
      ],
    ])
    expect(cardCommands(root)).toEqual(['view comment', 'edit', 'copy'])
    expect(root.querySelector('.proposed .tbtns a')?.getAttribute('href')).toBe(
      'https://github.com/acme/widgets/pull/42#discussion_r5001'
    )
    setChatEnabled(false)
  })

  it('opens the composer prefilled when the reader edits a proposed comment', () => {
    const { root, wiring } = setup()
    const button = document.createElement('button')
    root.appendChild(button)
    wiring.onProposedComment(
      'edit',
      {
        path: 'src/app.ts',
        line: 3,
        startLine: 2,
        side: 'new',
        body: 'Rename.',
        proposalFingerprint: 'turn:0',
      },
      button
    )
    const box = root.querySelector('.composer-box textarea')
    if (!(box instanceof HTMLTextAreaElement)) {
      throw new Error('no composer')
    }
    expect(box.value).toBe('Rename.')
    expect(root.querySelector('.composer-box')?.getAttribute('data-start-line')).toBe('2')
    expect(root.querySelector('.composer-box')?.getAttribute('data-proposal-fingerprint')).toBe('turn:0')
  })

  it('says why it cannot edit a comment whose file or line is not on screen', () => {
    const { root, wiring } = setup()
    const button = document.createElement('button')
    root.appendChild(button)
    wiring.onProposedComment('edit', { path: 'nope.ts', line: 3, side: 'new', body: 'x' }, button)
    expect(button.nextElementSibling?.textContent).toContain('not a file of this pull request')
    wiring.onProposedComment('edit', { path: 'src/app.ts', line: 900, side: 'new', body: 'x' }, button)
    expect(button.nextElementSibling?.textContent).toContain('not on screen')
  })
})

describe('askTargetFor', () => {
  it('prefers the selection, then the point, then the card, then the whole pull request', () => {
    setChatEnabled(true)
    const { root } = setup()
    const selection = /** @type {import('./selection.js').Selection} */ ({
      key: 'src_app_ts',
      path: 'src/app.ts',
      side: 'new',
      start: 2,
      end: 4,
      dragging: false,
    })
    const layer = root.querySelector('#layer-run-path')
    expect(askTargetFor(layer, selection)).toEqual({
      kind: 'lines',
      path: 'src/app.ts',
      side: 'new',
      start: 2,
      end: 4,
    })
    const point = artifact.points[0]
    if (point === undefined) {
      throw new Error('fixture changed')
    }
    expect(askTargetFor(root.querySelector(`[data-point="${point.id}"]`), null)).toEqual({
      kind: 'point',
      fingerprint: point.fingerprint,
    })
    expect(askTargetFor(layer, null)).toEqual({ kind: 'layer', layerId: 'run-path' })
    // A line a link landed on asks about its file.
    const row = root.querySelector('#L-src_app_ts-new-4')
    expect(row).not.toBeNull()
    expect(askTargetFor(row, null)).toEqual(askTargetFor(root.querySelector('#file-src_app_ts'), null))
    expect(askTargetFor(row, null)).not.toEqual({ kind: 'pr' })
    expect(askTargetFor(null, null)).toEqual({ kind: 'pr' })
    expect(askTargetFor(root.querySelector('#overview'), null)).toEqual({ kind: 'pr' })
    setChatEnabled(false)
  })
})

describe('moved code', () => {
  // One block of three lines deleted near the top and added again further down.
  const MOVE_PATCH = [
    '@@ -1,4 +1,1 @@',
    '-one()',
    '-two()',
    '-three()',
    ' keep',
    '@@ -20,1 +17,4 @@',
    ' keep2',
    '+one()',
    '+two()',
    '+three()',
  ].join('\n')

  /** Puts a rendered move diff on a wired review screen. */
  function setupMove() {
    const { root } = setup()
    const host = document.createElement('div')
    host.innerHTML = renderDiff({ key: 'moved_ts', path: 'moved.ts' }, MOVE_PATCH)
    root.appendChild(host)
    // What hydrateFileCard does for a real card: a fold opens when an anchor lands inside it.
    wireFoldReveal(host)
    return root
  }

  it('starts both ends folded and opens one when its summary is clicked', () => {
    const root = setupMove()
    const rows = root.querySelectorAll('tr.move-from, tr.move-to')
    expect(rows.length).toBe(6)
    expect([...rows].every(r => !r.classList.contains('shown'))).toBe(true)

    const summary = root.querySelector('tr.more.fold.move')
    const toggle = summary?.querySelector('button[data-act="show-fold"]')
    if (!(toggle instanceof HTMLElement)) {
      throw new Error('no fold toggle')
    }
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect([...root.querySelectorAll('tr.move-from')].every(r => r.classList.contains('shown'))).toBe(true)
    expect(toggle.textContent).toBe('hide')
    // The other end keeps its own fold.
    expect([...root.querySelectorAll('tr.move-to')].every(r => r.classList.contains('shown'))).toBe(false)

    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect([...root.querySelectorAll('tr.move-from')].some(r => r.classList.contains('shown'))).toBe(false)
  })

  it('jumps to the other end of a move and opens the fold it landed in', () => {
    const root = setupMove()
    click(root, 'tr.more.fold.move button[data-act="jump-line"]')

    const landed = root.querySelector('#L-moved_ts-new-18')
    expect(landed?.classList.contains('is-target')).toBe(true)
    // The keys carry on from the line, not from the file they were on before.
    expect(document.activeElement).toBe(landed)
    expect([...root.querySelectorAll('tr.move-to')].every(r => r.classList.contains('shown'))).toBe(true)
  })
})

describe('the pending review', () => {
  /**
   * Opens the composer on `src/app.ts:4` and writes `body` in it.
   * @param {HTMLElement} root
   * @param {string} body
   */
  function write(root, body) {
    click(root, '#L-src_app_ts-new-4 .plus')
    const area = root.querySelector('tr.composer textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = body
    return area
  }

  it('keeps a new composer and existing threads when an earlier add finishes', async () => {
    const release = Promise.withResolvers()
    const { root, session } = setup({
      api: {
        addPending: async (_pr, input) => {
          await release.promise
          if ('inReplyTo' in input) throw new Error('the local app keeps no reply drafts')
          return {
            prNumber: 42,
            state: {
              ...BASE,
              pending: [
                {
                  ...input,
                  headSha: HEAD,
                  id: 'held',
                  createdAt: NOW.toISOString(),
                  updatedAt: NOW.toISOString(),
                },
              ],
            },
          }
        },
      },
    })
    const thread = root.querySelector('tr.thread')
    const point = root.querySelector('tr.ifind')
    write(root, 'first comment')
    click(root, 'tr.composer [data-act="composer-queue"]')
    const next = write(root, 'unsaved second comment')
    release.resolve(undefined)
    await flush()
    expect(session.pending).toHaveLength(1)
    expect(next.isConnected).toBe(true)
    expect(next.value).toBe('unsaved second comment')
    expect(root.querySelector('tr.composer [data-act="composer-post"]')).toBeNull()
    expect(root.querySelector('tr.composer [data-act="composer-queue"]')?.textContent).toBe(
      'add review comment'
    )
    expect(root.querySelector('tr.thread')).toBe(thread)
    expect(root.querySelector('tr.ifind')).toBe(point)
    expect(root.querySelectorAll('tr.pending-row')).toHaveLength(1)
    expect(root.querySelector('tr.pending-row')?.closest('article')?.getAttribute('data-layer')).toBe(
      'run-path'
    )
  })

  it('draws a queued comment when the last concurrent state operation settles', async () => {
    const release = Promise.withResolvers()
    const { root, session } = setup({
      api: {
        putDismissed: async () => {
          await release.promise
          throw new Error('dismiss refused')
        },
      },
    })
    const dismissal = session.setDismissed('fp-1', true).catch(() => undefined)
    write(root, 'queued while dismissing')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    expect(root.querySelector('tr.pending-row')).toBeNull()
    release.resolve(undefined)
    await dismissal
    expect(root.querySelector('tr.pending-row .prose')?.textContent).toContain('queued while dismissing')
  })

  it('keeps an AI-edited inline comment inside the open review', async () => {
    const { root, wiring } = setup()
    write(root, 'first comment')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    const button = document.createElement('button')
    root.append(button)
    wiring.onProposedComment(
      'edit',
      { path: 'src/app.ts', line: 3, side: 'new', body: 'AI suggestion' },
      button
    )
    expect(root.querySelector('.composer-box')?.querySelector('textarea')?.value).toBe('AI suggestion')
    expect(root.querySelector('.composer-box [data-act="composer-post"]')).toBeNull()
    expect(root.querySelector('.composer-box [data-act="composer-queue"]')?.textContent).toBe(
      'add review comment'
    )
  })

  it('offers only the review while GitHub holds one, and single comments again once it is out', async () => {
    setPendingOnHost(true)
    const { root, session } = setup()
    const point = () => root.querySelector('li[data-point="p-1"]')
    expect(point()?.querySelector('[data-act="point-queue"]')).not.toBeNull()
    expect(point()?.querySelector('[data-act="point-post"]')).toBeNull()
    write(root, 'a comment')
    expect(root.querySelector('tr.composer [data-act="composer-post"]')).toBeNull()
    expect(root.querySelector('tr.composer [data-act="composer-queue"]')?.textContent).toBe(
      'add review comment'
    )
    await session.postReview('COMMENT', 'a look')
    expect(point()?.querySelector('[data-act="point-post"]')).not.toBeNull()
    expect(root.querySelector('tr.composer [data-act="composer-post"]')).not.toBeNull()
  })

  it("follows the viewer's drafts, which are the review GitHub holds", async () => {
    setViewer(true)
    try {
      const { root, session } = setup()
      const posts = () => root.querySelectorAll('[data-act="point-post"]').length
      const before = posts()
      expect(before).toBeGreaterThan(0)
      write(root, 'a comment')
      click(root, 'tr.composer [data-act="composer-queue"]')
      await flush()
      expect(posts()).toBe(0)
      click(root, '[data-act="pending-delete"]')
      await flush()
      expect(posts()).toBe(before)
      // A review of comments the page does not draw: a mark leaves it as it is.
      setPendingOnHost(true)
      await session.setDismissed('fp-2', true)
      expect(posts()).toBe(0)
    } finally {
      setViewer(false)
    }
  })

  it('shows the submitted point as a posted thread and link without reloading', async () => {
    const { root, session } = setup()
    click(root, '[data-point="p-1"] [data-act="point-queue"]')
    await flush()
    const body = session.pending[0]?.body
    const answer = await session.postReview('COMMENT', 'a look')
    const posted = answer.comments[0]
    expect(posted?.body).toBe(body)
    expect(root.querySelector(`tr.thread[data-thread="${posted?.id}"] .prose`)?.textContent).toContain(
      'Sum instead of product'
    )
    const point = root.querySelector('li[data-point="p-1"]')
    expect(point?.querySelector('[data-act="point-queue"]')).toBeNull()
    expect(point?.querySelector('.tbtns a')?.getAttribute('href')).toBe(posted?.url)
  })

  it('starts a review instead of posting, and says so on the page', async () => {
    const { root, calls, session } = setup()
    write(root, 'needs a guard')
    // Nothing is open yet, so the first command offers to start one.
    expect(root.querySelector('tr.composer [data-act="composer-queue"]')?.textContent).toBe('start a review')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()

    expect(calls).toEqual([
      [
        'pending-add',
        {
          path: 'src/app.ts',
          line: 4,
          side: 'new',
          body: 'needs a guard',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
        },
      ],
    ])
    expect(session.pending).toHaveLength(1)
    // The draft is on the diff, marked as not posted.
    const draft = root.querySelector('tr.pending-row .pending-cmt')
    expect(draft?.querySelector('.prose')?.textContent).toContain('needs a guard')
    expect(draft?.querySelector('.pill.pending')?.textContent).toBe('pending')
    // And the bar says a review is open, which is what a reader far down the page sees.
    expect(root.querySelector('.pending-bar')?.textContent).toContain('1 pending comment')
    expect(root.querySelector('tr.composer')).toBeNull()
    expect(root.querySelector('.toast')?.textContent).toBe('comment added to your review')
  })

  it('offers only the review once one is open', async () => {
    const { root } = setup()
    write(root, 'one')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    click(root, '#L-src_app_ts-new-5 .plus')
    expect(root.querySelector('tr.composer [data-act="composer-queue"]')?.textContent).toBe(
      'add review comment'
    )
    // Posting one comment on its own is not offered while a review is waiting, so a comment
    // cannot jump the queue and publish ahead of the rest.
    expect(root.querySelector('tr.composer [data-act="composer-post"]')).toBeNull()
  })

  it('keeps the whole range of a comment on several lines', async () => {
    const { root, calls } = setup()
    root
      .querySelector('#L-src_app_ts-new-2 td.ln:nth-child(2)')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    root
      .querySelector('#L-src_app_ts-new-4 td.ln:nth-child(2)')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, shiftKey: true }))
    expect(root.querySelectorAll('tr.is-selected').length).toBe(3)
    click(root, 'tr.sel-bar [data-act="comment-selection"]')
    const area = root.querySelector('tr.composer textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    area.value = 'this whole block'
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    // The draft keeps both ends of the selection, which is what makes it a multi-line comment.
    expect(calls).toEqual([
      [
        'pending-add',
        {
          path: 'src/app.ts',
          line: 4,
          side: 'new',
          startLine: 2,
          body: 'this whole block',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
        },
      ],
    ])
  })

  it('edits a draft in place', async () => {
    const { root, calls, session } = setup()
    write(root, 'one')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    calls.length = 0

    click(root, '[data-act="pending-edit"]')
    const area = root.querySelector('.pending-cmt textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    expect(area.value).toBe('one')
    // A draft is already in the review, so saving is the only command it needs.
    expect(
      [...root.querySelectorAll('.pending-cmt .composer-actions button')].map(b => b.getAttribute('data-act'))
    ).toEqual(['pending-save', 'composer-cancel'])
    area.value = 'one, revised'
    click(root, '[data-act="pending-save"]')
    await flush()
    expect(calls).toEqual([['pending-edit', { id: 'p1', body: 'one, revised' }]])
    expect(session.pending[0]?.body).toBe('one, revised')
    expect(root.querySelector('.pending-cmt .prose')?.textContent).toContain('one, revised')
  })

  /**
   * The draft in the layer, which is the copy the tests below edit. The same file is drawn again
   * under Other changes, so a draft has more than one row on the page.
   * @param {HTMLElement} root
   */
  function draftHost(root) {
    const host = root.querySelector('tr.pending-row:not(.is-approx) .pending-cmt')
    if (!(host instanceof HTMLElement)) {
      throw new Error('no draft')
    }
    return host
  }

  /**
   * The commands on that draft, as the reader sees them: hidden ones do not count.
   * @param {HTMLElement} root
   */
  function draftCommands(root) {
    const btns = draftHost(root).querySelectorAll(':scope > .tbtns:not([hidden]) button')
    return [...btns].map(b => b.getAttribute('data-act'))
  }

  /**
   * Queues one draft and opens the editor on it.
   * @param {HTMLElement} root
   */
  async function editDraft(root) {
    write(root, 'one')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    const host = draftHost(root)
    const edit = host.querySelector('[data-act="pending-edit"]')
    if (!(edit instanceof HTMLElement)) {
      throw new Error('no edit command')
    }
    edit.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    // While the box is open the draft itself is out of the way, so only one of the two shows.
    expect(host.querySelector('.composer-box')).not.toBeNull()
    expect(draftCommands(root)).toEqual([])
    expect(host.querySelector(':scope > .prose')?.hasAttribute('hidden')).toBe(true)
    return host
  }

  it('brings a draft back when its edit is cancelled', async () => {
    const { root, session } = setup()
    const host = await editDraft(root)

    click(root, '.pending-cmt [data-act="composer-cancel"]')

    // Cancelling leaves the draft exactly as it was, commands and all. Before, the box was taken
    // away without putting back what it stood in front of, so edit and delete stayed hidden until
    // something else redrew the row.
    expect(host.querySelector('.composer-box')).toBeNull()
    expect(host.querySelector(':scope > .prose')?.hasAttribute('hidden')).toBe(false)
    expect(host.querySelector(':scope > .prose')?.textContent).toContain('one')
    expect(draftCommands(root)).toEqual(['pending-edit', 'pending-delete'])
    expect(session.pending[0]?.body).toBe('one')
  })

  it('brings a draft back when Escape closes its edit', async () => {
    const { root } = setup()
    const host = await editDraft(root)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(host.querySelector('.composer-box')).toBeNull()
    expect(draftCommands(root)).toEqual(['pending-edit', 'pending-delete'])
  })

  it('brings a draft back when another composer takes the open box', async () => {
    const { root } = setup()
    const host = await editDraft(root)

    // Opening a box elsewhere closes the edit, which must leave the draft readable too.
    click(root, '#L-src_app_ts-new-5 .plus')

    expect(host.querySelector('.composer-box')).toBeNull()
    expect(root.querySelector('tr.composer')).not.toBeNull()
    expect(draftCommands(root)).toEqual(['pending-edit', 'pending-delete'])
  })

  it('can be edited again straight after a cancelled edit', async () => {
    const { root, calls, session } = setup()
    const host = await editDraft(root)
    click(root, '.pending-cmt [data-act="composer-cancel"]')
    calls.length = 0

    // The whole point of the commands coming back: the second edit is reachable, and works like
    // the first.
    expect(draftCommands(root)).toEqual(['pending-edit', 'pending-delete'])
    const edit = host.querySelector('[data-act="pending-edit"]')
    if (!(edit instanceof HTMLElement)) {
      throw new Error('no edit command')
    }
    edit.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const area = host.querySelector('textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    expect(area.value).toBe('one')
    area.value = 'one, revised'
    click(root, '[data-act="pending-save"]')
    await flush()

    expect(calls).toEqual([['pending-edit', { id: 'p1', body: 'one, revised' }]])
    expect(session.pending[0]?.body).toBe('one, revised')
    expect(draftCommands(root)).toEqual(['pending-edit', 'pending-delete'])
  })

  it('deletes one draft and takes the bar away with the last of them', async () => {
    const { root, calls, session } = setup()
    write(root, 'one')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    click(root, '[data-act="pending-delete"]')
    await flush()
    expect(calls.at(-1)).toEqual(['pending-delete', { id: 'p1' }])
    expect(session.pending).toEqual([])
    expect(root.querySelector('tr.pending-row')).toBeNull()
    expect(root.querySelector('.pending-bar')).toBeNull()
    expect(root.querySelector('.toast')?.textContent).toBe('draft deleted')
  })

  it('moves a draft of an earlier diff to its point, or into the review summary', async () => {
    const at = NOW.toISOString()
    const earlier = {
      path: 'src/new.ts',
      line: 1,
      side: /** @type {const} */ ('new'),
      headSha: 'f'.repeat(40),
      createdAt: at,
      updatedAt: at,
    }
    const { root, calls, session } = setup({
      state: {
        ...BASE,
        pending: [
          {
            ...earlier,
            id: 'old',
            body: 'About the sum.',
            pointFingerprint: 'fp-1',
            proposalFingerprint: 'turn:0',
          },
          { ...earlier, id: 'own', body: 'My own words.' },
        ],
      },
    })
    // The review tab draws these commands; the clicks reach the page's one handler all the same.
    root.insertAdjacentHTML(
      'beforeend',
      '<button data-act="pending-to-point" data-pending-id="old"></button>' +
        '<button data-act="pending-to-summary" data-pending-id="own"></button>'
    )
    click(root, '[data-act="pending-to-point"]')
    await flush()
    expect(calls).toEqual([
      [
        'pending-add',
        {
          path: 'src/app.ts',
          line: 4,
          side: 'new',
          body: 'About the sum.',
          pointFingerprint: 'fp-1',
          proposalFingerprint: 'turn:0',
          headSha: HEAD,
          mergeBaseSha: MERGE_BASE,
        },
      ],
      ['pending-delete', { id: 'old' }],
    ])
    expect(root.querySelector('.toast')?.textContent).toBe('draft moved to the point')
    click(root, '[data-act="pending-to-summary"]')
    await flush()
    expect(calls.at(-1)).toEqual(['pending-edit', { id: 'own', body: 'My own words.', inSummary: true }])
    expect(session.pending.find(p => p.id === 'own')?.inSummary).toBe(true)
    expect(root.querySelector('.toast')?.textContent).toBe('draft moved to the review summary')
  })

  it('discards the whole review from the bar', async () => {
    const { root, session } = setup()
    write(root, 'one')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    click(root, '.pending-bar [data-act="pending-discard"]')
    await flush()
    expect(session.pending).toEqual([])
    expect(root.querySelector('.pending-bar')).toBeNull()
    expect(root.querySelector('.toast')?.textContent).toBe('1 pending comment discarded')
  })

  it('submits the drafts with the review and clears them from the page', async () => {
    const { root, calls, session } = setup({
      fetchReviewBody: async () => ({
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
        body: 'a look',
        unreviewed: [],
        pending: 1,
      }),
    })
    write(root, 'needs a guard')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()

    click(root, '.pending-bar [data-act="pending-finish"]')
    await flush()
    const dialog = root.querySelector('#signoff-dialog')
    // Finishing a review opens on the verdict that claims nothing, the way a thread-level
    // review does, and says what will go out with it.
    expect(dialog?.getAttribute('data-event')).toBe('COMMENT')
    expect(dialog?.querySelector('.signoff-pending')?.textContent).toContain(
      '1 pending comment will be posted'
    )
    expect(dialog?.querySelector('[data-act="signoff-post"]')?.textContent).toBe(
      'post review · 1 pending comment'
    )

    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(calls.at(-1)).toEqual([
      'review',
      { event: 'COMMENT', body: 'a look', headSha: HEAD, mergeBaseSha: MERGE_BASE },
    ])
    expect(session.pending).toEqual([])
    expect(root.querySelector('tr.pending-row')).toBeNull()
    expect(root.querySelector('.pending-bar')).toBeNull()
    expect(root.querySelector('.toast')?.textContent).toBe('review posted with 1 comment · see it on GitHub')
  })

  it('holds the review until a draft edit on screen is saved, and steps a floating pane aside after', async () => {
    const uncover = vi.fn()
    const { root, calls } = setup({
      uncover,
      fetchReviewBody: async () => ({ headSha: HEAD, body: '', unreviewed: [], pending: 1 }),
    })
    write(root, 'one')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    click(root, '[data-act="pending-edit"]')
    const area = root.querySelector('.pending-cmt textarea')
    if (!(area instanceof HTMLTextAreaElement)) {
      throw new Error('no textarea')
    }
    const dialog = () => root.querySelector('#signoff-dialog[open]')
    // An edit that changes nothing loses nothing.
    click(root, '.pending-bar [data-act="pending-finish"]')
    await flush()
    expect(dialog()).not.toBeNull()
    click(root, '[data-act="signoff-close"]')

    area.value = 'one, revised'
    click(root, '.pending-bar [data-act="pending-finish"]')
    await flush()
    expect(dialog()).toBeNull()
    expect(root.querySelector('.pending-bar .cmd-err')?.textContent).toBe(
      'save or cancel the draft you are editing first'
    )
    expect(document.activeElement).toBe(area)

    click(root, '[data-act="pending-save"]')
    await flush()
    click(root, '.pending-bar [data-act="pending-finish"]')
    await flush()
    click(root, '[data-act="signoff-post"]')
    await flush()
    expect(calls.at(-1)?.[0]).toBe('review')
    expect(uncover).toHaveBeenCalledOnce()
  })

  it('keeps the draft on the page when the server refuses to take it', async () => {
    const { root, session } = setup({
      api: { addPending: () => Promise.reject(new Error('422 line not in diff')) },
    })
    write(root, 'needs a guard')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    expect(session.pending).toEqual([])
    // The box stays with what was typed in it, so nothing the reviewer wrote is lost.
    const kept = root.querySelector('tr.composer textarea')
    expect(kept instanceof HTMLTextAreaElement && kept.value).toBe('needs a guard')
    expect(root.querySelector('.cmd-err')?.textContent).toBe('422 line not in diff')
  })

  it('refuses to add an empty draft', async () => {
    const { root, calls } = setup()
    click(root, '#L-src_app_ts-new-4 .plus')
    click(root, 'tr.composer [data-act="composer-queue"]')
    await flush()
    expect(calls).toEqual([])
    expect(root.querySelector('.cmd-err')?.textContent).toBe('write something first')
  })

  it('adds an attention point to the review instead of posting it', async () => {
    const { root, calls, session } = setup()
    const card = root.querySelector('.findings li.finding[data-fingerprint="fp-1"]')
    click(root, '.findings li.finding[data-fingerprint="fp-1"] [data-act="point-queue"]')
    await flush()

    expect(calls).toHaveLength(1)
    const [name, input] = calls[0] ?? []
    expect(name).toBe('pending-add')
    expect(input).toMatchObject({ path: 'src/app.ts', line: 4, side: 'new', pointFingerprint: 'fp-1' })
    // The point's own text is what waits, so the review reads the same as posting it would.
    expect(String(/** @type {{ body: string }} */ (input).body)).toContain('Sum instead of product')
    expect(session.pending).toHaveLength(1)
    expect(root.querySelector('.toast')?.textContent).toBe('attention point added to your review')

    // The point says it is waiting, everywhere it is drawn, and offers neither way out again.
    expect(card?.querySelector('.pill.pending')?.textContent).toBe('in your review')
    expect(root.querySelectorAll('[data-fingerprint="fp-1"] .pill.pending.queued').length).toBe(2)
    expect(root.querySelector('[data-act="point-queue"][data-point="p-1"]')).toBeNull()
    expect(root.querySelector('[data-act="point-post"][data-point="p-1"]')).toBeNull()
  })

  it('gives a point its commands back when its draft is deleted', async () => {
    const { root } = setup()
    click(root, '.findings li.finding[data-fingerprint="fp-1"] [data-act="point-queue"]')
    await flush()
    click(root, 'tr.pending-row [data-act="pending-delete"]')
    await flush()
    const card = root.querySelector('.findings li.finding[data-fingerprint="fp-1"]')
    expect(card?.querySelector('.pill.pending')).toBeNull()
    expect(card?.querySelector('[data-act="point-post"]')).not.toBeNull()
    expect(card?.querySelector('[data-act="point-queue"]')).not.toBeNull()
  })

  it('still posts a point on its own while a review is open', async () => {
    const { root, calls } = setup()
    click(root, '.findings li.finding[data-fingerprint="fp-1"] [data-act="point-queue"]')
    await flush()
    // A point's text is written in advance, so posting one is its own use, not a queue jump.
    click(root, 'tr.ifind[data-fingerprint="fp-3"] [data-act="point-post"]')
    await flush()
    expect(calls.map(c => c[0])).toEqual(['pending-add', 'comment'])
  })

  it('draws the drafts of a state the page opened with', () => {
    const { root } = setup({
      state: {
        ...BASE,
        pending: [
          {
            id: 'p9',
            path: 'src/app.ts',
            line: 4,
            side: 'new',
            body: 'written before the reload',
            headSha: HEAD,
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
          },
        ],
      },
    })
    expect(root.querySelector('tr.pending-row .prose')?.textContent).toContain('written before the reload')
    expect(root.querySelector('.pending-bar')?.textContent).toContain('1 pending comment')
  })
})

it('updates the existing Conversation card from a resolution without reloading the canvas', async () => {
  const updated = [
    {
      ...issueComments[0],
      id: 9999,
      author: 'octocat',
      body: 'Not yet resolved by the author: 2',
      url: 'https://github.com/acme/widgets/pull/42#issuecomment-9999',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    },
  ]
  const { root, session } = setup({
    selfReview: true,
    api: {
      putSettled: async () => ({
        state: BASE,
        settled: {},
        sharing: { status: 'off' },
        issueComments: updated,
      }),
    },
  })
  const conversation = /** @type {HTMLDetailsElement} */ (root.querySelector('.pr-conversation'))
  conversation.open = true
  click(root, '[data-act="pr-comment"]')
  const draft = /** @type {HTMLTextAreaElement} */ (root.querySelector('.pr-composer-host textarea'))
  draft.value = 'Keep this unfinished comment'
  draft.focus()
  await session.settle('fp-1', { settled: true, reason: 'verified' })
  expect(root.querySelector('.pr-conversation')).not.toBe(conversation)
  expect(/** @type {HTMLDetailsElement} */ (root.querySelector('.pr-conversation')).open).toBe(true)
  expect(root.querySelector('.pr-composer-host textarea')).toBe(draft)
  expect(draft.value).toBe('Keep this unfinished comment')
  expect(document.activeElement).toBe(draft)
  expect(root.querySelector('.conversation')?.textContent).toContain('Not yet resolved by the author: 2')
  expect(root.querySelectorAll('.conversation')).toHaveLength(1)
  expect(root.querySelector('.pr-conversation > summary')?.textContent).toBe('Conversation · 1')
  root.querySelector('.pr-composer-host')?.remove()
  await session.settle('fp-1', { settled: false })
  expect(root.querySelector('.conversation')?.textContent).toContain('Not yet resolved by the author: 2')
  root.querySelector('.pr-conversation')?.remove()
  await session.settle('fp-1', { settled: false })
  expect(root.querySelector('.conversation')).toBeNull()
})
