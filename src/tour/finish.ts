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
  /** A reviewer's change requests added to their pending review by this run. */
  queued: number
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
  const result: TourFinishResult = {
    status: 'filed',
    mode: plan.mode,
    planPath,
    changes: plan.changes.length,
    queued: 0,
  }
  if (plan.mode === 'author' || plan.number === null || plan.changes.length === 0) return result
  const head = await createPrLoader(ctx).currentTarget(plan.number)
  if (head.headSha !== plan.headSha) return { ...result, outdated: true }
  return { ...result, queued: await queueChanges(ctx, plan.number, plan) }
}

/** Each change request on its decision's line, once however often the tour is finished. */
async function queueChanges(ctx: AppContext, number: number, plan: TourPlan): Promise<number> {
  const queued = new Set((await ctx.state.read(number)).pending.map(p => p.proposalFingerprint))
  const diff = { headSha: plan.headSha, mergeBaseSha: plan.mergeBaseSha }
  let added = 0
  for (const change of plan.changes) {
    const proposalFingerprint = `tour:${change.key}`
    if (queued.has(proposalFingerprint)) continue
    await ctx.state.addPending(
      number,
      {
        path: change.path,
        line: change.line,
        side: 'new',
        body: change.comment,
        proposalFingerprint,
        ...diff,
      },
      diff
    )
    added += 1
  }
  return added
}
