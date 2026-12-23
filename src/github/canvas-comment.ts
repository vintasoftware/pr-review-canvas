import { z } from 'zod'
import type { IssueComment } from '../contract/comments.js'
import { ownCanvasComment } from '../canvas/comment.js'
import type { Repo } from '../contract/review-artifact.js'
import { fetchAllPages, type HostClient } from '../host/client.js'
import { mapIssueComment } from './comments.js'

/** The most characters GitHub takes in one comment. */
export const GITHUB_COMMENT_LIMIT = 65_536

export async function shareGithubCanvas(
  client: HostClient,
  repo: Repo,
  number: number,
  body: string,
  marker?: string
): Promise<IssueComment> {
  const user = z.object({ login: z.string() }).parse(await client.api('user'))
  const base = `repos/${repo.owner}/${repo.name}`
  const comments = (await fetchAllPages(client, `${base}/issues/${number}/comments`)).map(mapIssueComment)
  const existing = ownCanvasComment(comments, user.login, marker)
  const response =
    existing === undefined
      ? await client.post(`${base}/issues/${number}/comments`, { body })
      : await client.post(`${base}/issues/comments/${existing.id}`, { body }, 'PATCH')
  return mapIssueComment(response)
}
