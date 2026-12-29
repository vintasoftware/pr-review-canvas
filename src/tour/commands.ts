// `pr-review tour <step>`: the tour's own steps, which the pr-tour skills run. Each prints one JSON
// line. Publishing the page and talking to its reader are the agent's, with its artifact tools.
import path from 'node:path'
import { parseArgs } from 'node:util'
import {
  type CliIo,
  EXIT,
  parsePrepareTarget,
  type PrepareFlags,
  PREPARE_OPTIONS,
  printJson,
  UsageError,
} from '../commands.js'
import { HARNESSES } from '../contract/review-artifact.js'
import { budgetLimits, formatTourError } from '../contract/tour.js'
import { resolveTargetPr } from '../review/prepare.js'
import type { AppContext } from '../server/context.js'
import { buildTour, checkTour, readTourContext } from './build.js'
import { finishTour, readPlan, readPlanFile } from './finish.js'
import { renderGallery } from './gallery.js'
import { HunkNotFound, tourChunk } from './hunk.js'
import { linkTour, tourSharingOn } from './link.js'
import {
  TOUR_BUILD_OPTIONS,
  TOUR_LINK_OPTIONS,
  TOUR_PREVIEW_OPTIONS,
  TOUR_VALIDATE_OPTIONS,
} from './named-dir.js'
import { prepareTour } from './prepare.js'
import { headlessScreenshot, LandmarkNotFound, previewPicture, previewTour } from './preview.js'
import { tourReview } from './review.js'

type Step = (ctx: AppContext, argv: string[], io: CliIo) => Promise<number>

const STEPS: Record<string, Step> = {
  prepare: runTourPrepare,
  validate: runTourValidate,
  preview: runTourPreview,
  build: runTourBuild,
  link: runTourLink,
  status: runTourStatus,
  finish: runTourFinish,
  plan: runTourPlan,
  gallery: runTourGallery,
  hunk: runTourHunk,
}
export const TOUR_STEPS = Object.keys(STEPS)

export async function runTour(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const [step = '', ...rest] = argv
  const run = Object.hasOwn(STEPS, step) ? STEPS[step] : undefined
  if (run === undefined) {
    throw new UsageError(`tour takes a step: pr-review tour <${TOUR_STEPS.join('|')}> …`)
  }
  return run(ctx, rest, io)
}

/** The one positional a step takes, or a usage error saying which. */
function only(positionals: string[], usage: string): string {
  const [value] = positionals
  if (value === undefined || positionals.length > 1) throw new UsageError(`usage: pr-review tour ${usage}`)
  return value
}

async function runTourPrepare(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({ args: argv, options: PREPARE_OPTIONS, strict: true })
  printJson(
    io,
    await prepareTour(ctx, parsePrepareTarget(values), {
      force: values.force === true,
      log: phase => io.stderr(phase),
    })
  )
  return EXIT.ok
}

/** `tour validate <tour-model.json> --tour <dir> [--human]`: the report as one JSON line, or as lines. */
async function runTourValidate(_ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: TOUR_VALIDATE_OPTIONS,
    allowPositionals: true,
    strict: true,
  })
  const usage = 'validate <tour-model.json> --tour <dir> [--human]'
  const file = only(positionals, usage)
  if (values.tour === undefined) throw new UsageError(`usage: pr-review tour ${usage}`)
  const context = await readTourContext(path.resolve(values.tour))
  const report = await checkTour(context, path.resolve(file))
  if (values.human !== true) {
    printJson(io, { ok: report.ok, errors: report.errors })
  } else if (report.output === null) {
    for (const e of report.errors) io.stdout(formatTourError(e))
  } else {
    const { landmarks, decisions, quiz } = report.output
    const b = context.budget
    // The state landmark is never counted against the budget, so it is named apart.
    const counted = landmarks.filter(l => l.state !== true)
    const whys = counted.filter(l => l.stage === 'why').length
    const limits = budgetLimits(b, landmarks.length, whys)
    const state = counted.length < landmarks.length ? ' and the state landmark' : ''
    io.stdout(
      `ok: ${path.basename(file)} passes: ${whys} why landmarks (budget ${b.why}, ceiling ${b.whyMax})${state}, ${decisions.length} decisions (budget ${limits.decisions}), ${quiz.length} questions (budget ${limits.quiz})`
    )
  }
  return report.ok ? EXIT.ok : EXIT.invalid
}

/**
 * `tour preview <dir> [--landmark <id> | --picture <id>]`: screenshots of the tour as written, before it
 * is built, or of one landmark's picture alone, before the rest is written.
 */
async function runTourPreview(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: TOUR_PREVIEW_OPTIONS,
    allowPositionals: true,
    strict: true,
  })
  const usage = 'preview <dir> [--landmark <id> | --picture <id>]'
  const tourDir = path.resolve(only(positionals, usage))
  const { landmark, picture } = values
  if (landmark !== undefined && picture !== undefined) throw new UsageError(`usage: pr-review tour ${usage}`)
  const deps = { env: process.env, platform: process.platform, screenshot: headlessScreenshot }
  try {
    printJson(
      io,
      picture === undefined
        ? await previewTour(ctx.config.host, tourDir, deps, { landmark })
        : await previewPicture(tourDir, picture, deps)
    )
  } catch (err) {
    if (err instanceof LandmarkNotFound) throw new UsageError(err.message)
    throw err
  }
  return EXIT.ok
}

async function runTourBuild(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: TOUR_BUILD_OPTIONS,
    allowPositionals: true,
    strict: true,
  })
  const usage = `build <dir> --agent <id> --harness <${HARNESSES.join('|')}> [--model <id>] [--allow-stale]`
  const tourDir = only(positionals, usage)
  const harness = HARNESSES.find(h => h === values.harness)
  if (values.agent === undefined || values.agent === '' || harness === undefined) {
    throw new UsageError(`usage: pr-review tour ${usage}`)
  }
  printJson(
    io,
    await buildTour(ctx, path.resolve(tourDir), {
      agent: values.agent,
      model: values.model,
      harness,
      allowStale: values['allow-stale'] === true,
    })
  )
  return EXIT.ok
}

async function runTourLink(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: TOUR_LINK_OPTIONS,
    allowPositionals: true,
    strict: true,
  })
  const usage = 'link <dir> --url <artifact url> [--shared]'
  const tourDir = only(positionals, usage)
  if (values.url === undefined) throw new UsageError(`usage: pr-review tour ${usage}`)
  printJson(
    io,
    await linkTour(ctx, path.resolve(tourDir), { url: values.url, shared: values.shared === true })
  )
  return EXIT.ok
}

const REVIEW_OPTIONS = {
  pr: { type: 'string' },
  branch: { type: 'boolean' },
  uncommitted: { type: 'boolean' },
  base: { type: 'string' },
  head: { type: 'string' },
} as const

/** The review as it is now, and the artifact its tour was published to. */
async function currentReview(ctx: AppContext, values: PrepareFlags) {
  const { target, pr } = await resolveTargetPr(ctx, parsePrepareTarget(values), () => undefined)
  const { review, tour, page } = await tourReview(ctx, target, pr)
  return { target, pr, review, tour, page: page === null ? null : { url: page.url, headSha: page.headSha } }
}

/**
 * `tour status (--pr <n> | --branch | --uncommitted | --base <ref> --head <ref>)`: the tour a review has
 * here, whether the change moved on since, and its artifact.
 */
async function runTourStatus(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({ args: argv, options: REVIEW_OPTIONS, strict: true })
  const { target, pr, tour, page } = await currentReview(ctx, values)
  const headSha = tour?.headSha ?? null
  printJson(io, {
    status: tour === null ? 'missing' : tour.current ? 'ready' : 'outdated',
    currentHeadSha: pr.headSha,
    mergeBaseSha: pr.mergeBaseSha,
    headSha,
    tourDir: headSha === null ? null : ctx.tours.tourDir(headSha),
    page,
    // Whether the session posts the tour's link by itself once the organization can open it.
    postWhenShared:
      target.kind === 'pr' &&
      ctx.projectConfig.config.tour.shareWithOrganization &&
      (await tourSharingOn(ctx)),
  })
  return EXIT.ok
}

async function runTourFinish(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({ args: argv, options: {}, allowPositionals: true, strict: true })
  const file = only(positionals, 'finish <plan document file>')
  printJson(io, await finishTour(ctx, await readPlanFile(path.resolve(file))))
  return EXIT.ok
}

/**
 * `tour plan`, with the same options: the author's plan, for the apply skill. It is
 * the one filed in this clone, whoever built the tour.
 */
async function runTourPlan(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({ args: argv, options: REVIEW_OPTIONS, strict: true })
  const { review, pr, page } = await currentReview(ctx, values)
  const found = await ctx.tours.findPlan(review, pr)
  const plan = found === null ? null : await readPlan(ctx, found.headSha)
  if (found === null || plan === null || plan.mode !== 'author') {
    printJson(io, { status: 'unfinished', page })
    return EXIT.ok
  }
  printJson(io, {
    status: 'finished',
    headSha: found.headSha,
    currentHeadSha: pr.headSha,
    outdated: !found.current,
    planPath: path.join(ctx.tours.tourDir(found.headSha), 'plan.md'),
    finishedAt: plan.at,
    changes: plan.changes.length,
    kept: plan.kept,
    page,
  })
  return EXIT.ok
}

/**
 * `tour gallery [<slug>…] [--out <dir>]`: the scene gallery's entries, or the named ones drawn as
 * pictures for the generator to look at before it draws its own.
 */
async function runTourGallery(ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { out: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  })
  const result = await renderGallery(
    positionals,
    { env: process.env, platform: process.platform, screenshot: headlessScreenshot },
    { outDir: values.out === undefined ? path.join(ctx.config.dataDir, 'gallery') : path.resolve(values.out) }
  )
  printJson(io, result)
  return result.status === 'unknown' ? EXIT.invalid : EXIT.ok
}

/**
 * `tour hunk <tourDir> <hunk id> [--from <line> --to <line>]`: a code chunk for the model, the
 * whole hunk or the lines of a new-side range, as one JSON object to paste.
 */
async function runTourHunk(_ctx: AppContext, argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { from: { type: 'string' }, to: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  })
  const usage = 'usage: pr-review tour hunk <dir> <hunk id> [--from <line> --to <line>]'
  const [tourDir, id] = positionals
  const range = [values.from, values.to].filter(v => v !== undefined).map(Number)
  if (
    tourDir === undefined ||
    id === undefined ||
    positionals.length > 2 ||
    range.length === 1 ||
    range.some(n => !Number.isInteger(n) || n < 1)
  ) {
    throw new UsageError(usage)
  }
  const context = await readTourContext(path.resolve(tourDir))
  const [from, to] = range
  try {
    printJson(
      io,
      await tourChunk(context, id, from === undefined || to === undefined ? undefined : { from, to })
    )
  } catch (err) {
    if (err instanceof HunkNotFound) throw new UsageError(err.message)
    throw err
  }
  return EXIT.ok
}
