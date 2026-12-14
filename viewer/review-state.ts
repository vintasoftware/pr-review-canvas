// Where the viewer keeps review state: the reader's browser, in place of the local app's
// .pr-review/ files. The rules are the local app's own (src/store/state-store.ts,
// src/review/carry-marks.ts); this is only the storage under them. Nothing written to localStorage
// names the repository, the pull request, the reader, a layer, or a file: each such name is stored
// as its SHA-256, and read back through the canvas on screen (`learn`).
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

/** What the browser learns of a canvas: its names, its commits, and the canvas it came from. */
export type LearnedCanvas = CanvasLayers & {
  pr: Pick<ReviewArtifact['pr'], 'headSha' | 'mergeBaseSha'>
  basisCanvasSha?: string | undefined
}

/** The canvas a reader's marks were made on, its layer keys and paths hashed. */
interface MarkedCanvas {
  sha: string
  mergeBaseSha: string
  /** Each layer key's hash, with the hashes of its files' paths. */
  layers: Record<string, string[]>
}

const CANVASES_KEY = 'pr-review-viewer:canvases'

export interface BrowserState extends StatePersistence<string> {
  /** Lets marks on `artifact` read back under their names, and later canvases carry them. */
  learn(artifact: LearnedCanvas): Promise<void>
  /** What the marks rules read from the browser for `key`'s marks; the diffs come from GitHub. */
  carry(key: string): Pick<MarkSources, 'basisOf' | 'markedCanvas'>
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
 * reads back hashed, and is kept as it is. Every canvas learned leaves its commit and its basis's
 * in `marks`, so marks follow a later canvas along that line.
 */
export function browserState(marks: Storage | null = browserStorage('localStorage')): BrowserState {
  const storageKey = async (key: string) => `pr-review-viewer:state:${await sha256(key)}`
  const linksKey = async (key: string) => `pr-review-viewer:links:${await sha256(key)}`
  /** States the storage did not take, newer than whatever it still holds. */
  const memory = new Map<string, { state: PrState; marked: MarkedCanvas | null }>()
  /** Links the storage did not take. */
  const memoryLinks = new Map<string, Record<string, string>>()
  /** The names of the learned canvases' marks, layer keys, and paths, by their hashes. */
  const names = new Map<string, string>()
  /** The learned canvases, by commit, ready to keep as the canvas marks were made on. */
  const learned = new Map<string, MarkedCanvas>()
  /** Each learned canvas's basis, for a storage that refuses it. */
  const bases: Record<string, string> = {}

  const readJson = (storage: Storage | null, at: string): unknown => {
    try {
      return JSON.parse(storage?.getItem(at) ?? 'null')
    } catch {
      return null
    }
  }
  const canvases = () => ({ ...(readJson(marks, CANVASES_KEY) as Record<string, string> | null), ...bases })
  const markedOf = async (key: string): Promise<MarkedCanvas | null> =>
    memory.get(key)?.marked ??
    (readJson(marks, await storageKey(key)) as { marked?: MarkedCanvas } | null)?.marked ??
    null

  return {
    async learn(artifact) {
      const layers: Record<string, string[]> = {}
      for (const layer of artifact.layers) {
        const key = await sha256(layer.key)
        names.set(key, layer.key)
        layers[key] = []
        for (const { path } of layer.files) {
          const hashed = await sha256(path)
          names.set(hashed, path)
          layers[key].push(hashed)
        }
        for (const id of [reviewedId(layer.key), ...layer.files.map(f => reviewedId(layer.key, f.path))]) {
          names.set(await hashedReviewedId(id), id)
        }
      }
      const { headSha: sha, mergeBaseSha } = artifact.pr
      learned.set(sha, { sha, mergeBaseSha, layers })
      if (artifact.basisCanvasSha !== undefined) {
        bases[sha] = artifact.basisCanvasSha
        try {
          marks?.setItem(CANVASES_KEY, JSON.stringify(canvases()))
        } catch {
          // Kept for this page.
        }
      }
    },
    carry(key) {
      return {
        basisOf: sha => Promise.resolve(canvases()[sha]),
        async markedCanvas(sha) {
          const marked = await markedOf(key)
          if (marked?.sha !== sha) return null
          const layers = Object.entries(marked.layers).map(([layer, paths]) => ({
            key: names.get(layer) ?? layer,
            files: paths.map(path => ({ path: names.get(path) ?? path })),
          }))
          return { artifact: { layers }, manifest: { headSha: sha, mergeBaseSha: marked.mergeBaseSha } }
        },
      }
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
