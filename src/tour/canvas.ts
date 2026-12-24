// Where a tour sends a reader who wants the canvas of the same pull request.
import { CANVAS_COMMENT_MARKER, viewerPrUrl } from '../canvas/comment.js'
import { DEFAULT_PORT } from '../config.js'
import type { TourContext } from '../contract/tour.js'
import { basePathOf, projectSlug } from '../hub/slug.js'
import type { AppContext } from '../server/context.js'

/** The address of the pull request's canvas, or null when it has none or `tour.canvasLink` is off. */
export async function canvasUrl(
  ctx: AppContext,
  { target, headSha }: Pick<TourContext, 'target' | 'headSha'>
): Promise<string | null> {
  const { host, repo } = ctx.config
  const { tour, sharing } = ctx.projectConfig.config
  if (target.kind !== 'pr' || tour.canvasLink === 'off') return null
  const { number } = target
  const viewer =
    tour.canvasLink === 'local' ? false : tour.canvasLink === 'viewer' ? sharing.viewerLink : tour.canvasLink
  const { payload } = await host.fetchComments(ctx.gh, repo, number, headSha, ctx.now)
  const shared = payload.issueComments.some(c => c.body.includes(CANVAS_COMMENT_MARKER))
  // The viewer reads the canvas a pull request carries, and on GitHub only.
  if (viewer !== false && host.kind === 'github') return shared ? viewerPrUrl(viewer, repo, number) : null
  const { canvases } = await ctx.canvases.readIndex()
  if (!shared && !Object.values(canvases).some(c => c.prNumber === number)) return null
  return `http://localhost:${DEFAULT_PORT}${basePathOf(projectSlug(repo, null))}review/${number}`
}
