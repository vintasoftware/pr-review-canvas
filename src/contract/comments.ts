import { z } from 'zod'
import { SideSchema } from './review-artifact.js'

export const ReviewCommentSchema = z.object({
  id: z.number().int(),
  author: z.string(),
  avatarUrl: z.string().optional(),
  body: z.string(),
  path: z.string(),
  line: z.number().int().nullable(),
  originalLine: z.number().int().nullable(),
  /** Original range start; null means a single line, absent means the host did not supply it. */
  originalStartLine: z.number().int().nullable().optional(),
  side: SideSchema,
  startLine: z.number().int().optional(),
  outdated: z.boolean(),
  commitId: z.string(),
  reviewId: z.number().int().optional(),
  inReplyToId: z.number().int().optional(),
  createdAt: z.string(),
  /** When the comment was last edited, which is its creation time until someone edits it. */
  updatedAt: z.string(),
  url: z.string(),
  resolved: z.boolean(),
  /** GitHub's `author_association` (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ...), when given. */
  authorAssociation: z.string().optional(),
  /** A GitLab internal note, which GitLab shows only to members whose role allows it. */
  internal: z.boolean().optional(),
})
export type ReviewComment = z.infer<typeof ReviewCommentSchema>

export const IssueCommentSchema = z.object({
  id: z.number().int(),
  author: z.string(),
  avatarUrl: z.string().optional(),
  body: z.string(),
  createdAt: z.string(),
  /** When the comment was last edited, which is its creation time until someone edits it. */
  updatedAt: z.string(),
  url: z.string(),
  /** GitHub's `author_association` (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ...), when given. */
  authorAssociation: z.string().optional(),
  /** A GitLab internal note, which GitLab shows only to members whose role allows it. */
  internal: z.boolean().optional(),
})
export type IssueComment = z.infer<typeof IssueCommentSchema>

export const ReviewSummarySchema = IssueCommentSchema.extend({ state: z.string() })

export const CommentsPayloadSchema = z.object({
  fetchedAt: z.string(),
  headSha: z.string(),
  reviewComments: z.array(ReviewCommentSchema),
  issueComments: z.array(IssueCommentSchema),
  reviews: z.array(ReviewSummarySchema).optional(),
  /** Whether the reader has a pending review on GitHub, which then takes no single comment from them. */
  pendingReview: z.boolean().optional(),
})
export type CommentsPayload = z.infer<typeof CommentsPayloadSchema>

/** GitHub rejects a comment body over 65 536 characters, so the tool rejects it first. */
export const COMMENT_BODY_MAX = 65536

const BodySchema = z.string().min(1).max(COMMENT_BODY_MAX)
const ShaSchema = z.string().regex(/^[0-9a-f]{40}$/)

/**
 * The diff the page was showing: the head, and the merge base its diff ran from. The server
 * refuses a write once the pull request moved to another head or another base, so it never lands
 * on code the reader did not see. Either may be absent, from a page of an older tool version.
 */
export const PageDiffShape = { headSha: ShaSchema.optional(), mergeBaseSha: ShaSchema.optional() }

/** What the page sends to `POST /api/prs/:n/comments`. */
export const PostCommentInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('inline'),
    path: z.string().min(1),
    line: z.number().int().positive(),
    side: SideSchema,
    startLine: z.number().int().positive().optional(),
    body: BodySchema,
    /** Set when the comment comes from an attention point, so the sign-off body can name it. */
    pointFingerprint: z.string().min(1).optional(),
    proposalFingerprint: z.string().min(1).max(300).optional(),
    ...PageDiffShape,
  }),
  z.object({
    kind: z.literal('reply'),
    inReplyToId: z.number().int().positive(),
    body: BodySchema,
    ...PageDiffShape,
  }),
  z.object({ kind: z.literal('issue'), body: BodySchema, ...PageDiffShape }),
])
export type PostCommentInput = z.infer<typeof PostCommentInputSchema>

/** The posted comment: a review comment for inline and reply, an issue comment for PR-level. */
export type PostCommentResult =
  | { kind: 'review'; comment: ReviewComment }
  | { kind: 'issue'; comment: IssueComment }

// The proposed-comment block a chat answer can carry. The parser lives in
// static/js/proposed-comment.js so the browser loads the same code without a bundler.
export type { ChatSegment, CommentTargets, ProposedComment } from '../../static/js/proposed-comment.js'
export {
  PROPOSED_BODY_MAX,
  parseProposedComment,
  splitChatAnswer,
  targetsFromFiles,
} from '../../static/js/proposed-comment.js'

export function emptyComments(headSha: string, fetchedAt: string): CommentsPayload {
  return { fetchedAt, headSha, reviewComments: [], issueComments: [] }
}

/** The comments with the ones just posted added, each taking the place of an earlier copy of itself. */
export function withPosted(
  comments: CommentsPayload,
  posted: ReadonlyArray<PostCommentResult>
): CommentsPayload {
  const reviewComments = new Map(comments.reviewComments.map(c => [c.id, c]))
  const issueComments = new Map(comments.issueComments.map(c => [c.id, c]))
  for (const entry of posted) {
    if (entry.kind === 'review') reviewComments.set(entry.comment.id, entry.comment)
    else issueComments.set(entry.comment.id, entry.comment)
  }
  return {
    ...comments,
    reviewComments: [...reviewComments.values()],
    issueComments: [...issueComments.values()],
  }
}

export interface FetchCommentsResult {
  payload: CommentsPayload
  warnings: string[]
}
