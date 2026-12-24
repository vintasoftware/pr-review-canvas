// Tours live beside the canvases: `<repo dir>/tours/<headSha>/tour.json`, with an index of their
// own. A tour is filed under its head commit, with the review it belongs to. The index also remembers
// the artifact each review's tour was published to, so a tour of a later commit updates that artifact
// instead of making another one.
import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { lock } from 'proper-lockfile'
import { z } from 'zod'
import type { PrepareTarget } from '../contract/generation-context.js'
import type { Pr } from '../contract/review-artifact.js'
import { type TourArtifact, TourArtifactSchema } from '../contract/tour.js'
import { readJsonOrDefault, writeJsonAtomic } from './atomic-json.js'

/** The artifact a review's tour is published to, and which tour it shows. */
export const TourPageSchema = z.object({
  url: z.string(),
  headSha: z.string(),
  /** The sha256 of each file published, so the next build says which ones changed. */
  files: z.record(z.string(), z.string()),
})
export type TourPage = z.infer<typeof TourPageSchema>

/** The change a tour or a plan is of: the review it belongs to, and the base its diff starts from. */
const TourEntrySchema = z.object({ review: z.string(), mergeBaseSha: z.string(), at: z.string() })
export type TourEntry = z.infer<typeof TourEntrySchema>

export const TourIndexSchema = z.object({
  /** By head commit. */
  tours: z.record(z.string(), TourEntrySchema).catch({}),
  /** By review. */
  pages: z.record(z.string(), TourPageSchema),
  /** The plans filed here, by head commit. The tour itself may be another clone's. */
  plans: z.record(z.string(), TourEntrySchema).catch({}),
})
export type TourIndex = z.infer<typeof TourIndexSchema>

/**
 * The review a tour belongs to. A pull request is one for its whole life. So is a branch, whether its
 * last edits are committed or not. Two refs, or a commit checked out by itself, are only themselves.
 */
export function tourReviewOf(
  target: PrepareTarget,
  pr: Pick<Pr, 'headRef' | 'headSha' | 'mergeBaseSha'>
): string {
  if (target.kind === 'pr') return String(target.number)
  return target.kind === 'local' && pr.headRef !== 'HEAD'
    ? `branch:${pr.headRef}`
    : refsReview(pr.mergeBaseSha, pr.headSha)
}

export const refsReview = (mergeBaseSha: string, headSha: string): string => `${mergeBaseSha}..${headSha}`

/** The tour, or the plan, a review has: of this very diff when `current`, else its newest one. */
export interface Found {
  headSha: string
  review: string
  current: boolean
}

type Diff = Pick<Pr, 'headSha' | 'mergeBaseSha'>

/**
 * The entry of this diff, else the newest of the review. Local work takes the entry of its diff
 * whoever has it, so a pull request's tour answers for its branch; a pull request takes only its own.
 */
function findEntry(entries: Record<string, TourEntry>, review: string, diff: Diff): Found | null {
  const own = (entry: TourEntry): boolean => entry.review === review
  const here = entries[diff.headSha]
  if (here?.mergeBaseSha === diff.mergeBaseSha && (own(here) || !/^\d+$/.test(review))) {
    return { headSha: diff.headSha, review: here.review, current: true }
  }
  const [newest] = Object.entries(entries)
    .filter(([, entry]) => own(entry))
    .sort(([, a], [, b]) => b.at.localeCompare(a.at))
  return newest === undefined ? null : { headSha: newest[0], review, current: false }
}

export interface TourStore {
  tourDir(headSha: string): string
  /** Where the generator writes a landmark's scene and micro-world files. */
  scenesDir(headSha: string): string
  readIndex(): Promise<TourIndex>
  read(headSha: string): Promise<TourArtifact | null>
  /** Writes tour.json atomically and records whose it is in index.json. */
  write(artifact: TourArtifact, review: string): Promise<void>
  find(review: string, diff: Diff): Promise<Found | null>
  /** Records that a plan of this commit was filed; `number` is null for local work. */
  recordPlan(plan: Diff & { number: number | null; at: string }): Promise<void>
  /** The plan a review has. None once this diff has a tour of its own with no plan yet. */
  findPlan(review: string, diff: Diff): Promise<Found | null>
  page(review: string): Promise<TourPage | null>
  /** Gives the artifact to this review, and to no other. */
  setPage(review: string, page: TourPage): Promise<void>
}

const SHA_RE = /^[0-9a-f]{40}$/

export function createTourStore(repoRoot: string): TourStore {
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

  return {
    tourDir,
    scenesDir: headSha => path.join(tourDir(headSha), 'scenes'),
    readIndex,
    // A tour written in an earlier form reads as none, so the next one starts from a blank page.
    read: headSha =>
      readJsonOrDefault(path.join(tourDir(headSha), 'tour.json'), TourArtifactSchema, () => null),
    write: (artifact, review) =>
      updateIndex(async index => {
        const { headSha, mergeBaseSha, generatedAt } = artifact
        await writeJsonAtomic(path.join(tourDir(headSha), 'tour.json'), artifact)
        index.tours[headSha] = { review, mergeBaseSha, at: generatedAt }
      }),
    find: async (review, diff) => findEntry((await readIndex()).tours, review, diff),
    recordPlan: ({ headSha, mergeBaseSha, number, at }) =>
      updateIndex(index => {
        const review =
          number === null
            ? (index.tours[headSha]?.review ?? refsReview(mergeBaseSha, headSha))
            : String(number)
        index.plans[headSha] = { review, mergeBaseSha, at }
      }),
    findPlan: async (review, diff) => {
      const { plans, tours } = await readIndex()
      const plan = findEntry(plans, review, diff)
      return plan?.current !== true && findEntry(tours, review, diff)?.current === true ? null : plan
    },
    page: async review => (await readIndex()).pages[review] ?? null,
    setPage: (review, page) =>
      updateIndex(index => {
        for (const [other, { url }] of Object.entries(index.pages)) {
          if (url === page.url) delete index.pages[other]
        }
        index.pages[review] = page
      }),
  }
}
