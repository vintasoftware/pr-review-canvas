// `pr-review prepare`: fetch the target, build derived/, and write prompt.md + context.json into
// the canvas directory. The agent reads those two files; publish reads context.json back.
import { artifactToModelOutput } from './normalize.js'
import { resolveSharing } from '../contract/settings.js'
import { appendFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import {
  type BasisSplit,
  type GenerationContext,
  type PrepareTarget,
  type PrepareTargetInput,
  type Resolutions,
} from '../contract/generation-context.js'
import { isLargePr } from '../contract/large-pr.js'
import { effectiveCaps, LIMITS, type Pr } from '../contract/review-artifact.js'
import type { LocalKey } from '../contract/review-key.js'
import {
  commitLogDescription,
  describeLocalWork,
  resolveLocalBase,
  UNCOMMITTED_STATE,
} from '../git/local-target.js'
import { fetchPrRefs } from '../git/pr-refs.js'

import { toPr } from '../host/pr.js'
import type { GenerationModels } from '../project-config.js'
import type { AppContext } from '../server/context.js'
import { readText, writeJsonAtomic, writeTextAtomic } from '../store/atomic-json.js'
import type { Derived } from '../store/derived-store.js'
import { fileDelta, findBasis, findResolutionSource, reviewKeyOf, splitBasis } from './incremental.js'
import { carriedPointLines } from './point-carry.js'
import { loadPromptSources, type PromptSources, renderPrompt } from './prompt.js'
import { isAuthor } from '../../static/js/host.js'
import { readSettledDecisions } from './settled-decisions.js'

export interface PrepareOptions {
  force: boolean
  /** Progress lines: `fetch-pr`, `fetch-refs`, `snapshot`, `collect-diffs`, `prompt`. */
  log: (phase: string) => void
  promptSources?: PromptSources
}

export interface PrepareResult {
  canvasDir: string
  headSha: string
  mergeBaseSha: string
  promptPath: string
  contextPath: string
  status: 'prepared' | 'exists'
  sharing: 'shared' | 'off'
  /** The project's `generation.models`: which model each agent generates this canvas with. */
  models: GenerationModels
  /** Local targets only: which review it is, the base resolved for it, and what its head holds. */
  local?: { review: LocalKey; base: string; headRef: string; uncommitted: boolean }
}

/** The PR meta, live from GitHub, with the head and base refs fetched into the local clone. */
async function resolvePr(ctx: AppContext, number: number, log: PrepareOptions['log']): Promise<Pr> {
  log('fetch-pr')
  const meta = await ctx.config.host.fetchPrMeta(ctx.gh, ctx.config.repo, number)
  log('fetch-refs')
  const shas = await fetchPrRefs(ctx.git, ctx.config.host, meta)
  const pr = toPr(meta, ctx.config.repo, shas)
  await ctx.prs.writePr(number, pr)
  return pr
}

/**
 * The work in this clone that has no pull request yet: the current branch, or a snapshot commit
 * of the working tree when it carries edits. The meta is cached under `prs/<branch|uncommitted>/`,
 * which is what the matching page reads.
 */
async function resolveLocal(
  ctx: AppContext,
  target: Extract<PrepareTarget, { kind: 'local' }>,
  log: PrepareOptions['log']
): Promise<Pr> {
  log('snapshot')
  const pr = await describeLocalWork(ctx.git, {
    base: target.base,
    source: target.source,
    repo: ctx.config.repo,
    now: ctx.now,
  })
  await ctx.prs.writePr(target.source, pr)
  await ctx.prs.writeLocalTarget(target.source, target)
  return pr
}

/** A change set before a PR exists: the refs must already be in the clone. */
async function resolveRefs(
  ctx: AppContext,
  base: string,
  head: string,
  log: PrepareOptions['log']
): Promise<Pr> {
  log('fetch-refs')
  const headSha = await ctx.git.revParse(head)
  const mergeBaseSha = await ctx.git.mergeBase(base, headSha)
  const author = await ctx.git.commitAuthor(headSha)
  const repo = ctx.config.repo
  return {
    number: null,
    title: head,
    body: '',
    author,
    url: ctx.config.host.compareUrl(repo, base, head),
    state: 'pre-pr',
    draft: false,
    updatedAt: ctx.now().toISOString(),
    baseRef: base,
    headRef: head,
    headSha,
    mergeBaseSha,
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    repo,
  }
}

async function readRulebook(ctx: AppContext): Promise<GenerationContext['rulebook']> {
  const rel = ctx.projectConfig.config.rulebook
  if (rel === undefined) {
    return { path: null, text: null }
  }
  const text = await readText(path.resolve(ctx.config.repoRoot, rel))
  return { path: rel, text }
}

/**
 * Files an earlier run left behind (model.json, agent logs, scratch) go. The published canvas
 * (review.json, manifest.json) stays until publish replaces it atomically, so the page and the
 * index keep serving the old canvas while the agent works; derived/ and the log stay too.
 */
export const KEPT_ON_PREPARE = new Set(['derived', 'publish.log', 'review.json', 'manifest.json'])

async function clearCanvasDir(canvasDir: string): Promise<void> {
  let names: string[]
  try {
    names = await readdir(canvasDir)
  } catch {
    return
  }
  for (const name of names) {
    if (!KEPT_ON_PREPARE.has(name)) {
      await rm(path.join(canvasDir, name), { recursive: true, force: true })
    }
  }
}

/**
 * The basis canvas of this run, split into what carries and what is re-judged, or null when the
 * canvas is generated from a blank page: `--force`, `canvas.incremental: false`, no canvas of an
 * ancestor commit, or a basis whose canvas or diff this machine can no longer read.
 *
 * Only a pull request's canvases are owned by a number; a refs or local run considers the canvases
 * that carry no number, the same ownership rule the store's own lookup uses.
 */
async function resolveBasis(
  ctx: AppContext,
  target: PrepareTarget,
  pr: Pr,
  head: Derived
): Promise<BasisSplit | null> {
  const prNumber = target.kind === 'pr' ? target.number : undefined
  const sha = await findBasis(
    ctx.git,
    pr.headSha,
    (await ctx.canvases.readIndex()).canvases,
    entry => entry.prNumber === undefined || entry.prNumber === prNumber
  )
  if (sha === null) {
    return null
  }
  const [artifact, manifest] = await Promise.all([
    ctx.canvases.readArtifact(sha),
    ctx.canvases.readManifest(sha),
  ])
  if (artifact === null || manifest === null) {
    return null
  }
  const basis = await ctx.derived.readOrBuild(manifest)
  if (basis === null) {
    return null
  }
  const files = fileDelta(basis, head)
  const lineCarried = await carriedPointLines(
    ctx.derived,
    artifact.points,
    files,
    { diff: manifest, derived: basis },
    { diff: pr, derived: head }
  )
  const modelJsonPath = path.join(ctx.canvases.canvasDir(pr.headSha), 'basis-model.json')
  await writeJsonAtomic(modelJsonPath, artifactToModelOutput(artifact))
  return {
    modelJsonPath,
    canvasSha: sha,
    reviewJsonPath: path.join(ctx.canvases.canvasDir(sha), 'review.json'),
    files,
    ...splitBasis(artifact, files, lineCarried),
  }
}

/**
 * Whether whoever prepares this canvas may resolve its points, the rule the settle route enforces:
 * a pull request's points are its author's, and work with no pull request is the reader's own. A
 * decision becomes a resolution, so only this person's decisions are read.
 */
async function mayResolve(ctx: AppContext, target: PrepareTarget, pr: Pr): Promise<boolean> {
  return target.kind !== 'pr' || isAuthor((await ctx.capabilities.get()).login, pr)
}

/**
 * The author's resolutions this run starts from, or null when this review has no earlier canvas, or
 * its newest canvas is one this machine can no longer read.
 */
async function resolveResolutions(
  ctx: AppContext,
  target: PrepareTarget,
  headSha: string
): Promise<Resolutions | null> {
  const sha = await findResolutionSource(ctx.canvases, ctx.git, reviewKeyOf(target), headSha)
  const artifact = sha === null ? null : await ctx.canvases.readArtifact(sha).catch(() => null)
  if (sha === null || artifact === null) {
    return null
  }
  const settled = artifact.settled ?? {}
  const points = artifact.points.flatMap(p => {
    const settlement = settled[p.fingerprint]
    // Publish writes a settled decision's point again on every run, from the commit's message.
    return settlement === undefined || p.decisionCommit !== undefined
      ? []
      : [{ kind: p.kind, path: p.path, title: p.title, origin: p.origin, reason: settlement.reason }]
  })
  return { canvasSha: sha, points }
}

/** The target with its base resolved, which is the form `context.json` records. */
async function resolveTarget(ctx: AppContext, input: PrepareTargetInput): Promise<PrepareTarget> {
  if (input.kind !== 'local') {
    return input
  }
  return { kind: 'local', source: input.source, base: await resolveLocalBase(ctx.git, input.base) }
}

/**
 * The target as the context records it, and the change it names, fetched or snapshotted. The
 * canvas and the tour prepare the same way; only what they write afterwards differs.
 */
export async function resolveTargetPr(
  ctx: AppContext,
  input: PrepareTargetInput,
  log: PrepareOptions['log']
): Promise<{ target: PrepareTarget; pr: Pr }> {
  const target = await resolveTarget(ctx, input)
  const pr =
    target.kind === 'pr'
      ? await resolvePr(ctx, target.number, log)
      : target.kind === 'local'
        ? await resolveLocal(ctx, target, log)
        : await resolveRefs(ctx, target.base, target.head, log)
  return { target, pr }
}

/**
 * The PR meta a prompt records. A pull request's counts and description are the forge's. A change
 * set counts its own from the diff (the page derives its own from the files it shows, so this is
 * only what the canvas or tour records) and takes its commit messages as its description.
 */
export async function completeTargetPr(
  ctx: AppContext,
  target: PrepareTarget,
  pr: Pr,
  derived: Derived
): Promise<Pr> {
  if (target.kind === 'pr') {
    return pr
  }
  return {
    ...pr,
    body: await commitLogDescription(ctx.git, pr),
    additions: derived.files.reduce((n, f) => n + f.additions, 0),
    deletions: derived.files.reduce((n, f) => n + f.deletions, 0),
    changedFiles: derived.files.length,
  }
}

export async function prepare(
  ctx: AppContext,
  input: PrepareTargetInput,
  opts: PrepareOptions
): Promise<PrepareResult> {
  const { target, pr } = await resolveTargetPr(ctx, input, opts.log)
  const canvasDir = ctx.canvases.canvasDir(pr.headSha)
  const promptPath = path.join(canvasDir, 'prompt.md')
  const contextPath = path.join(canvasDir, 'context.json')
  const result: Omit<PrepareResult, 'status'> = {
    canvasDir,
    headSha: pr.headSha,
    mergeBaseSha: pr.mergeBaseSha,
    promptPath,
    contextPath,
    models: ctx.projectConfig.config.generation.models,
    sharing:
      target.kind === 'pr' &&
      resolveSharing(ctx.projectConfig.config.sharing, await ctx.settings.read()).canvasComment
        ? 'shared'
        : 'off',
  }
  if (target.kind === 'local') {
    result.local = {
      review: target.source,
      base: target.base,
      headRef: pr.headRef,
      uncommitted: pr.state === UNCOMMITTED_STATE,
    }
  }
  // A canvas imported for another pull request is not this review's, so it is not in the way:
  // the run replaces it, as the page that shows none for this head offers.
  const key = reviewKeyOf(target)
  const stored =
    key === undefined
      ? await ctx.canvases.exists(pr.headSha)
      : (await ctx.canvases.entryFor(key, pr.headSha, pr.headSha)) !== undefined
  if (!opts.force && stored) {
    return { ...result, status: 'exists' }
  }

  opts.log('collect-diffs')
  const derived = await ctx.derived.ensure(pr)
  const additions = derived.files.reduce((n, f) => n + f.additions, 0)
  const deletions = derived.files.reduce((n, f) => n + f.deletions, 0)
  // A pull request's counts are the forge's; a change set's come from the diff, with its commit
  // messages for a description.
  const fullPr = await completeTargetPr(ctx, target, pr, derived)
  const derivedDir = ctx.derived.derivedDir(pr)
  const config = ctx.projectConfig.config

  opts.log('prompt')
  const context: GenerationContext = {
    version: 1,
    target,
    repo: ctx.config.repo,
    pr: fullPr,
    headSha: pr.headSha,
    mergeBaseSha: pr.mergeBaseSha,
    canvasDir,
    paths: {
      head: path.join(derivedDir, 'head'),
      base: path.join(derivedDir, 'base'),
      patches: path.join(derivedDir, 'patches'),
      model: path.join(canvasDir, 'model.json'),
    },
    files: derived.files,
    defaultLayers: config.layers,
    rulebook: await readRulebook(ctx),
    highRisk: config.highRisk,
    caps: effectiveCaps(config.generation.caps),
    limits: { ...LIMITS },
    generation: {
      mode: config.generation.mode,
      maxRepairRounds: config.generation.maxRepairRounds,
      inlineDiffMaxLines: config.generation.inlineDiffMaxLines,
      smallPrHunks: config.generation.smallPrHunks,
    },
    tests: { patterns: config.tests.patterns },
    smallPr: derived.files.reduce((n, f) => n + f.hunks.length, 0) <= config.generation.smallPrHunks,
    largePr: isLargePr({ files: derived.files.length, additions, deletions }),
    decisions: await readSettledDecisions({
      git: ctx.git,
      mergeBaseSha: pr.mergeBaseSha,
      headSha: pr.headSha,
      files: derived.files,
      patches: derived.patches,
      authorEmail: (await mayResolve(ctx, target, pr)) ? await ctx.git.authorEmail() : null,
    }),
    preparedAt: ctx.now().toISOString(),
  }
  await clearCanvasDir(canvasDir)
  // `--force` means start over, so it never reads a basis, whatever the project config says.
  const basis = opts.force || !config.canvas.incremental ? null : await resolveBasis(ctx, target, pr, derived)
  if (basis !== null) {
    context.basis = basis
  }
  const resolutions = await resolveResolutions(ctx, target, pr.headSha)
  if (resolutions !== null) {
    context.resolutions = resolutions
  }
  const sources =
    opts.promptSources ??
    (await loadPromptSources(undefined, {
      repoRoot: ctx.config.repoRoot,
      overrides: ctx.projectConfig.config.prompts,
    }))
  await writeTextAtomic(promptPath, renderPrompt(context, derived.patches, sources))
  await writeJsonAtomic(contextPath, context)
  // The log keeps the whole history; publish counts attempts from this line on.
  await appendFile(
    path.join(canvasDir, 'publish.log'),
    `${context.preparedAt} prepared ${pr.headSha}\n`,
    'utf8'
  )
  return { ...result, status: 'prepared' }
}
