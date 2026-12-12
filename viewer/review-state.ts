// Where the viewer keeps review state: the reader's browser, in place of the local app's
// .pr-review/ files. The rules are the local app's own (src/store/state-store.ts); this is only
// the storage under them. Nothing written to localStorage names the repository, the pull request,
// the reader, a layer, or a file: each such name is stored as its SHA-256, and read back through
// the canvas on screen (`learn`).
import { reviewedId } from '../src/contract/keys.js'
import { type PrState, PrStateSchema } from '../src/contract/state.js'
import type { StatePersistence } from '../src/store/state-store.js'

function browserStorage(name: 'localStorage' | 'sessionStorage'): Storage | null {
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

const HASHED_ID = /^layer:[0-9a-f]{64}(?:\/file:[0-9a-f]{64})?$/

/** `layer:<key>/file:<file key>` with both names hashed, as the browser keeps it. */
export async function hashedReviewedId(id: string): Promise<string> {
  if (HASHED_ID.test(id)) return id
  const at = id.indexOf('/file:')
  const layer = id.slice('layer:'.length, at === -1 ? undefined : at)
  const file = at === -1 ? null : id.slice(at + '/file:'.length)
  return `layer:${await sha256(layer)}${file === null ? '' : `/file:${await sha256(file)}`}`
}

async function mapKeys<T>(record: Record<string, T>, rename: (id: string) => Promise<string>) {
  return Object.fromEntries(
    await Promise.all(Object.entries(record).map(async ([id, value]) => [await rename(id), value] as const))
  ) as Record<string, T>
}

/** The names in a canvas that its marks are made of: its layer keys and their files' paths. */
export interface CanvasLayers {
  layers: ReadonlyArray<{ key: string; files: ReadonlyArray<{ path: string }> }>
}

export interface BrowserState extends StatePersistence<string> {
  /** Lets marks on `artifact` read back under their names. */
  learn(artifact: CanvasLayers): Promise<void>
}

/**
 * Each key's state in the browser. Marks, dismissals, and hidden threads stay in `marks`,
 * `localStorage`, so a review goes on in a later visit. The comments the reader wrote, pending or
 * submitted, can quote private code, so they stay in `drafts`, `sessionStorage`, and end with the
 * tab, as the sign-in does. When the browser refuses to keep a state (blocked or full storage), it
 * lives in this page's memory instead, so the review still works until the tab closes. A stored
 * state that does not match the schema starts the review afresh. A mark on a canvas not learned
 * reads back hashed, and is kept as it is.
 */
export function browserState(
  marks: Storage | null = browserStorage('localStorage'),
  drafts: Storage | null = browserStorage('sessionStorage')
): BrowserState {
  const storageKey = async (key: string) => `pr-review-viewer:state:${await sha256(key)}`
  /** States the storage did not take, newer than whatever it still holds. */
  const memory = new Map<string, PrState>()
  /** The names of the learned canvases' marks, by their hashed ids. */
  const names = new Map<string, string>()
  return {
    async learn(artifact) {
      const ids = artifact.layers.flatMap(layer => [
        reviewedId(layer.key),
        ...layer.files.map(file => reviewedId(layer.key, file.path)),
      ])
      for (const id of ids) names.set(await hashedReviewedId(id), id)
    },
    async read(key) {
      const kept = memory.get(key)
      if (kept !== undefined) return kept
      try {
        const at = await storageKey(key)
        const raw = marks?.getItem(at)
        if (raw) {
          // A new tab has the marks and no comments yet.
          const written = drafts?.getItem(at) ?? '{"pending":[],"submitted":[]}'
          const parsed = PrStateSchema.safeParse({ ...JSON.parse(raw), ...JSON.parse(written) })
          if (parsed.success) {
            const reviewed = await mapKeys(parsed.data.reviewed, id => Promise.resolve(names.get(id) ?? id))
            return { ...parsed.data, reviewed }
          }
        }
      } catch {
        // Unreadable or blocked storage starts the review afresh.
      }
      return null
    },
    async write(key, state) {
      const { pending, submitted, ...rest } = state
      try {
        if (marks === null || drafts === null) throw new Error('no storage')
        const at = await storageKey(key)
        const reviewed = await mapKeys(rest.reviewed, hashedReviewedId)
        marks.setItem(at, JSON.stringify({ ...rest, reviewed }))
        drafts.setItem(at, JSON.stringify({ pending, submitted }))
        memory.delete(key)
      } catch {
        memory.set(key, state)
      }
    },
  }
}
