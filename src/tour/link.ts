// `pr-review tour link`: remember the artifact a tour was published to and, once other people can
// open it, link it from the pull request. An artifact starts private to whoever published it, so a
// link posted before that would be dead for every reader but one.
import path from 'node:path'
import { resolveSharing } from '../contract/settings.js'
import type { TourArtifact } from '../contract/tour.js'
import { PublishError } from '../review/publish.js'
import type { AppContext } from '../server/context.js'
import { writeJsonAtomic } from '../store/atomic-json.js'
import { tourReviewOf } from '../store/tour-store.js'
import { readTourContext } from './build.js'
import { pageHashes } from './page.js'

export const TOUR_COMMENT_MARKER = '<!-- pr-review-tour:v1 -->'

/** An artifact's address, without the query a copied share link may carry: it can hold a key. */
const ARTIFACT_URL = /^https:\/\/claude\.ai\/[\w/-]*artifacts?\/[\w-]+$/

/** Whether a tour is linked from its pull request: `tour.share`, whose `auto` follows the canvas comment. */
export async function tourSharingOn(ctx: AppContext): Promise<boolean> {
  const { sharing, tour } = ctx.projectConfig.config
  if (tour.share !== 'auto') return tour.share === 'on'
  return resolveSharing(sharing, await ctx.settings.read()).canvasComment
}

function counted(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

export function tourComment(tour: TourArtifact, url: string): string {
  const touches = tour.blastRadius.length === 0 ? '' : ` It touches ${tour.blastRadius.join(', ')}.`
  return `PR Review Tour for commit ${tour.headSha}.

[Take the tour](${url}): ${counted(tour.landmarks.length, 'landmark')}, ${counted(tour.decisions.length, 'decision')}, ${counted(tour.quiz.length, 'question')}.${touches}

It opens for the people the artifact is shared with. To talk it through with your own Claude, send this to Claude Code in a clone: \`Watch this tour with pr-tour: ${url}\`

${TOUR_COMMENT_MARKER}`
}

export type TourLinkResult = {
  status: 'linked'
  url: string
  /** The database document that tells every reader's session which change this is, and its file. */
  tourDoc: { path: string; file: string }
  /** Whether to ask the owner to share it: a pull request's tour that is still private, where the project wants it shared. */
  askToShare: boolean
  comment: { status: 'posted'; url: string } | { status: 'off' | 'private' | 'local' }
}

export async function linkTour(
  ctx: AppContext,
  tourDir: string,
  opts: { url: string; shared: boolean }
): Promise<TourLinkResult> {
  const url = opts.url.replace(/[?#].*$/, '')
  if (!ARTIFACT_URL.test(url)) {
    throw new PublishError(
      'BAD_REQUEST',
      `${url} is not an artifact's address`,
      'pass the url the publish answered with, https://claude.ai/artifact/<id>'
    )
  }
  const context = await readTourContext(tourDir)
  const tour = await ctx.tours.read(context.headSha)
  if (tour === null) {
    throw new PublishError('NOT_FOUND', `${tourDir} has no tour.json`, 'run `pr-review tour build` first')
  }
  await ctx.tours.setPage(tourReviewOf(context.target, context.pr), {
    url,
    headSha: context.headSha,
    files: await pageHashes(path.join(tourDir, 'page')),
  })
  const file = path.join(tourDir, 'tour-doc.json')
  await writeJsonAtomic(file, {
    url,
    repo: `${tour.repo.owner}/${tour.repo.name}`,
    number: tour.pr.number,
    title: tour.pr.title,
    headSha: tour.headSha,
    mergeBaseSha: tour.mergeBaseSha,
    // The page compares this with the commit it shows: a session that finds the change moved on
    // writes the new head here.
    prHead: tour.headSha,
  })
  const linked = (comment: TourLinkResult['comment']): TourLinkResult => ({
    status: 'linked',
    url,
    tourDoc: { path: 'live/tour', file },
    askToShare:
      context.target.kind === 'pr' && !opts.shared && ctx.projectConfig.config.tour.shareWithOrganization,
    comment,
  })
  if (context.target.kind !== 'pr') return linked({ status: 'local' })
  if (!(await tourSharingOn(ctx))) return linked({ status: 'off' })
  if (!opts.shared) return linked({ status: 'private' })
  const { number } = context.target
  const comment = await ctx.prs.postComments(number, async () => {
    const { host, repo } = ctx.config
    const posted = await host.shareCanvas(ctx.gh, repo, number, tourComment(tour, url), TOUR_COMMENT_MARKER)
    return { result: posted, comments: [{ kind: 'issue', comment: posted }] }
  })
  return linked({ status: 'posted', url: comment.url })
}
