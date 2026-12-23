// A review the reviewer is still writing: comments kept on this machine until the review is
// submitted, the way a pending review works on the forge's own page.
import { z } from 'zod'
import { SideSchema } from './review-artifact.js'
import { COMMENT_BODY_MAX, PageDiffShape } from './comments.js'

/**
 * One comment waiting in the pending review. It names a line the way a posted inline comment
 * does, so submitting it needs nothing the page has to look up again.
 */
export const PendingCommentSchema = z.object({
  /** Local id, unique inside one target's state. Never a forge id: nothing was posted yet. */
  id: z.string().min(1),
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: SideSchema,
  /** The first line of a multi-line comment, absent when it covers one line. */
  startLine: z.number().int().positive().optional(),
  body: z.string().min(1).max(COMMENT_BODY_MAX),
  /**
   * The comment this draft answers, when it is a reply. Only the viewer writes one: its drafts are
   * GitHub's own pending review, which holds replies (src/github/pending-review.ts).
   */
  inReplyTo: z.number().int().positive().optional(),
  /** Set when the comment came from an attention point, so the point can be marked posted. */
  pointFingerprint: z.string().min(1).optional(),
  /** Identity of the chat proposal, preserved when its draft is edited. */
  proposalFingerprint: z.string().min(1).max(300).optional(),
  /**
   * Set on a change request from a tour's plan: the decision it is about, and the plan's own words for
   * it, which stay when the reviewer edits the draft, so filing a plan again knows what it asked.
   */
  tour: z.object({ key: z.string().min(1), asked: z.string() }).optional(),
  /** The commit the reviewer was reading when they wrote it. */
  headSha: z.string(),
  /**
   * The merge base that commit's diff ran from. Absent in drafts of older tool versions, which
   * read as written on the pull request's current base.
   */
  mergeBaseSha: z.string().optional(),
  /**
   * Set when the reviewer moved a draft of an earlier diff into the review's summary: its file
   * changed, so its line may name other code. It goes out as text in the review body instead.
   */
  inSummary: z.literal(true).optional(),
  /** Receipt scope after submission, for recovering comment links on refresh. */
  reviewId: z.number().int().optional(),
  createdAt: z.string(),
  /** Creation time until the reviewer edits the draft. */
  updatedAt: z.string(),
})
export type PendingComment = z.infer<typeof PendingCommentSchema>

/** What the page sends to `POST /api/prs/:n/pending`. */
export const AddPendingInputSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: SideSchema,
  startLine: z.number().int().positive().optional(),
  body: z.string().min(1).max(COMMENT_BODY_MAX),
  pointFingerprint: z.string().min(1).optional(),
  proposalFingerprint: z.string().min(1).max(300).optional(),
  ...PageDiffShape,
})
export type AddPendingInput = z.infer<typeof AddPendingInputSchema>

/** What the viewer's page sends to `POST /api/prs/:n/pending` for a reply to a thread. */
export const AddPendingReplyInputSchema = z.object({
  inReplyTo: z.number().int().positive(),
  body: z.string().min(1).max(COMMENT_BODY_MAX),
})
export type AddPendingReplyInput = z.infer<typeof AddPendingReplyInputSchema>

/** What the page sends to `PATCH /api/prs/:n/pending/:id`. `inSummary` moves the draft there. */
export const EditPendingInputSchema = z.object({
  body: z.string().min(1).max(COMMENT_BODY_MAX),
  inSummary: z.literal(true).optional(),
})
export type EditPendingInput = z.infer<typeof EditPendingInputSchema>
