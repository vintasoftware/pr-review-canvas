// `pr-review tour finish`: file the plan a reader confirmed on the page. The author's is the
// re-implementation prompt, which `/pr-tour-apply` carries out; a reviewer's is a review suggestion,
// and their change requests join their pending review, which stays theirs to send.
import path from 'node:path'
import { type TourPlan, TourPlanSchema } from '../contract/tour.js'
import { PublishError } from '../review/publish.js'
import { createPrLoader } from '../server/bundle.js'
import type { AppContext } from '../server/context.js'
import { readJson, readText, writeJsonAtomic, writeTextAtomic } from '../store/atomic-json.js'

export interface TourFinishResult {
  status: 'filed'
  mode: TourPlan['mode']
  planPath: string
  changes: number
  /** A reviewer's change requests of this plan, now in their pending review; one sent before is not. */
  queued: number
  /** Drafts of an earlier plan that the reviewer edited since: they were left as they are. */
  edited: number
  /** Set when none were queued because the pull request moved on: a line there is another line now. */
  outdated?: true
}

/**
 * The plan out of a file: the document alone, or as the artifact tools save one, a line of JSON
 * with the document under `data`.
 */
export async function readPlanFile(file: string): Promise<TourPlan> {
  const text = await readText(file)
  if (text === null)
    throw new PublishError('NOT_FOUND', `${file} does not exist`, 'save the plan document to a file first')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new PublishError(
      'BAD_REQUEST',
      `${file} is not one JSON document`,
      'save the plan document as it is'
    )
  }
  const wrapped = (raw as { data?: unknown } | null)?.data
  const plan = TourPlanSchema.safeParse(wrapped ?? raw)
  if (!plan.success) {
    const issue = plan.error.issues[0]
    throw new PublishError(
      'BAD_REQUEST',
      `${file} is not a tour's plan: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`,
      "read the reader's `plan` document again"
    )
  }
  return plan.data
}

const planFile = (ctx: AppContext, headSha: string): string =>
  path.join(ctx.tours.tourDir(headSha), 'plan.json')

export function readPlan(ctx: AppContext, headSha: string): Promise<TourPlan | null> {
  return readJson(planFile(ctx, headSha), TourPlanSchema)
}

export async function finishTour(ctx: AppContext, plan: TourPlan): Promise<TourFinishResult> {
  const repo = `${ctx.config.repo.owner}/${ctx.config.repo.name}`
  if (plan.repo.toLowerCase() !== repo.toLowerCase()) {
    throw new PublishError(
      'CANVAS_REPO_MISMATCH',
      `the plan is for ${plan.repo}, and this clone is ${repo}`,
      `run it in a clone of ${plan.repo}`
    )
  }
  const dir = ctx.tours.tourDir(plan.headSha)
  const planPath = path.join(dir, 'plan.md')
  await writeTextAtomic(planPath, `${plan.text}\n`)
  await writeJsonAtomic(planFile(ctx, plan.headSha), plan)
  await ctx.tours.recordPlan(plan.headSha, plan.number, plan.at)
  const result: TourFinishResult = {
    status: 'filed',
    mode: plan.mode,
    planPath,
    changes: plan.changes.length,
    queued: 0,
    edited: 0,
  }
  if (plan.mode === 'author' || plan.number === null) return result
  const head = await createPrLoader(ctx).currentTarget(plan.number)
  if (head.headSha !== plan.headSha) return { ...result, outdated: true }
  const { pending } = await ctx.state.setTourDrafts(
    plan.number,
    plan.changes.map(({ key, path: file, line, comment }) => ({
      path: file,
      line,
      side: 'new',
      body: comment,
      tourKey: key,
    })),
    { headSha: plan.headSha, mergeBaseSha: plan.mergeBaseSha }
  )
  const ours = pending.filter(p => p.tourKey !== undefined)
  const edited = ours.filter(p => p.updatedAt !== p.createdAt).length
  return { ...result, queued: ours.length - edited, edited }
}
