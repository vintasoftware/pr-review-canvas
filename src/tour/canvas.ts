// Where a tour sends a reader who wants the canvas of the same pull request.
import { viewerPrUrl } from '../canvas/comment.js'
import { DEFAULT_PORT } from '../config.js'
import type { TourContext } from '../contract/tour.js'
import { basePathOf, projectSlug } from '../hub/slug.js'
import type { AppContext } from '../server/context.js'

/**
 * Where the pull request's canvas opens, or null when `tour.canvasLink` is off. The page cannot ask whether
 * there is one: where there is none, the review app offers to generate it.
 */
export function canvasUrl(ctx: AppContext, target: TourContext['target']): string | null {
  const { host, repo } = ctx.config
  const { tour, sharing } = ctx.projectConfig.config
  if (target.kind !== 'pr' || tour.canvasLink === 'off') return null
  const viewer =
    tour.canvasLink === 'local' ? false : tour.canvasLink === 'viewer' ? sharing.viewerLink : tour.canvasLink
  // The viewer reads GitHub only.
  if (viewer !== false && host.kind === 'github') return viewerPrUrl(viewer, repo, target.number)
  return `http://localhost:${DEFAULT_PORT}${basePathOf(projectSlug(repo, null))}review/${target.number}`
}
