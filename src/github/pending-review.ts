// The reviewer's pending review on GitHub: the drafts GitHub keeps for them, which no one else sees
// and which notify no one until the review is submitted. A person has at most one per pull
// request, whether they started it here or on GitHub's own page, and while it exists GitHub refuses
// them a single comment or a new review. The viewer keeps its drafts here.
import { z } from 'zod'
import type { PendingComment } from '../contract/pending.js'
import type { ReviewEvent } from '../contract/reviews.js'
import type { Repo, Side } from '../contract/review-artifact.js'
import type { PostedReview } from '../host/host.js'
import type { HostClient } from '../host/client.js'
import { GhReviewSchema, postReview, withComments } from './post-review.js'
import { ghSide } from './post-comment.js'

const CommitSchema = z.object({ oid: z.string() }).nullable()
const LineSchema = z.number().int().positive().nullable()

const PendingPageSchema = z.object({
  repository: z.object({
    pullRequest: z.object({
      id: z.string(),
      headRefOid: z.string(),
      reviews: z.object({
        nodes: z.array(z.object({ id: z.string(), databaseId: z.number().int(), commit: CommitSchema })),
      }),
      reviewThreads: z.object({
        pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        nodes: z.array(
          z.object({
            id: z.string(),
            path: z.string(),
            diffSide: z.enum(['LEFT', 'RIGHT']),
            line: LineSchema,
            startLine: LineSchema,
            originalLine: LineSchema,
            originalStartLine: LineSchema,
            subjectType: z.string(),
            comments: z.object({
              nodes: z.array(
                z.object({
                  id: z.string(),
                  databaseId: z.number().int(),
                  state: z.string(),
                  body: z.string(),
                  outdated: z.boolean(),
                  createdAt: z.string(),
                  lastEditedAt: z.string().nullable(),
                  originalCommit: CommitSchema,
                  replyTo: z.object({ databaseId: z.number().int() }).nullable(),
                })
              ),
            }),
          })
        ),
      }),
    }),
  }),
})

// Only the reader's own pending review is visible to them, so `first: 1` finds theirs. Its drafts
// are read through the threads, which name the side a comment does not.
const PENDING_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
      headRefOid
      reviews(states: PENDING, first: 1) { nodes { id databaseId commit { oid } } }
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id path diffSide line startLine originalLine originalStartLine subjectType
          comments(first: 100) {
            nodes { id databaseId state body outdated createdAt lastEditedAt originalCommit { oid } replyTo { databaseId } }
          }
        }
      }
    }
  }
}`

export interface PendingReview {
  /** The pull request's node id, which a new draft names. */
  prId: string
  /** The reader's pending review, or null when they have none. */
  review: { id: string; databaseId: number; commitSha: string | null } | null
  /** Its drafts on a line, as the page draws them. */
  drafts: PendingComment[]
  /** Each draft's REST id, by its node id: a submitted draft keeps it as the comment's id. */
  restIds: Map<string, number>
  /** Its drafts on a whole file, which the page cannot draw. They go out with the review. */
  fileDrafts: number
  /** Each review comment's thread, by the comment's REST id, for a reply to name. */
  threadOf: Map<number, string>
}

/**
 * The reader's pending review on the pull request. A draft on the head's diff names the head and
 * `mergeBaseSha`. GitHub keeps a draft whose line changed on the commit it was written on; it names
 * that commit and no merge base the page could match, so the page lists it as written on an
 * earlier diff.
 */
export async function readPendingReview(
  gh: HostClient,
  repo: Repo,
  number: number,
  mergeBaseSha: string
): Promise<PendingReview> {
  const out: PendingReview = {
    prId: '',
    review: null,
    drafts: [],
    restIds: new Map(),
    fileDrafts: 0,
    threadOf: new Map(),
  }
  let after: string | null = null
  for (;;) {
    const vars: Record<string, string | number> = {
      owner: repo.owner,
      name: repo.name,
      number,
      ...(after === null ? {} : { after }),
    }
    const pr = PendingPageSchema.parse(await gh.graphql(PENDING_QUERY, vars)).repository.pullRequest
    const review = pr.reviews.nodes[0]
    out.prId = pr.id
    out.review =
      review === undefined
        ? null
        : { id: review.id, databaseId: review.databaseId, commitSha: review.commit?.oid ?? null }
    for (const t of pr.reviewThreads.nodes) {
      for (const c of t.comments.nodes) {
        out.threadOf.set(c.databaseId, t.id)
        if (c.state !== 'PENDING') continue
        const current = !c.outdated && t.line !== null
        const line = current ? t.line : t.originalLine
        if (t.subjectType === 'FILE' || line === null) {
          out.fileDrafts += 1
          continue
        }
        const start = current ? t.startLine : t.originalStartLine
        out.restIds.set(c.id, c.databaseId)
        out.drafts.push({
          id: c.id,
          path: t.path,
          line,
          side: t.diffSide === 'LEFT' ? 'old' : 'new',
          ...(start !== null && start !== line ? { startLine: start } : {}),
          body: c.body,
          ...(c.replyTo === null ? {} : { inReplyTo: c.replyTo.databaseId }),
          headSha: current ? pr.headRefOid : (c.originalCommit?.oid ?? ''),
          // An empty merge base matches no diff, even when GitHub kept the head's own commit.
          mergeBaseSha: current ? mergeBaseSha : '',
          createdAt: c.createdAt,
          updatedAt: c.lastEditedAt ?? c.createdAt,
        })
      }
    }
    const page = pr.reviewThreads.pageInfo
    if (!page.hasNextPage || page.endCursor === null) return out
    after = page.endCursor
  }
}

const AddedSchema = z.object({
  addPullRequestReviewThread: z
    .object({
      thread: z.object({ comments: z.object({ nodes: z.array(z.object({ id: z.string() })) }) }).nullable(),
    })
    .nullable(),
})

const ADD_THREAD = `mutation($pr: ID!, $path: String!, $body: String!, $line: Int!, $side: DiffSide!, $startLine: Int, $startSide: DiffSide) {
  addPullRequestReviewThread(input: { pullRequestId: $pr, path: $path, body: $body, line: $line, side: $side, startLine: $startLine, startSide: $startSide }) {
    thread { comments(first: 1) { nodes { id } } }
  }
}`

/**
 * Adds a draft on a line to the reader's pending review, which GitHub starts when there is none,
 * and answers its id. A range is sent only when it covers more than the anchor line, as a posted
 * comment's is. GitHub answers a draft it could not place with no thread and no error.
 */
export async function addDraft(
  gh: HostClient,
  prId: string,
  draft: { path: string; line: number; side: Side; startLine?: number | undefined; body: string }
): Promise<string> {
  const side = ghSide(draft.side)
  const range =
    draft.startLine !== undefined && draft.startLine !== draft.line
      ? { startLine: draft.startLine, startSide: side }
      : {}
  const vars = { pr: prId, path: draft.path, body: draft.body, line: draft.line, side, ...range }
  const added = AddedSchema.parse(await gh.graphql(ADD_THREAD, vars))
  const id = added.addPullRequestReviewThread?.thread?.comments.nodes[0]?.id
  if (id === undefined) throw new Error('HTTP 422: GitHub did not add the comment to your review')
  return id
}

/** Adds a reply to the thread `threadId` to the reader's pending review. */
export async function addDraftReply(gh: HostClient, threadId: string, body: string): Promise<void> {
  await gh.graphql(
    `mutation($thread: ID!, $body: String!) {
      addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) { comment { id } }
    }`,
    { thread: threadId, body }
  )
}

export async function editDraft(gh: HostClient, id: string, body: string): Promise<void> {
  await gh.graphql(
    `mutation($id: ID!, $body: String!) {
      updatePullRequestReviewComment(input: { pullRequestReviewCommentId: $id, body: $body }) { pullRequestReviewComment { id } }
    }`,
    { id, body }
  )
}

/** Deletes one draft. GitHub deletes the pending review with its last draft. */
export async function deleteDraft(gh: HostClient, id: string): Promise<void> {
  await gh.graphql(
    `mutation($id: ID!) { deletePullRequestReviewComment(input: { id: $id }) { clientMutationId } }`,
    { id }
  )
}

/** Discards the pending review with every draft in it. */
export async function discardReview(gh: HostClient, reviewId: string): Promise<void> {
  await gh.graphql(
    `mutation($id: ID!) { deletePullRequestReview(input: { pullRequestReviewId: $id }) { clientMutationId } }`,
    { id: reviewId }
  )
}

/** The verdict that refused to land after the drafts went out, so a retry posts only the verdict. */
export class VerdictNotPosted extends Error {}

/**
 * Submits the reader's review. With no pending review, it is a new review of `headSha`. Submitting
 * a pending review keeps the commit it was started on, while GitHub's own page puts a verdict on
 * the head; so a verdict on a review started before the last push goes out in two reviews: the
 * drafts as a comment, as GitHub holds them, then the verdict and body on the head. Nothing is
 * deleted on the way. When the second fails, `VerdictNotPosted` says the drafts are out.
 */
export async function submitReview(
  gh: HostClient,
  repo: Repo,
  number: number,
  headSha: string,
  pending: Pick<PendingReview, 'review'>,
  input: { event: ReviewEvent; body: string }
): Promise<{ review: PostedReview; drafts: PostedReview | null }> {
  if (pending.review === null)
    return { review: await postReview(gh, repo, number, headSha, input), drafts: null }
  const submit = async (event: ReviewEvent, body: string) => {
    const raw = await gh.post(
      `repos/${repo.owner}/${repo.name}/pulls/${number}/reviews/${pending.review!.databaseId}/events`,
      { event, body }
    )
    return withComments(gh, repo, number, GhReviewSchema.parse(raw), true)
  }
  if (input.event === 'COMMENT' || pending.review.commitSha === headSha) {
    return { review: await submit(input.event, input.body), drafts: null }
  }
  const drafts = await submit('COMMENT', '')
  try {
    return { review: await postReview(gh, repo, number, headSha, input), drafts }
  } catch (err) {
    throw new VerdictNotPosted(err instanceof Error ? err.message : String(err), { cause: err })
  }
}
