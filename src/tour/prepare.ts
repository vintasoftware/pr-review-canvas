// `pr-review tour prepare`: fetch the target, build derived/, compute the budget and the blast
// radius, find the earlier tour this one updates, and write prompt.md + context.json into the tour
// directory. The generation skill reads those two files and writes the model and the scenes; `tour
// build` reads context.json back.
import { appendFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PrepareTarget, PrepareTargetInput } from '../contract/generation-context.js'
import type { Pr } from '../contract/review-artifact.js'
import type { LocalKey } from '../contract/review-key.js'
import { isAuthor } from '../../static/js/host.js'
import {
  blastRadiusOf,
  computeBudget,
  TOUR_CAPS,
  stateRequiredFor,
  type TourArtifact,
  type TourBasis,
  type TourContext,
  type TourModel,
} from '../contract/tour.js'
import type { Derived } from '../store/derived-store.js'
import { fileDelta, findBasis, reviewKeyOf } from '../review/incremental.js'
import { commitLogDescription, UNCOMMITTED_STATE } from '../git/local-target.js'
import { loadPromptFile } from '../prompt-files.js'
import { PACKAGE_ROOT } from '../paths.js'
import type { GenerationModels } from '../project-config.js'
import { matchesGlob } from '../review/glob.js'
import { countedPr, resolveTargetPr } from '../review/prepare.js'
import { PublishError } from '../review/publish.js'
import type { AppContext } from '../server/context.js'
import { readText, writeJsonAtomic, writeTextAtomic } from '../store/atomic-json.js'
import { type TourPage, tourPageKey } from '../store/tour-store.js'
import { tourSharingOn } from './link.js'
import { renderTourPrompt } from './prompt.js'

/** The scene guide the generator reads: the tour skill's, as the package ships it. */
export const SCENE_GUIDE_PATH = path.join(PACKAGE_ROOT, 'tour-kit', 'scenes.md')

export interface TourPrepareOptions {
  force: boolean
  log: (phase: string) => void
  /** The prompt template, when a test supplies one instead of the bundled or overridden file. */
  template?: string
}

export interface TourPrepareResult {
  tourDir: string
  headSha: string
  mergeBaseSha: string
  promptPath: string
  contextPath: string
  scenesDir: string
  sceneGuidePath: string
  status: 'prepared' | 'exists'
  /** Whether `tour link` comments on the pull request once the page is shared. */
  sharing: 'on' | 'off'
  /** The artifact this review's tour already has, which the next build updates in place. */
  page: TourPage | null
  models: GenerationModels
  blastRadius: string[]
  budget: TourContext['budget']
  /** The guide's path when the project has one; null says to run `/pr-tour-setup`. */
  guide: string | null
  /** The earlier tour this one updates, when there is one: its model and its pictures. */
  basis?: { tourSha: string; modelPath: string; scenesDir: string }
  local?: { review: LocalKey; base: string; headRef: string; uncommitted: boolean }
}

/** What an earlier run left behind goes; the built tour and the plan filed for it stay. */
const KEPT_ON_PREPARE = new Set(['tour.json', 'tour.log', 'plan.json', 'plan.md'])

async function clearTourDir(tourDir: string): Promise<void> {
  let names: string[]
  try {
    names = await readdir(tourDir)
  } catch {
    return
  }
  for (const name of names) {
    if (!KEPT_ON_PREPARE.has(name)) await rm(path.join(tourDir, name), { recursive: true, force: true })
  }
}

/** A stored tour as the model the generator writes: its pictures go to their own files. */
export function tourModelOf(artifact: TourArtifact): TourModel {
  return {
    landmarks: artifact.landmarks.map(({ scene: _scene, micro: _micro, ...rest }) => rest),
    decisions: artifact.decisions,
    quiz: artifact.quiz,
    notToured: artifact.notToured,
  }
}

/**
 * The tour this one updates: the newest tour of the same review whose head is an ancestor of this
 * one, copied into `<tourDir>/basis/` as a model and its picture files. Null when the tour is written
 * from a blank page: `--force`, `tour.incremental: false`, a ref comparison, no such tour, or one
 * whose diff this clone can no longer read.
 */
async function resolveTourBasis(
  ctx: AppContext,
  target: PrepareTarget,
  pr: Pr,
  head: Derived,
  tourDir: string
): Promise<TourBasis | null> {
  const owner = reviewKeyOf(target)
  if (owner === undefined) return null
  const sha = await findBasis(ctx.git, pr.headSha, (await ctx.tours.readIndex()).tours, entry =>
    ctx.tours.belongsTo(entry, owner)
  )
  if (sha === null) return null
  const artifact = await ctx.tours.read(sha)
  if (artifact === null) return null
  const basis = await ctx.derived.readOrBuild({ headSha: sha, mergeBaseSha: artifact.mergeBaseSha })
  if (basis === null) return null
  const dir = path.join(tourDir, 'basis')
  const scenesDir = path.join(dir, 'scenes')
  await mkdir(scenesDir, { recursive: true })
  const modelPath = path.join(dir, 'tour-model.json')
  await writeJsonAtomic(modelPath, tourModelOf(artifact))
  for (const l of artifact.landmarks) {
    if (l.scene !== undefined) await writeFile(path.join(scenesDir, `${l.id}.scene.html`), l.scene)
    if (l.micro !== undefined) await writeFile(path.join(scenesDir, `${l.id}.micro.html`), l.micro)
  }
  return { tourSha: sha, modelPath, scenesDir, files: fileDelta(basis, head) }
}

/** A guide has a run recipe when it says how to run the app under a heading that names it. */
export function guideHasRunRecipe(text: string | null): boolean {
  return text !== null && /^#+\s.*\b(run|start)\b/im.test(text) && /```/.test(text)
}

export async function prepareTour(
  ctx: AppContext,
  input: PrepareTargetInput,
  opts: TourPrepareOptions
): Promise<TourPrepareResult> {
  const config = ctx.projectConfig.config
  if (!config.tour.enabled) {
    throw new PublishError(
      'BAD_REQUEST',
      'tours are off for this project: their page, with excerpts of the diff, is stored on claude.ai',
      'when the project may keep its code there, remove tour.enabled: false from pr-review.config.yml; a canvas needs no such leave'
    )
  }
  const { target, pr } = await resolveTargetPr(ctx, input, opts.log)
  const tourDir = ctx.tours.tourDir(pr.headSha)
  const scenesDir = ctx.tours.scenesDir(pr.headSha)
  const guidePath = config.tour.guide
  const guideText = await readText(path.resolve(ctx.config.repoRoot, guidePath))
  const result: Omit<TourPrepareResult, 'status' | 'blastRadius' | 'budget'> = {
    tourDir,
    headSha: pr.headSha,
    mergeBaseSha: pr.mergeBaseSha,
    promptPath: path.join(tourDir, 'prompt.md'),
    contextPath: path.join(tourDir, 'context.json'),
    scenesDir,
    sceneGuidePath: SCENE_GUIDE_PATH,
    models: { ...config.generation.models, ...config.tour.models },
    sharing: target.kind === 'pr' && (await tourSharingOn(ctx)) ? 'on' : 'off',
    page: await ctx.tours.page(tourPageKey(target, pr), pr.headSha),
    guide: guideText === null ? null : guidePath,
  }
  if (target.kind === 'local') {
    result.local = {
      review: target.source,
      base: target.base,
      headRef: pr.headRef,
      uncommitted: pr.state === UNCOMMITTED_STATE,
    }
  }

  opts.log('collect-diffs')
  const derived = await ctx.derived.ensure(pr)
  const additions = derived.files.reduce((n, f) => n + f.additions, 0)
  const deletions = derived.files.reduce((n, f) => n + f.deletions, 0)
  const blastRadius = blastRadiusOf(derived.files, config.highRisk, matchesGlob)
  const budget = computeBudget(additions + deletions, blastRadius, config.tour.budget)
  if (!opts.force && (await ctx.tours.exists(pr.headSha))) {
    return { ...result, status: 'exists', blastRadius, budget }
  }

  opts.log('prompt')
  const fullPr = countedPr(target, pr, derived)
  // A change with no pull request says what it is for in its commit messages.
  if (target.kind !== 'pr') fullPr.body = await commitLogDescription(ctx.git, pr)
  const derivedDir = ctx.derived.derivedDir(pr)
  // Two refs name their author only in a commit, which anyone can write, so they are nobody's own.
  const ownChange =
    target.kind === 'local' || (target.kind === 'pr' && isAuthor((await ctx.capabilities.get()).login, pr))
  // Writing a recipe runs the change on this machine, so `auto` does it for the reader's own code only.
  const tryIt =
    config.tour.tryIt === 'auto' ? ownChange && guideHasRunRecipe(guideText) : config.tour.tryIt === 'on'
  const context: TourContext = {
    version: 1,
    target,
    repo: ctx.config.repo,
    pr: fullPr,
    headSha: pr.headSha,
    mergeBaseSha: pr.mergeBaseSha,
    tourDir,
    scenesDir,
    paths: {
      head: path.join(derivedDir, 'head'),
      base: path.join(derivedDir, 'base'),
      patches: path.join(derivedDir, 'patches'),
      model: path.join(tourDir, 'tour-model.json'),
    },
    files: derived.files,
    highRisk: config.highRisk,
    blastRadius,
    budget,
    caps: TOUR_CAPS,
    categories: config.tour.categories,
    tests: { patterns: config.tests.patterns },
    guide: { path: guideText === null ? null : guidePath, text: guideText },
    stateRequired: stateRequiredFor(
      blastRadius,
      derived.files.map(f => f.path)
    ),
    options: {
      microWorld: config.tour.microWorld === 'on',
      tryIt,
      finalQuiz: config.tour.finalQuiz,
      grill: config.tour.grill === 'on',
      dictation: config.tour.dictation === 'on',
      ownChange,
    },
    maxRepairRounds: config.generation.maxRepairRounds,
    preparedAt: ctx.now().toISOString(),
  }
  await clearTourDir(tourDir)
  await mkdir(scenesDir, { recursive: true })
  // `--force` means start over, so it never reads a basis, whatever the project config says.
  const basis =
    opts.force || !config.tour.incremental ? null : await resolveTourBasis(ctx, target, pr, derived, tourDir)
  if (basis !== null) context.basis = basis
  const project = { repoRoot: ctx.config.repoRoot, overrides: config.prompts }
  const template = opts.template ?? (await loadPromptFile('tour.md', undefined, project))
  await writeTextAtomic(
    result.promptPath,
    renderTourPrompt(context, derived.patches, template, {
      writing: await loadPromptFile('writing.md', undefined, project),
      sceneGuidePath: SCENE_GUIDE_PATH,
      guidePath,
      inlineDiffMaxLines: config.generation.inlineDiffMaxLines,
    })
  )
  await writeJsonAtomic(result.contextPath, context)
  await appendFile(path.join(tourDir, 'tour.log'), `${context.preparedAt} prepared ${pr.headSha}\n`, 'utf8')
  const prepared: TourPrepareResult = { ...result, status: 'prepared', blastRadius, budget }
  if (basis !== null) {
    prepared.basis = { tourSha: basis.tourSha, modelPath: basis.modelPath, scenesDir: basis.scenesDir }
  }
  return prepared
}
