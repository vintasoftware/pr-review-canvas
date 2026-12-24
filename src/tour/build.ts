// `pr-review tour build`: read the model and the scene files, validate them against context.json,
// store the tour, and write the page the pr-tour skill publishes as an artifact. An invalid tour is
// never stored. Nothing leaves this machine here: the agent publishes, with its own artifact tools.
import path from 'node:path'
import type { Generator } from '../contract/review-artifact.js'
import {
  type TourArtifact,
  type TourContext,
  TourContextSchema,
  type TourModel,
  type TourValidationReport,
} from '../contract/tour.js'
import { UNCOMMITTED_STATE } from '../git/local-target.js'
import { currentHead, parseModelText, PublishError, recordAttempt } from '../review/publish.js'
import type { AppContext } from '../server/context.js'
import { readJson, readText } from '../store/atomic-json.js'
import type { TourPage } from '../store/tour-store.js'
import { canvasUrl } from './canvas.js'
import { type PageBuild, writeTourPage } from './page.js'
import { tourReview } from './review.js'
import { type TourValidationInput, type TourValidationResult, validateTourModel } from './validate.js'

export interface TourBuildOptions {
  agent: string
  model?: string | undefined
  harness: Generator['harness']
  allowStale: boolean
}

export interface TourBuildResult extends PageBuild {
  status: 'built'
  headSha: string
  attempts: number
  /** The artifact to update in place; null when this review's tour has none yet. */
  page: Pick<TourPage, 'url' | 'headSha'> | null
}

/** The report of a tour that does not validate. The CLI prints one line per error and exits 5. */
export class TourInvalidError extends Error {
  readonly report: TourValidationReport
  readonly attempts: number

  constructor(report: TourValidationReport, attempts: number) {
    super(`tour-model.json has ${report.errors.length} problem${report.errors.length === 1 ? '' : 's'}`)
    this.name = 'TourInvalidError'
    this.report = report
    this.attempts = attempts
  }
}

export async function readTourContext(tourDir: string): Promise<TourContext> {
  const context = await readJson(path.join(tourDir, 'context.json'), TourContextSchema)
  if (context === null) {
    throw new PublishError(
      'NOT_FOUND',
      `${tourDir} has no context.json`,
      'run `pr-review tour prepare` first'
    )
  }
  return context
}

/** The model as written, with each landmark's scene and micro-world read from the scenes dir. */
export async function readTourModel(
  context: TourContext,
  file = context.paths.model
): Promise<ReturnType<typeof parseModelText>> {
  const text = await readText(file)
  if (text === null) {
    throw new PublishError(
      'NOT_FOUND',
      `${file} does not exist`,
      'write the tour model there and build again'
    )
  }
  const parsed = parseModelText(text, path.basename(file))
  if ('error' in parsed) return parsed
  await attachScenes(parsed.raw, context.scenesDir)
  return parsed
}

/** Fills `scene` and `micro` from `<scenes>/<id>.scene.html` and `<id>.micro.html` where the model left them out. */
async function attachScenes(raw: unknown, scenesDir: string): Promise<void> {
  const landmarks = (raw as { landmarks?: unknown })?.landmarks
  if (!Array.isArray(landmarks)) return
  for (const landmark of landmarks) {
    const l = landmark as { id?: unknown; scene?: unknown; micro?: unknown }
    if (typeof l.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(l.id)) continue
    for (const [field, suffix] of [
      ['scene', 'scene'],
      ['micro', 'micro'],
    ] as const) {
      if (l[field] !== undefined && l[field] !== null) continue
      const text = await readText(path.join(scenesDir, `${l.id}.${suffix}.html`))
      if (text !== null) l[field] = text
    }
  }
}

/** Each file's patch as prepared, by key, without the `### hunk` labels; empty when none is on disk. */
export async function readPatches(
  context: Pick<TourContext, 'files' | 'paths'>
): Promise<Record<string, string>> {
  const patches: Record<string, string> = {}
  for (const file of context.files) {
    const labeled = await readText(path.join(context.paths.patches, `${file.key}.diff`))
    if (labeled === null) continue
    patches[file.key] = labeled
      .split('\n')
      .filter(line => !line.startsWith('### hunk '))
      .join('\n')
  }
  return patches
}

export async function tourValidationInput(context: TourContext): Promise<TourValidationInput> {
  return {
    files: context.files,
    patches: await readPatches(context),
    caps: context.caps,
    budget: context.budget,
    categories: context.categories,
    stateRequired: context.stateRequired,
    options: context.options,
  }
}

/** The model as written, read and validated; `output` is null when it does not pass. */
export async function checkTour(context: TourContext, file?: string): Promise<TourValidationResult> {
  const model = await readTourModel(context, file)
  return 'error' in model
    ? {
        ok: false,
        errors: [{ code: 'SCHEMA', where: '(root)', message: model.error.message }],
        output: null,
      }
    : validateTourModel(model.raw, await tourValidationInput(context))
}

/** The stored tour: the prepared context and the validated model, with when and by whom. */
export function tourArtifactOf(
  context: TourContext,
  model: TourModel,
  rest: Pick<TourArtifact, 'generatedAt' | 'generator'>
): TourArtifact {
  return {
    version: 1,
    pr: context.pr,
    repo: context.repo,
    headSha: context.headSha,
    mergeBaseSha: context.mergeBaseSha,
    blastRadius: context.blastRadius,
    budget: context.budget,
    guide: context.guide.path,
    background: model.background,
    landmarks: model.landmarks,
    decisions: model.decisions,
    quiz: model.quiz,
    notToured: model.notToured,
    ...rest,
  }
}

export async function buildTour(
  ctx: AppContext,
  tourDir: string,
  opts: TourBuildOptions
): Promise<TourBuildResult> {
  const context = await readTourContext(tourDir)
  const storedDir = ctx.tours.tourDir(context.headSha)
  if (path.resolve(tourDir) !== storedDir) {
    throw new PublishError(
      'CANVAS_ELSEWHERE',
      `${tourDir} is not the tour dir of ${context.headSha.slice(0, 7)} in ${ctx.config.dataDir}; building would write ${storedDir}`,
      'build the tourDir prepare printed, with the --data-dir prepare used or none'
    )
  }
  if (!opts.allowStale) {
    const head = await currentHead(ctx, context)
    if (head.moved) {
      throw new PublishError(
        'CANVAS_STALE',
        `the target moved to ${head.headSha.slice(0, 7)} while this tour was prepared for ${context.headSha.slice(0, 7)}`,
        'run `pr-review tour prepare` again, or pass --allow-stale to build it for the old commit'
      )
    }
  }
  const result = await checkTour(context)
  const now = ctx.now().toISOString()
  const attempts = await recordAttempt(path.join(tourDir, 'tour.log'), now, result)
  if (result.output === null) throw new TourInvalidError({ ok: false, errors: result.errors }, attempts)
  const generator: Generator = { agent: opts.agent, harness: opts.harness, attempts }
  if (opts.model !== undefined) generator.model = opts.model
  const artifact = tourArtifactOf(context, result.output, { generatedAt: now, generator })
  const worktree = context.target.kind === 'local' && context.pr.state === UNCOMMITTED_STATE
  const { review, page } = await tourReview(ctx, context.target, context.pr)
  await ctx.tours.write(artifact, review)
  if (worktree) await ctx.git.anchorCommit(context.headSha)
  const canvas = canvasUrl(ctx, context.target)
  const built = await writeTourPage(ctx.config.host, tourDir, context, artifact, page?.files ?? {}, canvas)
  return {
    status: 'built',
    headSha: context.headSha,
    attempts,
    page: page === null ? null : { url: page.url, headSha: page.headSha },
    ...built,
  }
}
