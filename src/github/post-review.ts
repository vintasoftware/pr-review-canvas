import { z } from 'zod'
import type { PendingComment } from '../contract/pending.js'
import type { ReviewEvent } from '../contract/reviews.js'
import type { PostedReview } from '../host/host.js'
import type { Repo } from '../contract/review-artifact.js'
import { fetchAllPages, type HostClient } from '../host/client.js'
import { mapReviewComment } from './comments.js'
import { ghSide } from './post-comment.js'

export const GhReviewSchema = z.object({
  id: z.number().int(),
  state: z.string(),
  html_url: z.string(),
  submitted_at: z.string().nullable().optional(),
})

/** One entry of the `comments` array GitHub reads when a review is created with its comments. */
interface GhReviewComment {
  path: string
  body: string
  line: number
  side: 'LEFT' | 'RIGHT'
  start_line?: number
  start_side?: 'LEFT' | 'RIGHT'
}

/**
 * The pending comments as GitHub's review payload names them. A range is sent only when it covers
 * more than the anchor line, because GitHub rejects a start_line equal to line.
 */
export function reviewComments(pending: ReadonlyArray<PendingComment>): GhReviewComment[] {
  return pending.map(p => ({
    path: p.path,
    body: p.body,
    line: p.line,
    side: ghSide(p.side),
    ...(p.startLine !== undefined && p.startLine !== p.line
      ? { start_line: p.startLine, start_side: ghSide(p.side) }
      : {}),
  }))
}

/**
 * Posts the review. GitHub decides what the event means; the tool only fills the body, the sha,
 * and the comments the reviewer had waiting, which land as part of the same review.
 */
export async function postReview(
  gh: HostClient,
  repo: Repo,
  number: number,
  headSha: string,
  input: { event: ReviewEvent; body: string; comments?: ReadonlyArray<PendingComment> }
): Promise<PostedReview> {
  const comments = input.comments ?? []
  const raw = await gh.post(`repos/${repo.owner}/${repo.name}/pulls/${number}/reviews`, {
    event: input.event,
    body: input.body,
    commit_id: headSha,
    ...(comments.length === 0 ? {} : { comments: reviewComments(comments) }),
  })
  return withComments(gh, repo, number, GhReviewSchema.parse(raw), comments.length > 0)
}

/** A submitted review, with its comments read back when it has some. */
export async function withComments(
  gh: HostClient,
  repo: Repo,
  number: number,
  r: z.infer<typeof GhReviewSchema>,
  hasComments: boolean
): Promise<PostedReview> {
  const posted: PostedReview = {
    id: r.id,
    state: r.state,
    url: r.html_url,
    submittedAt: r.submitted_at ?? null,
    comments: [],
    warnings: [],
  }
  if (hasComments) {
    try {
      const rawComments = await fetchAllPages(
        gh,
        `repos/${repo.owner}/${repo.name}/pulls/${number}/reviews/${r.id}/comments`
      )
      // The review-specific endpoint can return only legacy `position` coordinates.
      // Fetch those comments by id to get their line, side, and complete range.
      posted.comments = await Promise.all(
        rawComments.map(async rawComment => {
          const comment = mapReviewComment(rawComment, new Set())
          return comment.line === null
            ? mapReviewComment(
                await gh.api(`repos/${repo.owner}/${repo.name}/pulls/comments/${comment.id}`),
                new Set()
              )
            : comment
        })
      )
    } catch (err) {
      // The write succeeded. A failed read must not invite submitting the same review again.
      posted.warnings.push(
        `Review posted, but its comments could not be loaded: ${err instanceof Error ? err.message : String(err)}. Refresh to see them.`
      )
    }
  }
  return posted
}
