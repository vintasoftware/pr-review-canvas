import { z } from 'zod'
import type { IssueComment } from '../contract/comments.js'
import { ownCanvasComment } from '../canvas/comment.js'
import type { Repo } from '../contract/review-artifact.js'
import { fetchAllPages, type HostClient } from '../host/client.js'
import { GlNoteSchema, mapGitLabIssueComment } from './comments.js'
import { gitlabProjectApi } from './project.js'

export async function shareGitlabCanvas(
  client: HostClient,
  repo: Repo,
  number: number,
  body: string,
  webBase: string,
  marker?: string
): Promise<IssueComment> {
  const user = z.object({ username: z.string() }).parse(await client.api('user'))
  const base = `${gitlabProjectApi(repo)}/merge_requests/${number}/notes`
  const toComment = (raw: unknown): IssueComment =>
    mapGitLabIssueComment(GlNoteSchema.parse(raw), { webBase, repo, iid: number })
  const comments = (await fetchAllPages(client, base)).map(toComment)
  const existing = ownCanvasComment(comments, user.username, marker)
  const response =
    existing === undefined
      ? await client.post(base, { body })
      : await client.post(`${base}/${existing.id}`, { body }, 'PUT')
  return toComment(response)
}
