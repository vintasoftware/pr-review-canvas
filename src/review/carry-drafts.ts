// Pending drafts following the pull request to a new head. A review lands on the head's commit with
// each draft's line, so a draft follows when its file has the same patch in the diff it was written
// on and in the head's diff: then its lines name the same code. The local app and the static viewer
// both run this when the page loads and before a review goes out. A draft of a changed file stays
// on its diff, for the reviewer to move or delete.
import type { PendingComment } from '../contract/pending.js'
import type { PrState } from '../contract/state.js'
import type { AppContext } from '../server/context.js'
import type { Derived, DiffedCommit } from '../store/derived-store.js'
import type { StateStore } from '../store/state-store.js'
import { draftDiff, samePatchAt, writtenOn } from '../../static/js/diff-identity.js'

/** Reads what a diff changes, or null when it cannot. */
export type ChangeOf = (diff: DiffedCommit) => Promise<Pick<Derived, 'files' | 'patches'> | null>

/**
 * What a diff changes, as the local app reads it. A project that marks the canvas outdated on any
 * commit lets no draft follow either.
 */
export function draftChange(ctx: AppContext): ChangeOf {
  return async diff =>
    ctx.projectConfig.config.canvas.keepForIdenticalDiff ? ctx.derived.readOrBuild(diff) : null
}

/** The ids of the drafts written on another diff that may move onto `current`. */
async function followingIds(
  pending: readonly PendingComment[],
  current: DiffedCommit,
  changeOf: ChangeOf
): Promise<Set<string>> {
  const reads = new Map<string, ReturnType<ChangeOf>>()
  const changeAt = (diff: DiffedCommit): ReturnType<ChangeOf> => {
    const key = `${diff.headSha}..${diff.mergeBaseSha}`
    const read = reads.get(key) ?? changeOf(diff)
    reads.set(key, read)
    return read
  }
  const ids = new Set<string>()
  for (const draft of pending) {
    if (draft.inSummary === true || writtenOn(draft, current)) continue
    const [before, now] = await Promise.all([changeAt(draftDiff(draft, current)), changeAt(current)])
    if (before !== null && now !== null && samePatchAt(before, now, draft.path)) ids.add(draft.id)
  }
  return ids
}

/** The stored state, with every draft that may follow the head moved onto `current` and saved. */
export async function carryDrafts<K>(
  store: StateStore<K>,
  key: K,
  current: DiffedCommit,
  changeOf: ChangeOf
): Promise<PrState> {
  const stored = await store.read(key)
  const ids = await followingIds(stored.pending, current, changeOf)
  if (ids.size === 0) return stored
  return store.update(key, state => ({
    ...state,
    pending: state.pending.map(p =>
      ids.has(p.id) ? { ...p, headSha: current.headSha, mergeBaseSha: current.mergeBaseSha } : p
    ),
  }))
}
