import { z } from 'zod'
import { type IssueComment, PageDiffShape } from './comments.js'
import { SETTLEMENT_REASON_MAX, type Settlement } from './review-artifact.js'
import type { PrState } from './state.js'

/**
 * The author settles a point with a reason, or reopens it. `comment` also posts the reason on the
 * point's line, which only a pull request has.
 */
export const SettleInputSchema = z.discriminatedUnion('settled', [
  z.object({
    settled: z.literal(true),
    reason: z.string().trim().min(1).max(SETTLEMENT_REASON_MAX),
    comment: z.boolean().default(false),
    ...PageDiffShape,
  }),
  z.object({ settled: z.literal(false), ...PageDiffShape }),
])
export type SettleInput = z.input<typeof SettleInputSchema>

/**
 * How much of a canvas's coverage its pull request comment carries: all of it, all but the test
 * names, or none, as the comment's size limit allows.
 */
export type SharedCoverage = 'full' | 'trimmed' | 'dropped'

/** How a stored canvas reached its pull request: shared as the canvas comment, or not. */
export type CanvasSharing =
  /** `coverage` says how much of the canvas's coverage the comment carries, when it has some. */
  | { status: 'shared'; url: string; coverage?: SharedCoverage }
  | { status: 'failed'; warning: string; zipPath: string }
  /** The config, or the run (`generate --out`), turns the canvas comment off: nothing was posted. */
  | { status: 'off' }

/** The answer of `PUT /prs/:n/points/:fingerprint/settled`. */
export interface SettleResponse {
  /** Every settled point of the canvas, by fingerprint, after this change. */
  settled: Record<string, Settlement>
  state: PrState
  issueComments?: IssueComment[]
  /** `local` for a review with no pull request, where there is nothing to share. */
  sharing: CanvasSharing | { status: 'local' }
}

/**
 * The answer of `GET /prs/:n/settled`: the settled points of one stored canvas, after the pull
 * request's comments were read again, with those comments, whose canvas comment counts the points
 * left. `generatedAt` tells the page whether the stored canvas is still the one on screen, or a
 * newer generation for the same commit was imported in its place.
 */
export interface SettledResponse {
  generatedAt: string
  settled: Record<string, Settlement>
  issueComments: IssueComment[]
}
