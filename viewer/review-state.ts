// Where the viewer keeps review state: the reader's browser, in place of the local app's
// .pr-review/ files. The rules are the local app's own (src/store/state-store.ts,
// src/review/carry-marks.ts); this is only the storage under them. Nothing written to localStorage
// names the repository, the pull request, the reader, a layer, or a file: each such name, and each
// chunk id, which holds its file's name, is stored as its SHA-256, and read back through the canvas
// on screen (`learn`).
import { reviewedId } from '../src/contract/keys.js'
import type { ReviewArtifact } from '../src/contract/review-artifact.js'
import { type PrState, PrStateSchema } from '../src/contract/state.js'
import type { CanvasLayers, MarkSources } from '../src/review/carry-marks.js'
import type { StatePersistence } from '../src/store/state-store.js'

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

/** What the browser learns of a canvas: its names and its commits. */
export type LearnedCanvas = CanvasLayers & { pr: Pick<ReviewArtifact['pr'], 'headSha' | 'mergeBaseSha'> }

/** The canvas a reader's marks were made on, its layer keys, paths, and chunk ids hashed. */
interface MarkedCanvas {
  sha: string
  mergeBaseSha: string
  /** Each layer key's hash, with its files. An older viewer kept of a file only its path's hash. */
  layers: Record<string, Array<string | { path: string; hunks: string[] }>>
}

export interface BrowserState extends StatePersistence<string> {
  /** Lets marks on `artifact` read back under their names, and later canvases carry them. */
  learn(artifact: LearnedCanvas): Promise<void>
  /** The canvas `key`'s marks were made on, or null when that is not `canvasSha`'s. */
  markedCanvas(key: string, canvasSha: string): ReturnType<MarkSources['markedCanvas']>
  /** The attention point each of `key`'s drafts came from, by the draft's id on GitHub. */
  links(key: string): Promise<Record<string, string>>
  setLinks(key: string, links: Record<string, string>): Promise<void>
}

/**
 * Each key's state in the browser. Marks, dismissals, and hidden threads stay in `marks`,
 * `localStorage`, so a review goes on in a later visit, with the canvas the marks were made on. The
 * comments the reader writes are GitHub's pending review (src/github/pending-review.ts): they can
 * quote private code, so `write` keeps none of them, and `links` keeps only which point each draft
 * came from, by opaque ids. When the browser refuses to keep a state (blocked or full storage), it
 * lives in this page's memory instead, so the review still works until the tab closes. A stored
 * state that does not match the schema starts the review afresh. A mark on a canvas not learned
 * reads back hashed, and is kept as it is.
 */
export function browserState(marks: Storage | null = browserStorage('localStorage')): BrowserState {
  const storageKey = async (key: string) => `pr-review-viewer:state:${await sha256(key)}`
  const linksKey = async (key: string) => `pr-review-viewer:links:${await sha256(key)}`
  /** States the storage did not take, newer than whatever it still holds. */
  const memory = new Map<string, { state: PrState; marked: MarkedCanvas | null }>()
  /** Links the storage did not take. */
  const memoryLinks = new Map<string, Record<string, string>>()
  /** The names of the learned canvases' marks, layer keys, paths, and chunks, by their hashes. */
  const names = new Map<string, string>()
  const nameOf = (hashed: string): string => names.get(hashed) ?? hashed
  const learnName = async (name: string): Promise<string> => {
    const hashed = await sha256(name)
    names.set(hashed, name)
    return hashed
  }
  /** The learned canvases, by commit, ready to keep as the canvas marks were made on. */
  const learned = new Map<string, MarkedCanvas>()

  const readJson = (storage: Storage | null, at: string): unknown => {
    try {
      return JSON.parse(storage?.getItem(at) ?? 'null')
    } catch {
      return null
    }
  }
  const markedOf = async (key: string): Promise<MarkedCanvas | null> =>
    memory.get(key)?.marked ??
    (readJson(marks, await storageKey(key)) as { marked?: MarkedCanvas } | null)?.marked ??
    null

  return {
    async learn(artifact) {
      const layers: MarkedCanvas['layers'] = {}
      for (const layer of artifact.layers) {
        layers[await learnName(layer.key)] = await Promise.all(
          layer.files.map(async ({ path, hunks }) => ({
            path: await learnName(path),
            hunks: await Promise.all(hunks.map(learnName)),
          }))
        )
        for (const id of [reviewedId(layer.key), ...layer.files.map(f => reviewedId(layer.key, f.path))]) {
          names.set(await hashedReviewedId(id), id)
        }
      }
      const { headSha: sha, mergeBaseSha } = artifact.pr
      learned.set(sha, { sha, mergeBaseSha, layers })
    },
    async markedCanvas(key, sha) {
      const marked = await markedOf(key)
      if (marked?.sha !== sha) return null
      const all = Object.values(marked.layers).flat()
      // An older viewer's file says nothing of its chunks. Publish puts each chunk in one layer, so a
      // file that a single layer had was whole there, whatever its chunks; of a split one none is sure.
      const olderChunks = (path: string) =>
        all.filter(f => f === path).length === 1 ? [...names.values()] : []
      const layers = Object.entries(marked.layers).map(([layer, files]) => ({
        key: nameOf(layer),
        files: files.map(file =>
          typeof file === 'string'
            ? { path: nameOf(file), hunks: olderChunks(file) }
            : { path: nameOf(file.path), hunks: file.hunks.map(nameOf) }
        ),
      }))
      return { artifact: { layers }, manifest: { headSha: sha, mergeBaseSha: marked.mergeBaseSha } }
    },
    async read(key) {
      const kept = memory.get(key)
      if (kept !== undefined) return kept.state
      try {
        const at = await storageKey(key)
        const raw = marks?.getItem(at)
        if (raw) {
          const parsed = PrStateSchema.safeParse(JSON.parse(raw))
          if (parsed.success) {
            const reviewed = await mapKeys(parsed.data.reviewed, id => Promise.resolve(nameOf(id)))
            return { ...parsed.data, reviewed }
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
      // The canvas the marks are on: the one learned on this page, or the one kept with them.
      const markedOn = rest.reviewedCanvasSha
      const before = await markedOf(key)
      const marked =
        (markedOn === undefined ? undefined : learned.get(markedOn)) ??
        (before?.sha === markedOn ? before : null)
      try {
        if (marks === null) throw new Error('no storage')
        const at = await storageKey(key)
        const reviewed = await mapKeys(rest.reviewed, hashedReviewedId)
        marks.setItem(at, JSON.stringify({ ...rest, reviewed, ...(marked === null ? {} : { marked }) }))
        memory.delete(key)
      } catch {
        memory.set(key, { state: { ...rest, pending: [], submitted: [] }, marked })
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
