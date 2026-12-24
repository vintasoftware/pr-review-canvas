// Which tour, and which artifact, a change already has.
import type { PrepareTarget } from '../contract/generation-context.js'
import type { Pr } from '../contract/review-artifact.js'
import type { AppContext } from '../server/context.js'
import { type Found, type TourPage, tourReviewOf } from '../store/tour-store.js'

export interface TourReview {
  review: string
  /** Its tour here: of this very diff when `current`, else the newest one, for an update to start from. */
  tour: Found | null
  page: TourPage | null
}

/**
 * A pull request with no artifact yet takes over the one of the branch it was opened from, and so its
 * readers' answers. Only when its commit is on that branch in this clone: a fork may use the same name,
 * and its change must not replace the tour of the user's own.
 */
export async function tourReview(ctx: AppContext, target: PrepareTarget, pr: Pr): Promise<TourReview> {
  const review = tourReviewOf(target, pr)
  const tour = await ctx.tours.find(review, pr)
  const page = await ctx.tours.page(tour?.current === true ? tour.review : review)
  if (target.kind !== 'pr' || page !== null) return { review, tour, page }
  const branch = `branch:${pr.headRef}`
  const taken = await ctx.tours.page(branch)
  if (taken === null || !(await ctx.git.isAncestor(pr.headSha, `refs/heads/${pr.headRef}`))) {
    return { review, tour, page }
  }
  const basis = tour ?? (await ctx.tours.find(branch, pr))
  return { review, tour: basis && { ...basis, current: tour?.current === true }, page: taken }
}
