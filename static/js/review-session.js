// @ts-check
// What the page knows about one PR while it is open: the canvas, the local review state, and
// what this GitHub login may post. Every change is applied at once and taken back when the
// server refuses it, so a click is never silently lost.
/** @typedef {import('./contract-types.js').Capabilities} Capabilities */
/** @typedef {import('./contract-types.js').FileEntry} FileEntry */
/** @typedef {import('./contract-types.js').PostCommentInput} PostCommentInput */
/** @typedef {import('./contract-types.js').PostCommentResponse} PostCommentResponse */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
/** @typedef {import('./contract-types.js').ReviewSummary} ReviewSummary */
/** @typedef {import('./contract-types.js').ReviewComment} ReviewComment */
import { marksOn } from './diff-identity.js'
import { setPendingOnHost } from './host.js'
import { withMarks } from './progress.js'
import {
  addPending,
  deletePending,
  discardPending,
  editPending,
  postComment,
  postReview,
  putDismissed,
  putReviewed,
  putSettled,
  putThreadHidden,
} from './api.js'

/**
 * @typedef {{
 *   putReviewed: typeof putReviewed,
 *   putDismissed: typeof putDismissed,
 *   putSettled: typeof putSettled,
 *   putThreadHidden: typeof putThreadHidden,
 *   postComment: typeof postComment,
 *   postReview: typeof postReview,
 *   addPending: typeof addPending,
 *   editPending: typeof editPending,
 *   deletePending: typeof deletePending,
 *   discardPending: typeof discardPending,
 * }} SessionApi
 */

/**
 * @typedef {{
 *   prNumber: import('./contract-types.js').ReviewKey,
 *   artifact: ReviewArtifact,
 *   files: ReadonlyArray<FileEntry>,
 *   state: PrState,
 *   capabilities: Capabilities,
 *   headSha: string,
 *   mergeBaseSha: string,
 *   canvasSha?: string,
 *   canvasMergeBaseSha?: string,
 *   api?: Partial<SessionApi>,
 *   onState?: (state: PrState) => void,
 * }} SessionOptions
 */

/** @param {Partial<SessionApi> | undefined} overrides */
function withDefaults(overrides) {
  return {
    putReviewed,
    putDismissed,
    putSettled,
    putThreadHidden,
    postComment,
    postReview,
    addPending,
    editPending,
    deletePending,
    discardPending,
    ...overrides,
  }
}

/** @param {SessionOptions} options */
export function createReviewSession(options) {
  const api = withDefaults(options.api)
  /** @type {PrState} */
  let state = options.state
  /** @type {ReviewComment[]} */
  let submittedComments = []
  /** @type {import('./contract-types.js').IssueComment[] | null} */
  let issueComments = null
  /** @type {Capabilities} */
  let capabilities = options.capabilities
  /** The canvas's settled points, as the server last answered them. */
  let settled = options.artifact.settled ?? {}
  const keyToPath = new Map(options.files.map(f => [f.key, f.path]))

  /** @type {Array<(state: PrState) => void>} */
  const listeners = options.onState === undefined ? [] : [options.onState]

  /** @param {PrState} next */
  const publish = next => {
    state = next
    for (const fn of listeners) {
      fn(state)
    }
  }

  /** How many changes are waiting for an answer. */
  let inFlight = 0
  /** The newest answer that came back while others were still in flight, and its write count. */
  /** @type {PrState | null} */
  let newestState = null
  let newestRev = 0
  /**
   * The canvas diff the marks on this page are keyed to, which the server keys every mark write to:
   * its commit, and the merge base it runs from.
   */
  const marksCanvas = {
    headSha: options.canvasSha ?? options.headSha,
    mergeBaseSha: options.canvasMergeBaseSha ?? options.mergeBaseSha,
  }
  /** The write count of the last answer this page took. */
  let takenRev = 0

  /**
   * Shows the change at once, then reconciles with the server.
   *
   * `apply` and `undo` work on whatever the state is when they run, so a change that fails
   * takes back only itself and leaves a change that landed meanwhile alone. Answers carry the
   * write they came from (`rev`), so the newest one wins however the answers arrive, and it is
   * taken once nothing is in flight.
   * @param {(state: PrState) => PrState} apply
   * @param {(state: PrState) => PrState} undo
   * @param {() => Promise<{ state: PrState }>} request
   */
  const change = async (apply, undo, request) => {
    inFlight += 1
    publish(apply(state))
    try {
      const answer = await request()
      inFlight -= 1
      takeAnswer(answer.state)
      settle()
      return state
    } catch (err) {
      inFlight -= 1
      // A change that failed was never written, so an answer that is waiting already describes
      // the state without it; only what this page showed has to be taken back.
      publish(undo(state))
      settle()
      throw err
    }
  }

  /** @param {PrState} answered */
  const takeAnswer = answered => {
    const rev = answered.rev ?? 0
    if (rev >= newestRev) {
      newestRev = rev
      newestState = answered
    }
  }

  /**
   * Takes the newest answer once every change has come back, unless an older one arrived.
   *
   * Every write answers with the marks as stored. Stored marks keyed to another commit describe
   * an earlier canvas: the page was drawn with the marks fitted to its own (`stateForCanvas` and
   * `marksForCanvas` on the server), so it keeps those until a mark write keys the stored ones to
   * its canvas. Taking them would mark, and collapse, a layer the page shows as unread.
   */
  const settle = () => {
    if (inFlight > 0 || newestState === null) {
      return
    }
    const next = marksOn(newestState, marksCanvas)
      ? newestState
      : {
          ...newestState,
          reviewed: state.reviewed,
          reviewedCanvasSha: state.reviewedCanvasSha,
          reviewedMergeBaseSha: state.reviewedMergeBaseSha,
        }
    newestState = null
    newestRev = 0
    if ((next.rev ?? 0) >= takenRev) {
      takenRev = next.rev ?? 0
      publish(next)
    }
  }

  /**
   * A change the server owns outright: the answer it sends is the new state. Unlike `change`
   * there is nothing to show first and nothing to take back, because the page never guessed.
   * @template {{ state: PrState }} T
   * @param {() => Promise<T>} request
   * @returns {Promise<T>}
   */
  const run = async request => {
    inFlight += 1
    try {
      const answer = await request()
      inFlight -= 1
      takeAnswer(answer.state)
      settle()
      return answer
    } catch (err) {
      inFlight -= 1
      settle()
      throw err
    }
  }

  /**
   * @param {PrState} current
   * @param {'dismissed' | 'hiddenThreads'} field
   * @param {string} key
   * @param {{ at: string, reason?: string | undefined } | undefined} value undefined removes the key
   */
  const withEntry = (current, field, key, value) => {
    const next = { ...current[field] }
    if (value === undefined) {
      delete next[key]
    } else {
      Object.assign(next, { [key]: value })
    }
    return { ...current, [field]: next }
  }

  return {
    get state() {
      return state
    },
    get capabilities() {
      return capabilities
    },
    get artifact() {
      return options.artifact
    },
    get settled() {
      return settled
    },
    prNumber: options.prNumber,
    /**
     * Runs `fn` after every change of the local state, the optimistic one included.
     * @param {(state: PrState) => void} fn
     */
    subscribe(fn) {
      listeners.push(fn)
      return () => {
        const at = listeners.indexOf(fn)
        if (at >= 0) {
          listeners.splice(at, 1)
        }
      }
    },
    /** @param {Capabilities} next */
    setCapabilities(next) {
      capabilities = next
    },
    /** The diff this page was drawn for, its commit and merge base; every post names it. */
    headSha: options.headSha,
    mergeBaseSha: options.mergeBaseSha,
    /** @param {string} key */
    pathForKey(key) {
      return keyToPath.get(key)
    },
    /**
     * Makes or takes back the marks of one card, in one request.
     * @param {string[]} marks
     * @param {boolean} reviewed
     */
    setReviewed(marks, reviewed) {
      const changed = marks.filter(mark => (state.reviewed[mark] === true) !== reviewed)
      return change(
        current => ({ ...current, reviewed: withMarks(current.reviewed, changed, reviewed) }),
        current => ({ ...current, reviewed: withMarks(current.reviewed, changed, !reviewed) }),
        () =>
          api.putReviewed(options.prNumber, marks, reviewed, {
            headSha: options.headSha,
            mergeBaseSha: options.mergeBaseSha,
            ...(options.canvasSha === undefined ? {} : { canvasSha: options.canvasSha }),
            ...(options.canvasMergeBaseSha === undefined
              ? {}
              : { canvasMergeBaseSha: options.canvasMergeBaseSha }),
          })
      )
    },
    /**
     * @param {string} fingerprint
     * @param {boolean} dismissed
     */
    setDismissed(fingerprint, dismissed) {
      const before = state.dismissed[fingerprint]
      const at = new Date().toISOString()
      return change(
        current => withEntry(current, 'dismissed', fingerprint, dismissed ? { at } : undefined),
        current => withEntry(current, 'dismissed', fingerprint, before),
        () => api.putDismissed(options.prNumber, fingerprint, dismissed)
      )
    },
    /**
     * Settles a point for every reviewer, or reopens it. The server writes the canvas and shares it
     * again; the settled points it answers with are taken before the state, so the page that
     * redraws on the new state already hides the point.
     * @param {string} fingerprint
     * @param {import('./contract-types.js').SettleInput} input the page's commit is added here
     * @returns {Promise<import('./contract-types.js').SettleResponse>}
     */
    settle(fingerprint, input) {
      return run(async () => {
        const answer = await api.putSettled(options.prNumber, fingerprint, {
          ...input,
          headSha: options.headSha,
          mergeBaseSha: options.mergeBaseSha,
        })
        settled = answer.settled
        issueComments = answer.issueComments ?? null
        return answer
      })
    },
    /**
     * Takes the settled points the author wrote since the page was drawn, read back from the shared
     * canvas, with the comments whose canvas comment counts them, and redraws what they change. The
     * same set again changes nothing.
     * @param {import('./contract-types.js').SettledResponse} answer
     * @returns {string[]} the fingerprints resolved since the last set
     */
    takeSettled(answer) {
      if (JSON.stringify(answer.settled) === JSON.stringify(settled)) {
        return []
      }
      const added = Object.keys(answer.settled).filter(fp => settled[fp] === undefined)
      settled = answer.settled
      issueComments = answer.issueComments
      publish(state)
      return added
    },
    /**
     * @param {number} rootCommentId
     * @param {boolean} hidden
     */
    setThreadHidden(rootCommentId, hidden) {
      const key = String(rootCommentId)
      const before = state.hiddenThreads[key]
      const at = new Date().toISOString()
      return change(
        current => withEntry(current, 'hiddenThreads', key, hidden ? { at } : undefined),
        current => withEntry(current, 'hiddenThreads', key, before),
        () => api.putThreadHidden(options.prNumber, rootCommentId, hidden)
      )
    },
    /**
     * Posts one comment. The pending item is the caller's; here only the answer is kept.
     * @param {PostCommentInput} input
     * @returns {Promise<PostCommentResponse>}
     */
    async postComment(input) {
      return run(() =>
        api.postComment(options.prNumber, {
          ...input,
          headSha: options.headSha,
          mergeBaseSha: options.mergeBaseSha,
        })
      )
    },
    /** Comments returned by reviews submitted during this session. */
    get issueComments() {
      return issueComments
    },
    get submittedComments() {
      return submittedComments
    },
    /** The comments waiting in the pending review, oldest first. */
    get pending() {
      return state.pending ?? []
    },
    /**
     * Writes one comment into the pending review. The answer carries the state that holds it, so
     * the page draws the draft from the same place a reload would read it from.
     * @param {Omit<import('./contract-types.js').AddPendingInput, 'headSha'> | import('./contract-types.js').AddPendingReplyInput} input
     * @returns {Promise<PrState>}
     */
    async addPending(input) {
      return (
        await run(() =>
          api.addPending(options.prNumber, {
            ...input,
            headSha: options.headSha,
            mergeBaseSha: options.mergeBaseSha,
          })
        )
      ).state
    },
    /**
     * @param {string} id
     * @param {string} body
     * @returns {Promise<PrState>}
     */
    async editPending(id, body) {
      return (await run(() => api.editPending(options.prNumber, id, body))).state
    },
    /**
     * Moves a draft into the review's summary, where it goes out as text in the body.
     * @param {import('./contract-types.js').PendingComment} draft
     * @returns {Promise<PrState>}
     */
    async movePendingToSummary(draft) {
      return (await run(() => api.editPending(options.prNumber, draft.id, draft.body, { inSummary: true })))
        .state
    },
    /**
     * @param {string} id
     * @returns {Promise<PrState>}
     */
    async deletePending(id) {
      return (await run(() => api.deletePending(options.prNumber, id))).state
    },
    /** @returns {Promise<PrState>} */
    async discardPending() {
      return (await run(() => api.discardPending(options.prNumber))).state
    },
    /**
     * Submits the review. The pending comments go out with it unless the caller says otherwise,
     * and the answer's state is the one with them cleared.
     * @param {import('./contract-types.js').ReviewEvent} event
     * @param {string} [body]
     * @param {{ includePending?: boolean }} [opts]
     * @returns {Promise<import('./contract-types.js').PostReviewResponse>}
     */
    async postReview(event, body, opts = {}) {
      const input = {
        event,
        ...(body === undefined ? {} : { body }),
        ...(opts.includePending === undefined ? {} : { includePending: opts.includePending }),
      }
      return run(async () => {
        const answer = await api.postReview(options.prNumber, {
          ...input,
          headSha: options.headSha,
          mergeBaseSha: options.mergeBaseSha,
        })
        submittedComments = [...submittedComments, ...answer.comments]
        // A review pending on GitHub went out with this one.
        setPendingOnHost(false)
        return answer
      })
    },
  }
}

/** @typedef {ReturnType<typeof createReviewSession>} ReviewSession */
