// Tours live beside the canvases: `<repo dir>/tours/<headSha>/tour.json`, with an index of their
// own. A tour is filed under its head commit and, for a pull request, under its number. The index
// also remembers the artifact each review's tour was published to, so a tour of a later commit
// updates that artifact instead of making another one.
import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { lock } from 'proper-lockfile'
import { z } from 'zod'
import type { PrepareTarget } from '../contract/generation-context.js'
import { CanvasIndexSchema } from '../contract/canvas-manifest.js'
import type { Pr } from '../contract/review-artifact.js'
import type { ReviewKey } from '../contract/review-key.js'
import { type TourArtifact, TourArtifactSchema } from '../contract/tour.js'
import { readJsonOrDefault, readText, writeJsonAtomic } from './atomic-json.js'
import { type CanvasEntry, canvasBelongsTo } from './canvas-store.js'

/** The artifact a review's tour is published to, and which tour it shows. */
export const TourPageSchema = z.object({
  url: z.string(),
  headSha: z.string(),
  /** The sha256 of each file published, so the next build says which ones changed. */
  files: z.record(z.string(), z.string()),
})
export type TourPage = z.infer<typeof TourPageSchema>

export const TourIndexSchema = z.object({
  tours: CanvasIndexSchema.shape.canvases,
  /** By `tourPageKey`. */
  pages: z.record(z.string(), TourPageSchema),
  /** The plans filed here, by commit. The tour itself may be another clone's. */
  plans: CanvasIndexSchema.shape.canvases,
})
export type TourIndex = z.infer<typeof TourIndexSchema>

/**
 * The review an artifact stands for. A pull request has one for its whole life; local work has one
 * per branch, since the next branch is another change.
 */
export function tourPageKey(target: PrepareTarget, pr: Pick<Pr, 'headRef' | 'headSha'>): string {
  if (target.kind === 'pr') return String(target.number)
  return target.kind === 'local' ? `${target.source}:${pr.headRef}` : `refs:${pr.headSha}`
}

export interface TourStore {
  belongsTo(entry: CanvasEntry, key: ReviewKey): boolean
  tourDir(headSha: string): string
  /** Where the generator writes a landmark's scene and micro-world files. */
  scenesDir(headSha: string): string
  readIndex(): Promise<TourIndex>
  exists(headSha: string): Promise<boolean>
  read(headSha: string): Promise<TourArtifact | null>
  /** Writes tour.json atomically and records the tour in index.json. */
  write(headSha: string, artifact: TourArtifact, flags?: { worktree?: boolean }): Promise<void>
  /** The commit whose tour this review shows: its head's, else the newest one of its own, else none. */
  findFor(key: ReviewKey, currentHeadSha: string): Promise<string | null>
  /** Records that a plan of this commit was filed; `number` is null for local work. */
  recordPlan(headSha: string, number: number | null, at: string): Promise<void>
  /**
   * The commit whose plan this review has: its head's, else the newest one of its own. None once the
   * head has a tour here: the earlier plan was for the change before it, and this one is still open.
   */
  findPlan(key: ReviewKey, currentHeadSha: string): Promise<string | null>
  /** The review's artifact, or the one showing this very commit under another review's name. */
  page(key: string, headSha: string): Promise<TourPage | null>
  setPage(key: string, page: TourPage): Promise<void>
}

const SHA_RE = /^[0-9a-f]{40}$/

/** `worktree` is the label of the linked worktree the store serves; null for the main checkout. */
export function createTourStore(repoRoot: string, worktree: string | null): TourStore {
  const root = path.join(repoRoot, 'tours')
  const indexFile = path.join(root, 'index.json')
  const tourDir = (headSha: string): string => {
    if (!SHA_RE.test(headSha)) throw new Error(`not a commit sha: ${headSha}`)
    return path.join(root, headSha)
  }
  // An index of another shape is of tours that no longer load, so it reads as none.
  const readIndex = (): Promise<TourIndex> =>
    readJsonOrDefault(indexFile, TourIndexSchema, () => ({ tours: {}, pages: {}, plans: {} }))

  const updateIndex = async (update: (index: TourIndex) => Promise<void> | void): Promise<void> => {
    await mkdir(root, { recursive: true })
    const real = await realpath(root)
    const release = await lock(real, {
      lockfilePath: path.join(real, 'index.json.lock'),
      retries: { retries: 100, factor: 1, minTimeout: 100, maxTimeout: 100 },
    })
    try {
      const index = await readIndex()
      await update(index)
      await writeJsonAtomic(indexFile, index)
    } finally {
      await release()
    }
  }

  const belongsTo = (entry: CanvasEntry, key: ReviewKey): boolean => canvasBelongsTo(entry, key, worktree)
  /** A local review is this checkout's own; a pull request's is every worktree's. */
  const entryOf = (number: number | null, at: string): CanvasEntry => {
    const entry: CanvasEntry = { generatedAt: at, source: 'local' }
    if (number !== null) entry.prNumber = number
    else if (worktree !== null) entry.checkout = worktree
    return entry
  }
  const newestOwn = (entries: TourIndex['tours'], key: ReviewKey, currentHeadSha: string): string | null => {
    if (entries[currentHeadSha] !== undefined) return currentHeadSha
    const own = Object.entries(entries)
      .filter(([, entry]) => belongsTo(entry, key))
      .sort(([, a], [, b]) => b.generatedAt.localeCompare(a.generatedAt))
    return own[0]?.[0] ?? null
  }

  return {
    belongsTo,
    tourDir,
    scenesDir: headSha => path.join(tourDir(headSha), 'scenes'),
    readIndex,
    exists: async headSha => (await readText(path.join(tourDir(headSha), 'tour.json'))) !== null,
    // A tour written in an earlier form reads as none, so the next one starts from a blank page.
    read: headSha =>
      readJsonOrDefault(path.join(tourDir(headSha), 'tour.json'), TourArtifactSchema, () => null),
    write: (headSha, artifact, flags) =>
      updateIndex(async index => {
        await writeJsonAtomic(path.join(tourDir(headSha), 'tour.json'), artifact)
        const entry = entryOf(artifact.pr.number, artifact.generatedAt)
        if (flags?.worktree === true) entry.worktree = true
        index.tours[headSha] = entry
      }),
    findFor: async (key, currentHeadSha) => newestOwn((await readIndex()).tours, key, currentHeadSha),
    recordPlan: (headSha, number, at) =>
      updateIndex(index => {
        const entry = entryOf(number, at)
        // Uncommitted work is told from the branch by the tour it was filed for.
        if (index.tours[headSha]?.worktree === true) entry.worktree = true
        index.plans[headSha] = entry
      }),
    findPlan: async (key, currentHeadSha) => {
      const { plans, tours } = await readIndex()
      const found = newestOwn(plans, key, currentHeadSha)
      return found !== currentHeadSha && tours[currentHeadSha] !== undefined ? null : found
    },
    page: async (key, headSha) => {
      const { pages } = await readIndex()
      return pages[key] ?? Object.values(pages).find(page => page.headSha === headSha) ?? null
    },
    setPage: (key, page) =>
      updateIndex(index => {
        index.pages[key] = page
      }),
  }
}
