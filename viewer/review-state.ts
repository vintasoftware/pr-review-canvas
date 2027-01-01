// Where the viewer keeps review state: the reader's browser, in place of the local app's
// .pr-review/ files. The rules are the local app's own (src/store/state-store.ts,
// src/review/carry-marks.ts); this is only the storage under them. Nothing written to localStorage
// names the repository, the pull request, the reader, or a file: the key and each mark are stored as
// their SHA-256, and a mark is read back through the canvas on screen (`learn`).
import { type PrState, PrStateSchema } from '../src/contract/state.js'
import type { ShownCanvas } from '../src/review/carry-marks.js'
import type { StatePersistence } from '../src/store/state-store.js'
import { marksOf, withMarks } from '../static/js/progress.js'

function browserStorage(name: 'localStorage'): Storage | null {
  try {
    return globalThis[name] ?? null
  } catch {
    return null
  }
}

/** The SHA-256 of `text`, in hex. */
export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

/** A mark as the browser keeps it. One that no canvas on this page has comes back hashed already. */
const hashedMark = (mark: string): Promise<string> =>
  /^[0-9a-f]{64}$/.test(mark) ? Promise.resolve(mark) : sha256(mark)

export interface BrowserState extends StatePersistence<string> {
  /** Lets the marks of `artifact`'s cards read back under their names. */
  learn(artifact: ShownCanvas): Promise<void>
  /** The attention point each of `key`'s drafts came from, by the draft's id on GitHub. */
  links(key: string): Promise<Record<string, string>>
  setLinks(key: string, links: Record<string, string>): Promise<void>
}

/**
 * Each key's state in the browser. Marks, dismissals, and hidden threads stay in `marks`,
 * `localStorage`, so a review goes on in a later visit. The comments the reader writes are GitHub's
 * pending review (src/github/pending-review.ts): they can quote private code, so `write` keeps none
 * of them, and `links` keeps only which point each draft came from, by opaque ids. When the browser
 * refuses to keep a state (blocked or full storage), it lives in this page's memory instead, so the
 * review still works until the tab closes. A stored state that does not match the schema starts the
 * review afresh. A mark that no learned canvas has reads back hashed, and is kept as it is.
 */
export function browserState(marks: Storage | null = browserStorage('localStorage')): BrowserState {
  const storageKey = async (key: string) => `pr-review-viewer:state:${await sha256(key)}`
  const linksKey = async (key: string) => `pr-review-viewer:links:${await sha256(key)}`
  /** States the storage did not take, newer than whatever it still holds. */
  const memory = new Map<string, PrState>()
  /** Links the storage did not take. */
  const memoryLinks = new Map<string, Record<string, string>>()
  /** The learned canvases' marks, by their hashes. */
  const names = new Map<string, string>()

  const readJson = (storage: Storage | null, at: string): unknown => {
    try {
      return JSON.parse(storage?.getItem(at) ?? 'null')
    } catch {
      return null
    }
  }

  return {
    async learn(artifact) {
      const shown = artifact.layers.flatMap(layer => marksOf(layer.files, artifact.files))
      await Promise.all(shown.map(async mark => names.set(await sha256(mark), mark)))
    },
    async read(key) {
      const kept = memory.get(key)
      if (kept !== undefined) return kept
      try {
        const at = await storageKey(key)
        const raw = marks?.getItem(at)
        if (raw) {
          const parsed = PrStateSchema.safeParse(JSON.parse(raw))
          if (parsed.success) {
            const made = Object.keys(parsed.data.reviewed).map(mark => names.get(mark) ?? mark)
            return { ...parsed.data, reviewed: withMarks({}, made, true) }
          }
        }
      } catch {
        // Unreadable or blocked storage starts the review afresh.
      }
      return null
    },
    async write(key, state) {
      // The drafts are GitHub's: no comment text is ever written to the browser.
      const { pending: _pending, submitted: _submitted, ...rest } = state
      try {
        if (marks === null) throw new Error('no storage')
        const at = await storageKey(key)
        const made = await Promise.all(Object.keys(rest.reviewed).map(hashedMark))
        marks.setItem(at, JSON.stringify({ ...rest, reviewed: withMarks({}, made, true) }))
        memory.delete(key)
      } catch {
        memory.set(key, { ...rest, pending: [], submitted: [] })
      }
    },
    async links(key) {
      return (
        memoryLinks.get(key) ?? (readJson(marks, await linksKey(key)) as Record<string, string> | null) ?? {}
      )
    },
    async setLinks(key, links) {
      try {
        if (marks === null) throw new Error('no storage')
        marks.setItem(await linksKey(key), JSON.stringify(links))
        memoryLinks.delete(key)
      } catch {
        memoryLinks.set(key, links)
      }
    },
  }
}
