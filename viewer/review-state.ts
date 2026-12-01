// Where the viewer keeps review state: the reader's browser, in place of the local app's
// .pr-review/ files. The rules are the local app's own (src/store/state-store.ts); this is only
// the storage under them.
import { type PrState, PrStateSchema } from '../src/contract/state.js'
import type { StatePersistence } from '../src/store/state-store.js'

function browserStorage(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return globalThis[name] ?? null
  } catch {
    return null
  }
}

/**
 * Each key's state in the browser. Marks, dismissals, and hidden threads stay in `marks`,
 * `localStorage`, so a review goes on in a later visit. The comments the reader wrote, pending or
 * submitted, can quote private code, so they stay in `drafts`, `sessionStorage`, and end with the
 * tab, as the sign-in does (ADR 0005). When the browser refuses to keep a state (blocked or full
 * storage), it lives in this page's memory instead, so the review still works until the tab
 * closes. A stored state that does not match the schema starts the review afresh.
 */
export function browserState(
  marks: Storage | null = browserStorage('localStorage'),
  drafts: Storage | null = browserStorage('sessionStorage')
): StatePersistence<string> {
  const storageKey = (key: string) => `pr-review-viewer:state:${key}`
  /** States the storage did not take, newer than whatever it still holds. */
  const memory = new Map<string, PrState>()
  return {
    read(key) {
      const kept = memory.get(key)
      if (kept !== undefined) return Promise.resolve(kept)
      try {
        const raw = marks?.getItem(storageKey(key))
        if (raw) {
          // A new tab has the marks and no comments yet.
          const written = drafts?.getItem(storageKey(key)) ?? '{"pending":[],"submitted":[]}'
          const parsed = PrStateSchema.safeParse({ ...JSON.parse(raw), ...JSON.parse(written) })
          if (parsed.success) return Promise.resolve(parsed.data)
        }
      } catch {
        // Unreadable or blocked storage starts the review afresh.
      }
      return Promise.resolve(null)
    },
    write(key, state) {
      const { pending, submitted, ...rest } = state
      try {
        if (marks === null || drafts === null) throw new Error('no storage')
        marks.setItem(storageKey(key), JSON.stringify(rest))
        drafts.setItem(storageKey(key), JSON.stringify({ pending, submitted }))
        memory.delete(key)
      } catch {
        memory.set(key, state)
      }
      return Promise.resolve()
    },
  }
}
