// @vitest-environment node
// The reader's pending review on GitHub: what the page reads of it, and how it goes out.
import { createFakeGh, ghPost, ghPostError, TEST_REPO } from '../testing/fakes.js'
import { fakePendingReview } from '../testing/github-pending.js'
import { BASE_SHA, HEAD_SHA } from '../testing/synthetic.js'
import { HostCliError } from '../host/client.js'
import {
  addDraft,
  addDraftReply,
  readPendingReview,
  submitReview,
  VerdictNotPosted,
} from './pending-review.js'

const OLD = 'c'.repeat(40)
const EVENTS = (id: number) => `repos/acme/widgets/pulls/42/reviews/${id}/events`
const REVIEWS = 'repos/acme/widgets/pulls/42/reviews'
const answer = (id: number, state = 'COMMENTED') => ({ id, state, html_url: `https://github.com/r/${id}` })

function github(postRoutes: Parameters<typeof createFakeGh>[0] = {}) {
  const fake = fakePendingReview(HEAD_SHA)
  const gh = { ...createFakeGh(postRoutes), graphql: fake.graphql }
  return { gh, fake: fake.github }
}

describe('readPendingReview', () => {
  it('reads drafts on a line, a range, the old side, and replies, as the page draws them', async () => {
    const { gh, fake } = github()
    expect(await readPendingReview(gh, TEST_REPO, 42, BASE_SHA)).toMatchObject({ review: null, drafts: [] })
    await addDraft(gh, 'PR_42', { path: 'a.ts', line: 4, startLine: 2, side: 'new', body: 'range' })
    await addDraft(gh, 'PR_42', { path: 'README.md', line: 7, side: 'old', body: 'left' })
    await addDraftReply(gh, fake.threads[0]!.id, 'reply')
    const read = await readPendingReview(gh, TEST_REPO, 42, BASE_SHA)
    expect(read.review).toMatchObject({ databaseId: fake.review!.databaseId, commitSha: HEAD_SHA })
    expect(read.drafts).toMatchObject([
      {
        path: 'a.ts',
        line: 4,
        startLine: 2,
        side: 'new',
        body: 'range',
        headSha: HEAD_SHA,
        mergeBaseSha: BASE_SHA,
      },
      // A reply is read in its thread, on the thread's lines.
      { path: 'a.ts', line: 4, body: 'reply', inReplyTo: fake.threads[0]!.comments.nodes[0]!.databaseId },
      { path: 'README.md', line: 7, side: 'old', body: 'left' },
    ])
    // A one-line draft names no range; GitHub reads its start as its line.
    expect(read.drafts[2]).not.toHaveProperty('startLine')
    expect(read.threadOf.get(fake.threads[1]!.comments.nodes[0]!.databaseId)).toBe(fake.threads[1]!.id)
    expect(read.restIds.get(read.drafts[0]!.id)).toBe(fake.threads[0]!.comments.nodes[0]!.databaseId)
  })

  it('keeps an outdated draft on its own commit, matching no diff, and counts drafts on a whole file', async () => {
    const { gh, fake } = github()
    await addDraft(gh, 'PR_42', { path: 'a.ts', line: 9, side: 'new', body: 'gone' })
    const thread = fake.threads[0]!
    Object.assign(thread, { line: null, startLine: null })
    // GitHub keeps a changed line's draft on the last commit that still had it, here the head's.
    Object.assign(thread.comments.nodes[0]!, { outdated: true })
    fake.threads.push({ ...thread, id: 'PRRT_file', subjectType: 'FILE', line: 1 })
    const read = await readPendingReview(gh, TEST_REPO, 42, BASE_SHA)
    expect(read.drafts).toEqual([expect.objectContaining({ line: 9, headSha: HEAD_SHA, mergeBaseSha: '' })])
    expect(read.fileDrafts).toBe(1)
  })
})

describe('addDraft', () => {
  it('says so when GitHub places no thread, which it answers without an error', async () => {
    const gh = {
      ...createFakeGh(),
      graphql: () => Promise.resolve({ addPullRequestReviewThread: { thread: null } }),
    }
    await expect(addDraft(gh, 'PR_42', { path: 'x', line: 1, side: 'new', body: 'b' })).rejects.toThrow(
      /did not add the comment/
    )
  })
})

describe('submitReview', () => {
  const comments = { routes: { [`${REVIEWS}/7001/comments`]: { kind: 'json' as const, body: [] } } }

  it('posts a new review of the head when there is no pending review', async () => {
    const { gh } = github({ postRoutes: { [REVIEWS]: ghPost(() => answer(9)) } })
    const sent = await submitReview(
      gh,
      TEST_REPO,
      42,
      HEAD_SHA,
      { review: null },
      { event: 'APPROVE', body: 'ok' }
    )
    expect(sent).toMatchObject({ review: { id: 9 }, drafts: null })
    expect(gh.calls.at(-1)?.body).toEqual({ event: 'APPROVE', body: 'ok', commit_id: HEAD_SHA })
  })

  it('submits the pending review itself for a comment, or for a verdict on the commit it began on', async () => {
    const { gh } = github({ ...comments, postRoutes: { [EVENTS(7001)]: ghPost(() => answer(7001)) } })
    const review = { id: 'PRR_1', databaseId: 7001, commitSha: OLD }
    await submitReview(gh, TEST_REPO, 42, HEAD_SHA, { review }, { event: 'COMMENT', body: 'c' })
    await submitReview(gh, TEST_REPO, 42, OLD, { review }, { event: 'APPROVE', body: 'a' })
    expect(gh.calls.filter(c => c.kind === 'post').map(c => c.body)).toEqual([
      { event: 'COMMENT', body: 'c' },
      { event: 'APPROVE', body: 'a' },
    ])
  })

  it('puts a verdict on the head in a second review when the pending one began before a push', async () => {
    const { gh } = github({
      ...comments,
      postRoutes: {
        [EVENTS(7001)]: ghPost(() => answer(7001)),
        [REVIEWS]: ghPost(() => answer(7002, 'APPROVED')),
      },
    })
    const review = { id: 'PRR_1', databaseId: 7001, commitSha: OLD }
    const sent = await submitReview(gh, TEST_REPO, 42, HEAD_SHA, { review }, { event: 'APPROVE', body: 'a' })
    expect(sent).toMatchObject({ drafts: { id: 7001 }, review: { id: 7002, state: 'APPROVED' } })
    expect(gh.calls.filter(c => c.kind === 'post').map(c => c.body)).toEqual([
      { event: 'COMMENT', body: '' },
      { event: 'APPROVE', body: 'a', commit_id: HEAD_SHA },
    ])
  })

  it('says the drafts are out when only the verdict fails', async () => {
    const { gh } = github({
      ...comments,
      postRoutes: {
        [EVENTS(7001)]: ghPost(() => answer(7001)),
        [REVIEWS]: ghPostError(new HostCliError('gh', REVIEWS, 'HTTP 502: Bad Gateway', 1)),
      },
    })
    const review = { id: 'PRR_1', databaseId: 7001, commitSha: OLD }
    const failed = submitReview(gh, TEST_REPO, 42, HEAD_SHA, { review }, { event: 'APPROVE', body: 'a' })
    await expect(failed).rejects.toBeInstanceOf(VerdictNotPosted)
  })
})
