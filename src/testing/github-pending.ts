// GitHub's pending review, faked for tests: the GraphQL calls src/github/pending-review.ts makes,
// answered from memory by the rules seen on GitHub (scratch notes of the viewer pull request):
// one pending review per reader, started by the first draft and deleted with the last.

export interface FakeComment {
  id: string
  databaseId: number
  state: 'PENDING' | 'SUBMITTED'
  body: string
  outdated: boolean
  createdAt: string
  lastEditedAt: string | null
  originalCommit: { oid: string } | null
  replyTo: { databaseId: number } | null
}

export interface FakeThread {
  id: string
  path: string
  diffSide: 'LEFT' | 'RIGHT'
  line: number | null
  startLine: number | null
  originalLine: number | null
  originalStartLine: number | null
  subjectType: 'LINE' | 'FILE'
  comments: { nodes: FakeComment[] }
}

export function fakePendingReview(headSha: string) {
  let seq = 0
  const github = {
    headSha,
    review: null as { id: string; databaseId: number; url: string; commit: { oid: string } } | null,
    threads: [] as FakeThread[],
    /** Each GraphQL call's first word after `mutation`/`query`, in order. */
    calls: [] as string[],
  }
  const comment = (body: string, replyTo: number | null = null): FakeComment => {
    seq += 1
    github.review ??= {
      id: `PRR_${seq}`,
      databaseId: 7000 + seq,
      url: `https://github.com/acme/widgets/pull/42#pullrequestreview-${7000 + seq}`,
      commit: { oid: github.headSha },
    }
    return {
      id: `PRRC_${seq}`,
      databaseId: 5000 + seq,
      state: 'PENDING',
      body,
      outdated: false,
      createdAt: '2026-11-23T12:00:00Z',
      lastEditedAt: null,
      originalCommit: { oid: github.headSha },
      replyTo: replyTo === null ? null : { databaseId: replyTo },
    }
  }
  const pendingLeft = () => github.threads.some(t => t.comments.nodes.some(c => c.state === 'PENDING'))
  const drop = (keep: (c: FakeComment) => boolean) => {
    for (const t of github.threads) t.comments.nodes = t.comments.nodes.filter(keep)
    github.threads = github.threads.filter(t => t.comments.nodes.length > 0)
    if (!pendingLeft()) github.review = null
  }

  /** Answers one GraphQL call as GitHub would. */
  async function graphql(query: string, vars: Record<string, string | number>): Promise<unknown> {
    const v = vars as Record<string, string | number | undefined>
    if (query.includes('reviews(states: PENDING')) {
      github.calls.push('read')
      return {
        repository: {
          pullRequest: {
            id: 'PR_42',
            headRefOid: github.headSha,
            reviews: { nodes: github.review === null ? [] : [github.review] },
            reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: github.threads },
          },
        },
      }
    }
    if (query.includes('addPullRequestReviewThreadReply')) {
      github.calls.push('reply')
      const thread = github.threads.find(t => t.id === v['thread'])
      if (thread === undefined) throw new Error('HTTP 404: Could not resolve to a node')
      thread.comments.nodes.push(comment(String(v['body']), thread.comments.nodes[0]!.databaseId))
      return { addPullRequestReviewThreadReply: { comment: { id: 'x' } } }
    }
    if (query.includes('addPullRequestReviewThread')) {
      github.calls.push('add')
      const c = comment(String(v['body']))
      seq += 1
      github.threads.push({
        id: `PRRT_${seq}`,
        path: String(v['path']),
        diffSide: v['side'] === 'LEFT' ? 'LEFT' : 'RIGHT',
        line: Number(v['line']),
        startLine: v['startLine'] === undefined ? Number(v['line']) : Number(v['startLine']),
        originalLine: Number(v['line']),
        originalStartLine: v['startLine'] === undefined ? null : Number(v['startLine']),
        subjectType: 'LINE',
        comments: { nodes: [c] },
      })
      return { addPullRequestReviewThread: { thread: { comments: { nodes: [{ id: c.id }] } } } }
    }
    if (query.includes('updatePullRequestReviewComment')) {
      github.calls.push('edit')
      const c = github.threads.flatMap(t => t.comments.nodes).find(n => n.id === v['id'])
      if (c === undefined) throw new Error('HTTP 404: Could not resolve to a node')
      c.body = String(v['body'])
      c.lastEditedAt = '2026-11-23T13:00:00Z'
      return {}
    }
    if (query.includes('deletePullRequestReviewComment')) {
      github.calls.push('delete')
      if (!github.threads.some(t => t.comments.nodes.some(c => c.id === v['id']))) {
        throw new Error('HTTP 404: Could not resolve to a node')
      }
      drop(c => c.id !== v['id'])
      return {}
    }
    if (query.includes('deletePullRequestReview')) {
      github.calls.push('discard')
      drop(c => c.state !== 'PENDING')
      return {}
    }
    throw new Error(`no fake for ${query.slice(0, 40)}`)
  }

  /** What submitting does to the review: its drafts become comments, under the review's id. */
  const submit = () => {
    for (const t of github.threads) for (const c of t.comments.nodes) c.state = 'SUBMITTED'
    github.review = null
  }

  return { github, graphql, submit }
}
