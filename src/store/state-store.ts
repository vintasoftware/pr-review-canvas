// The review state's rules: marks, dismissals, hidden threads, the pending review, and what was
// posted. Where the state is kept is the caller's: files under .pr-review/ for the local app
// (`stateFiles` in pr-store.ts), the browser's storage for the static viewer. No node module is
// imported here, so both read the same rules.
import type { ReviewKey } from '../contract/review-key.js'
import { emptyState, type PrState } from '../contract/state.js'
import type { AddPendingInput, EditPendingInput, PendingComment } from '../contract/pending.js'
import { marksOn } from '../../static/js/diff-identity.js'
import type { DiffedCommit } from './derived-store.js'

/** What the canvas posted to GitHub, so the sign-off body can list it. */
export interface PostedEntry {
  commentId: number
  pointFingerprint?: string
  proposalFingerprint?: string
}

/** Where the state of each key is kept. `read` answers null when nothing valid is kept. */
export interface StatePersistence<K> {
  read(key: K): Promise<PrState | null>
  write(key: K, state: PrState): Promise<void>
}

/** A change request of a tour's plan, as a draft; `key` is the decision it is about. */
export type TourDraft = Pick<PendingComment, 'path' | 'line' | 'side' | 'body'> & { key: string }

/** Per-target local state: reviewed cards, dismissed points, hidden threads, posted comments. */
export interface StateStore<K = ReviewKey> {
  /** Defaults when the file is missing or does not match the schema (an older tool version wrote it). */
  read(key: K): Promise<PrState>
  /**
   * Read, change, write. Calls for the same target run one after another, so two requests that
   * arrive together both land instead of one overwriting the other.
   */
  update(key: K, mutate: (state: PrState) => PrState): Promise<PrState>
  /**
   * Marks one layer or file. `canvas` is the diff of the canvas the page was showing: when it
   * differs from the one the marks describe, by its commit or by its merge base, the old marks are
   * dropped, because they were about other code, and `carried` takes their place — the marks the
   * caller worked out may follow that canvas from the one it was generated from.
   */
  setReviewed(key: K, id: string, reviewed: boolean, opts?: SetReviewedOptions): Promise<PrState>
  setDismissed(key: K, fingerprint: string, dismissed: boolean, reason?: string): Promise<PrState>
  setThreadHidden(key: K, rootCommentId: number, hidden: boolean): Promise<PrState>
  addPosted(key: K, entries: readonly PostedEntry[]): Promise<PrState>
  /** Adds one comment to the pending review and returns the state that holds it. */
  addPending(key: K, input: AddPendingInput, diff: DiffedCommit): Promise<PrState>
  /**
   * Makes the drafts that came from a tour the ones its plan asks for now. A draft the reviewer
   * edited is theirs, so it stays, in place of what the plan has for its decision; one already sent
   * is not asked again in the same words.
   */
  setTourDrafts(key: K, drafts: readonly TourDraft[], diff: DiffedCommit): Promise<PrState>
  /**
   * Rewrites one draft's body, and moves it into the review's summary when `inSummary` says so. A
   * draft that is no longer there leaves the state alone.
   */
  editPending(key: K, id: string, edit: EditPendingInput): Promise<PrState>
  removePending(key: K, id: string): Promise<PrState>
  /** Discards every draft at the reviewer's request. */
  clearPending(key: K): Promise<PrState>
  /** Acknowledge submitted versions, preserving drafts added or edited while posting. */
  completePending(key: K, submitted: ReadonlyArray<PendingComment>, posted: PostedEntry[]): Promise<PrState>
}

export interface SetReviewedOptions {
  /** The diff of the canvas the page was showing. */
  canvas?: DiffedCommit | undefined
  /** Marks that follow `canvasSha` from the canvas it was generated from; used on the first write. */
  carried?: Readonly<Record<string, true>> | undefined
}

/** `layer:<id>` or `layer:<id>/file:<key>`, with the ids and keys the artifact uses. */
const REVIEWED_ID_RE = /^layer:[A-Za-z0-9_-]+(?:\/file:[A-Za-z0-9_]+)?$/

export function isReviewedId(id: string): boolean {
  return REVIEWED_ID_RE.test(id)
}

/** `layer:<id>` for both a layer id and one of its file ids. */
function layerOf(id: string): string {
  const at = id.indexOf('/file:')
  return at === -1 ? id : id.slice(0, at)
}

/** Ids only have to be unique inside one state file; the clock and the counter make them so. */
function pendingId(now: () => Date, seq: number): string {
  return `p${now().getTime().toString(36)}-${seq.toString(36)}`
}

export function createStateStore<K = ReviewKey>(
  persist: StatePersistence<K>,
  now: () => Date
): StateStore<K> {
  let pendingSeq = 0
  const read = async (key: K): Promise<PrState> =>
    (await persist.read(key)) ?? emptyState(now().toISOString())

  /** One chain per target; each update waits for the one before it. */
  const chains = new Map<K, Promise<unknown>>()

  const update = (key: K, mutate: (state: PrState) => PrState): Promise<PrState> => {
    const run = async (): Promise<PrState> => {
      const current = await read(key)
      const changed = mutate(current)
      if (changed === current) return current
      // Every write counts up, so the page can tell which of two answers was written later.
      const next = { ...changed, rev: (current.rev ?? 0) + 1, updatedAt: now().toISOString() }
      await persist.write(key, next)
      return next
    }
    const chained = (chains.get(key) ?? Promise.resolve()).then(run, run)
    // The chain only orders the calls, so a failed update never blocks the next one.
    chains.set(
      key,
      chained.catch(() => undefined)
    )
    return chained
  }

  /** What every new draft carries: its own id, the diff it was written on, and when. */
  const newDraft = (diff: DiffedCommit) => {
    pendingSeq += 1
    const at = now().toISOString()
    return {
      id: pendingId(now, pendingSeq),
      headSha: diff.headSha,
      mergeBaseSha: diff.mergeBaseSha,
      createdAt: at,
      updatedAt: at,
    }
  }

  return {
    read,
    update,
    setReviewed: (key, id, reviewed, opts) =>
      update(key, state => {
        const canvas = opts?.canvas
        const sameCanvas =
          canvas === undefined || state.reviewedCanvasSha === undefined || marksOn(state, canvas)
        const next = sameCanvas ? { ...state.reviewed } : { ...opts?.carried }
        if (reviewed) {
          next[id] = true
        } else {
          for (const marked of Object.keys(next)) {
            // Reopening a layer reopens its files, and reopening a file reopens its layer:
            // both readings of "reviewed" have to agree.
            if (marked === id || marked.startsWith(`${id}/`) || marked === layerOf(id)) {
              delete next[marked]
            }
          }
        }
        return canvas === undefined
          ? { ...state, reviewed: next }
          : {
              ...state,
              reviewed: next,
              reviewedCanvasSha: canvas.headSha,
              reviewedMergeBaseSha: canvas.mergeBaseSha,
            }
      }),
    setDismissed: (key, fingerprint, dismissed, reason) =>
      update(key, state => {
        const next = { ...state.dismissed }
        if (dismissed) {
          next[fingerprint] =
            reason === undefined ? { at: now().toISOString() } : { at: now().toISOString(), reason }
        } else {
          delete next[fingerprint]
        }
        return { ...state, dismissed: next }
      }),
    setThreadHidden: (key, rootCommentId, hidden) =>
      update(key, state => {
        const next = { ...state.hiddenThreads }
        if (hidden) {
          next[String(rootCommentId)] = { at: now().toISOString() }
        } else {
          delete next[String(rootCommentId)]
        }
        return { ...state, hiddenThreads: next }
      }),
    addPosted: (key, entries) =>
      update(key, state => {
        const known = new Set(state.posted.map(p => p.commentId))
        const added = entries.filter(entry => !known.has(entry.commentId))
        if (added.length === 0) return state
        return {
          ...state,
          posted: [...state.posted, ...added.map(entry => ({ ...entry, at: now().toISOString() }))],
        }
      }),
    addPending: (key, input, diff) => {
      const draft: PendingComment = {
        ...newDraft(diff),
        path: input.path,
        line: input.line,
        side: input.side,
        ...(input.startLine === undefined ? {} : { startLine: input.startLine }),
        body: input.body,
        ...(input.pointFingerprint === undefined ? {} : { pointFingerprint: input.pointFingerprint }),
        ...(input.proposalFingerprint === undefined
          ? {}
          : { proposalFingerprint: input.proposalFingerprint }),
      }
      return update(key, state => ({ ...state, pending: [...state.pending, draft] }))
    },
    setTourDrafts: (key, drafts, diff) =>
      update(key, state => {
        const kept = state.pending.filter(p => p.tour === undefined || p.body !== p.tour.asked)
        const asked = (d: TourDraft) =>
          kept.some(p => p.tour?.key === d.key) ||
          state.submitted.some(p => p.tour?.key === d.key && p.tour.asked === d.body)
        const added = drafts
          .filter(d => !asked(d))
          .map(({ key: decision, ...d }) => ({
            ...newDraft(diff),
            ...d,
            tour: { key: decision, asked: d.body },
          }))
        return { ...state, pending: [...kept, ...added] }
      }),
    editPending: (key, id, edit) =>
      update(key, state => ({
        ...state,
        pending: state.pending.map(p =>
          p.id === id ? { ...p, ...edit, updatedAt: now().toISOString() } : p
        ),
      })),
    removePending: (key, id) =>
      update(key, state => ({ ...state, pending: state.pending.filter(p => p.id !== id) })),
    clearPending: key => update(key, state => ({ ...state, pending: [] })),
    completePending: (key, submitted, posted) =>
      update(key, state => ({
        ...state,
        pending: state.pending.filter(p => !submitted.some(s => s.id === p.id && s.body === p.body)),
        submitted: [...state.submitted, ...submitted],
        posted: [
          ...state.posted,
          ...posted
            .filter(p => !state.posted.some(s => s.commentId === p.commentId))
            .map(p => ({ ...p, at: now().toISOString() })),
        ],
      })),
  }
}
