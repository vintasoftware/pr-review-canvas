import type {
  BundleStatus,
  CanvasInfo,
  Capabilities,
  CarriedOverInfo,
  PrBundle,
  SharedCanvasInfo,
  StaleInfo,
} from '../contract/api.js'
import type { CommentsPayload } from '../contract/comments.js'
import type { LocalPrepareTarget } from '../contract/generation-context.js'
import { isLargePr } from '../contract/large-pr.js'
import type { FileEntry, Pr, ReviewArtifact } from '../contract/review-artifact.js'
import { resolveSharing } from '../contract/settings.js'
import { isLocalKey, type LocalKey, type ReviewKey } from '../contract/review-key.js'
import { describeLocalWork, resolveLocalBase } from '../git/local-target.js'
import { fetchPrRefs } from '../git/pr-refs.js'
import { type PrMeta, toPr } from '../host/pr.js'
import { lookupCanvas } from '../review/carry-over.js'
import { marksForCanvas } from '../review/carry-marks.js'
import { carryDrafts, draftChange } from '../review/carry-drafts.js'
import { reviewedDiff, stateForCanvas } from '../review/review-body.js'
import { authorSignOffReason, readerResolves } from '../review/self-review.js'
import { discoverSharedCanvas, discoveryFingerprint } from '../host/attachments.js'
import { buildSkillCommand } from '../review/skill-command.js'
import type { CanvasLookup } from '../store/canvas-store.js'
import type { DiffedCommit } from '../store/derived-store.js'
import type { AppContext } from './context.js'
import { AppError } from './errors.js'
import { postedFromPending } from '../review/posted-comments.js'

export interface BundleOptions {
  refresh: boolean
  /**
   * The background poller asked, rather than a reader opening or refreshing the page. A poll is
   * answered from the head last resolved: a PR's from `prs/<n>/` once this process has read it, at
   * no forge call, and a local review's from memory, since snapshotting the working tree every few
   * seconds would stat the whole tree again and again, and every edit in between would leave another
   * commit and another `derived/` tree behind it.
   */
  poll?: boolean
}

export interface DiscoveryRun {
  sharedCanvas: SharedCanvasInfo | null
  imported: boolean
  warnings: string[]
}

/**
 * Scans the pull request for an attached canvas and imports the best one. The scan is skipped
 * while the PR text is the same as at the last scan, unless the caller asks for a fresh run.
 */
export async function runDiscovery(
  ctx: AppContext,
  pr: Pr,
  comments: CommentsPayload,
  opts: { refresh: boolean }
): Promise<DiscoveryRun> {
  if (pr.number === null) {
    return { sharedCanvas: null, imported: false, warnings: [] }
  }
  const fingerprint = discoveryFingerprint(pr.body, comments, pr.headSha)
  const cached = await ctx.prs.readDiscovery(pr.number)
  if (!opts.refresh && cached !== null && cached.fingerprint === fingerprint) {
    return { sharedCanvas: cached.sharedCanvas, imported: false, warnings: [] }
  }
  const outcome = await discoverSharedCanvas(ctx, pr, comments)
  await ctx.prs.writeDiscovery(pr.number, {
    fingerprint,
    checkedAt: ctx.now().toISOString(),
    sharedCanvas: outcome.sharedCanvas,
  })
  return {
    sharedCanvas: outcome.sharedCanvas,
    imported: outcome.imported !== null,
    warnings: outcome.warnings,
  }
}

/**
 * Live PR meta and comments. The first request for a PR in this process always asks GitHub;
 * later ones answer from `prs/<n>/` unless `refresh` is set, so polling stays cheap. Opening or
 * reloading the page still asks for the PR's head and base branch, one call, and reads everything
 * again when either changed, so a push, or a move to another base branch, made since the last load
 * shows the canvas as outdated. A base branch rewritten under the same name is read on Refresh.
 */
export function createPrLoader(ctx: AppContext) {
  const refreshed = new Set<number>()
  /**
   * The head each local review was last resolved at in this process, with the head `prepare` had
   * on file at the time. A poll answers from it, so it can never report a status the page's own
   * load contradicts; a later `prepare` files another head, and that is the one answer a waiting
   * page is polling for, so it resolves again.
   */
  const localHeads = new Map<LocalKey, { head: Pr; preparedSha: string | null }>()

  /** One local review's cached meta, which `prepare` wrote. */
  async function localPr(key: LocalKey): Promise<Pr> {
    const stored = await ctx.prs.readPr(key)
    if (stored === null) {
      throw new AppError(
        'CANVAS_NOT_FOUND',
        `no ${key} review has been prepared in this repository yet`,
        404,
        `run /pr-review-canvas ${key} to generate one`
      )
    }
    return stored
  }

  async function fetchMeta(number: number): Promise<PrMeta> {
    return ctx.config.host.fetchPrMeta(ctx.gh, ctx.config.repo, number)
  }

  /** What this process last read for a PR, or null when it has not read it or a file is gone. */
  async function readCached(
    number: number
  ): Promise<{ pr: Pr; comments: CommentsPayload; warnings: string[] } | null> {
    if (!refreshed.has(number)) return null
    const [pr, comments] = await Promise.all([ctx.prs.readPr(number), ctx.prs.readComments(number)])
    return pr !== null && comments !== null ? { pr, comments, warnings: [] } : null
  }

  async function refreshPr(
    number: number,
    meta: PrMeta
  ): Promise<{ pr: Pr; comments: CommentsPayload; warnings: string[] }> {
    const { host, repo } = ctx.config
    const shas = await fetchPrRefs(ctx.git, host, meta)
    const pr = toPr(meta, repo, shas)
    await ctx.prs.writePr(number, pr)
    const { payload, warnings } = await ctx.prs.refreshComments(number, () =>
      host.fetchComments(ctx.gh, repo, number, shas.headSha, ctx.now)
    )
    const state = await ctx.state.read(number)
    const recovered = [...new Set(state.submitted.map(d => d.reviewId))]
      .flatMap(reviewId => {
        if (reviewId === undefined) return []
        return postedFromPending(
          state.submitted.filter(d => d.reviewId === reviewId),
          payload.reviewComments.filter(c => c.reviewId === reviewId)
        )
      })
      .filter(p => !state.posted.some(known => known.commentId === p.commentId))
    if (recovered.length > 0) await ctx.state.addPosted(number, recovered)
    refreshed.add(number)
    return { pr, comments: payload, warnings }
  }

  // Coalesce concurrent initial/refresh loads for the same PR so parallel page requests
  // (`/api/prs/:n` and `/api/prs/:n/patches`) do not fetch twice or contend on comments.json.lock.
  const inFlight = new Map<number, Promise<{ pr: Pr; comments: CommentsPayload; warnings: string[] }>>()

  function refreshOnce(
    number: number,
    meta?: PrMeta
  ): Promise<{ pr: Pr; comments: CommentsPayload; warnings: string[] }> {
    const running = inFlight.get(number)
    if (running !== undefined) return running
    const work = (async () => refreshPr(number, meta ?? (await fetchMeta(number))))().finally(() => {
      inFlight.delete(number)
    })
    inFlight.set(number, work)
    return work
  }

  async function currentPr(number: number): Promise<Pr> {
    return (await ctx.prs.readPr(number)) ?? (await refreshOnce(number)).pr
  }

  return {
    async load(
      number: number,
      opts: BundleOptions
    ): Promise<{ pr: Pr; comments: CommentsPayload; warnings: string[] }> {
      const cached = opts.refresh ? null : await readCached(number)
      if (cached === null) return refreshOnce(number)
      if (opts.poll === true) return cached
      const meta = await fetchMeta(number)
      // A pull request moved to another base branch reviews another diff of the same head. Settled
      // 2026-10-09: a base rewritten under the same name waits for Refresh, rather than a git fetch
      // on every load.
      if (meta.headSha === cached.pr.headSha && meta.baseRef === cached.pr.baseRef) {
        return cached
      }
      return refreshOnce(number, meta)
    },
    async refreshComments(number: number): Promise<{ comments: CommentsPayload; warnings: string[] }> {
      const pr = await currentPr(number)
      const { host, repo } = ctx.config
      const { payload, warnings } = await ctx.prs.refreshComments(number, () =>
        host.fetchComments(ctx.gh, repo, number, pr.headSha, ctx.now)
      )
      return { comments: payload, warnings }
    },
    currentPr,
    /**
     * The head a local review describes. Every request but a poll reads the work again, so opening
     * or refreshing the page catches an edit made since the canvas was generated. A poll reads it
     * again only when this process has not resolved a head yet, or when `prepare` has filed one
     * since: the rest of the time it answers about the head the page is showing, at no cost.
     */
    async localHead(key: LocalKey, opts: BundleOptions): Promise<Pr> {
      const stored = await ctx.prs.readPr(key)
      const preparedSha = stored?.headSha ?? null
      const seen = localHeads.get(key)
      if (opts.poll === true && seen !== undefined && seen.preparedSha === preparedSha) {
        return seen.head
      }
      const head = await currentLocalPr(ctx, key, stored)
      localHeads.set(key, { head, preparedSha })
      return head
    },
    /** The head of either kind of target, so the routes both kinds serve need no branch. */
    async currentTarget(key: ReviewKey): Promise<Pr> {
      return isLocalKey(key) ? localPr(key) : currentPr(key)
    },
  }
}
export type PrLoader = ReturnType<typeof createPrLoader>

/** The diffstat of the files the page is showing. */
function countDiff(files: readonly FileEntry[]): {
  additions: number
  deletions: number
  changedFiles: number
} {
  return {
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    changedFiles: files.length,
  }
}

/** Whether the change set on screen is large, counted from the files the page is showing. */
function largePrOf(files: readonly FileEntry[]): boolean {
  const counts = countDiff(files)
  return isLargePr({ files: counts.changedFiles, ...counts })
}

/** Dev fixture: the committed artifact presented as the canvas of the live PR head. */
export function rekeyFixture(fixture: ReviewArtifact, pr: Pr): ReviewArtifact {
  return { ...fixture, pr, source: 'local' }
}

/**
 * The stored canvas and the block that describes it. Null when review.json was written by an
 * older tool version: the page then offers to generate a new one.
 */
export interface LoadedCanvas {
  artifact: ReviewArtifact
  canvas: CanvasInfo
}

async function loadCanvas(
  ctx: AppContext,
  found: Extract<CanvasLookup, { headSha: string }>
): Promise<LoadedCanvas | null> {
  let artifact: ReviewArtifact | null
  try {
    artifact = await ctx.canvases.readArtifact(found.headSha)
  } catch {
    return null
  }
  if (artifact === null) {
    throw new AppError('CANVAS_INVALID', `index lists ${found.headSha} but review.json is missing`, 500)
  }
  const canvas: CanvasInfo = {
    headSha: found.headSha,
    source: artifact.source,
    manifest: await ctx.canvases.readManifest(found.headSha),
  }
  if (artifact.importedAt !== undefined) {
    canvas.importedAt = artifact.importedAt
  }
  return { artifact, canvas }
}

/** The shape of an empty comment payload: a local review has no forge thread to read. */
function noComments(headSha: string, now: () => Date): CommentsPayload {
  return { fetchedAt: now().toISOString(), headSha, reviewComments: [], issueComments: [], reviews: [] }
}

/** Posting is a forge operation, and local work is on no forge. The page hides every post button. */
export const LOCAL_CAPABILITIES: Capabilities = {
  canComment: false,
  tokenKind: 'none',
  login: null,
  reason: 'this work is not on a pull request yet, so there is nothing to comment on',
  hint: 'open the pull request, then review it at /review/<number>',
}

/** Which diffs the page shows, and what to say when their commits are not in the clone. */
interface ShownDiff {
  files: FileEntry[]
  derivable: boolean
  warning: string | null
}

/**
 * The diffs of the canvas on screen, `canvas` (see `reviewedDiff`), rather than the target's
 * current diff: a stale canvas describes an older commit or an older base, and its own files are
 * what the reader is looking at.
 */
async function shownDiff(
  ctx: AppContext,
  canvas: DiffedCommit,
  loaded: LoadedCanvas | null
): Promise<ShownDiff> {
  const derived = await ctx.derived.readOrBuild(canvas)
  if (derived !== null) {
    return { files: derived.files, derivable: true, warning: null }
  }
  return {
    files: loaded?.artifact.files ?? [],
    derivable: false,
    warning:
      loaded === null
        ? 'the head or merge base is not in the local clone; diffs are not available'
        : 'the commits behind this canvas are not in the clone; diffs are not available',
  }
}

/**
 * The screen a canvas lookup produces: its status, the notice a stale one carries, and the command
 * that regenerates it. Both targets go through this, so neither can drift from the other.
 */
function canvasScreen(
  key: ReviewKey,
  pr: Pr,
  found: CanvasLookup,
  loaded: LoadedCanvas | null
): {
  status: BundleStatus
  skillCommand: string
  stale?: StaleInfo
  carriedOver?: CarriedOverInfo
  warning?: string
} {
  if (found.status === 'missing') {
    return { status: 'missing', skillCommand: buildSkillCommand(key, { force: false }) }
  }
  // A new head can build incrementally from the existing canvas.
  const skillCommand = buildSkillCommand(key, { force: found.headSha === pr.headSha })
  if (loaded === null) {
    return {
      status: 'missing',
      skillCommand,
      warning: `the canvas for ${found.headSha.slice(0, 7)} does not match the current format; regenerate it`,
    }
  }
  if (found.status === 'ready') {
    return found.carriedOver === undefined
      ? { status: 'ready', skillCommand }
      : { status: 'ready', skillCommand, carriedOver: found.carriedOver }
  }
  const { status: _status, headSha: canvasHeadSha, ...relation } = found
  return { status: 'stale', skillCommand, stale: { canvasHeadSha, currentHeadSha: pr.headSha, ...relation } }
}

/** Everything a bundle holds that does not depend on which canvas was found. */
async function bundleBase(
  ctx: AppContext,
  key: ReviewKey,
  input: {
    pr: Pr
    comments: CommentsPayload
    /** A promise, so probing the forge runs alongside the chat and state reads. */
    capabilities: Promise<Capabilities>
    diff: ShownDiff
    /** The diff of the canvas on screen: the marks the page shows are the ones made on it. */
    canvas: DiffedCommit
    /** The canvas on screen, when there is one: marks may follow the line of descent onto it. */
    artifact: ReviewArtifact | null
    /** Whether that canvas describes the current head, the only one whose points are resolved. */
    canvasCurrent: boolean
    warnings: string[]
  }
): Promise<Omit<PrBundle, 'status' | 'skillCommand'>> {
  const chatEnabled = ctx.projectConfig.config.chat.enabled
  const [stored, capabilities, settings, acpx, { settings: personal, warnings: settingsWarnings }] =
    await Promise.all([
      carryDrafts(ctx.state, key, input.pr, draftChange(ctx)),
      input.capabilities,
      chatEnabled ? ctx.chat.effectiveSettings() : Promise.resolve(null),
      chatEnabled ? ctx.preflight.get() : Promise.resolve({ installed: false, version: null }),
      ctx.settings.load(),
    ])
  input.warnings.push(...settingsWarnings)
  if (chatEnabled && !acpx.installed) {
    input.warnings.push('acpx is not on PATH, so the AI Chat pane is off; install acpx to turn it on')
  }
  // With no canvas to read, a mark counts only when it was made on this very commit. With one,
  // marks made on a canvas it descends from follow it wherever the diff is untouched.
  const marks =
    input.artifact === null
      ? { state: stateForCanvas(stored, input.canvas), carriedFrom: undefined }
      : await marksForCanvas(ctx, input.artifact, input.canvas, stored)
  const sharing = resolveSharing(ctx.projectConfig.config.sharing, personal)
  return {
    pr: input.pr,
    files: input.diff.files,
    derivable: input.diff.derivable,
    comments: input.comments,
    state: marks.state,
    ...(marks.carriedFrom === undefined ? {} : { marksCarriedFrom: marks.carriedFrom }),
    capabilities,
    selfReview: readerResolves(key, capabilities.login, input.pr, input.canvasCurrent),
    authorSignOffReason: isLocalKey(key)
      ? null
      : authorSignOffReason(capabilities.login, input.pr, ctx.config.host.noun),
    chat: {
      enabled: chatEnabled && acpx.installed,
      acpx: acpx.installed,
      ...(settings === null
        ? {}
        : {
            agent: settings.chatAgent,
            model: settings.chatModel,
            threadPerPlace: settings.chatThreadPerPlace,
            startMinimized: settings.chatStartMinimized,
          }),
    },
    largePr: largePrOf(input.diff.files),
    mentionCanvas: sharing.mentionCanvas,
    canvasComment: !isLocalKey(key) && sharing.canvasComment,
    warnings: input.warnings,
  }
}

/**
 * The head the local review describes right now, resolved the way `prepare` would.
 *
 * `source` is what decides whether the working tree is snapshotted, so an unprepared review asks
 * for the branch tip: there is no canvas for a snapshot to be stale against yet, and that screen
 * is the one the page polls until one exists.
 */
async function currentLocalPr(ctx: AppContext, key: LocalKey, stored: Pr | null): Promise<Pr> {
  const target: LocalPrepareTarget | null = await ctx.prs.readLocalTarget(key)
  return describeLocalWork(ctx.git, {
    base: target?.base ?? (await resolveLocalBase(ctx.git, stored?.baseRef)),
    source: stored === null ? 'branch' : (target?.source ?? key),
    repo: ctx.config.repo,
    now: ctx.now,
  })
}

/**
 * The bundle for `/review/branch` and `/review/uncommitted`: the same screen over work that has no
 * pull request. There is no forge side to it, so no comments, no capabilities, no attachment
 * discovery and no import.
 */
export async function resolveLocalBundle(
  ctx: AppContext,
  loader: PrLoader,
  key: LocalKey,
  opts: BundleOptions
): Promise<PrBundle> {
  const head = await loader.localHead(key, opts)
  const warnings = [...ctx.projectConfig.warnings]

  const found = await ctx.canvases.findForLocal(key, head.headSha)
  const loaded = found.status === 'missing' ? null : await loadCanvas(ctx, found)
  const canvas = reviewedDiff(found, head, loaded?.canvas.manifest ?? null)
  const diff = await shownDiff(ctx, canvas, loaded)
  if (diff.warning !== null && loaded !== null) {
    warnings.push(diff.warning)
  }
  const screen = canvasScreen(key, head, found, loaded)
  if (screen.warning !== undefined) {
    warnings.push(screen.warning)
  }
  // Local work is on no forge, so the only diffstat there is is the one in the diff on screen.
  const pr: Pr = { ...head, ...countDiff(diff.files) }
  const base = await bundleBase(ctx, key, {
    pr,
    comments: noComments(pr.headSha, ctx.now),
    capabilities: Promise.resolve(LOCAL_CAPABILITIES),
    diff,
    canvas,
    artifact: loaded?.artifact ?? null,
    canvasCurrent: screen.status === 'ready',
    warnings,
  })
  const { warning: _screenWarning, ...screenFields } = screen
  return { ...base, local: key, ...(loaded ?? {}), ...screenFields }
}

export async function resolveBundle(
  ctx: AppContext,
  loader: PrLoader,
  number: number,
  opts: BundleOptions
): Promise<PrBundle> {
  const { pr, comments, warnings: fetched } = await loader.load(number, opts)
  const warnings = [...ctx.projectConfig.warnings, ...fetched]
  const capabilities = ctx.capabilities.get()

  if (ctx.fixtureArtifact !== null) {
    const artifact = rekeyFixture(ctx.fixtureArtifact, pr)
    const live = await shownDiff(ctx, pr, null)
    if (live.warning !== null) {
      warnings.push(live.warning)
    }
    warnings.push('showing the --fixture-canvas artifact (dev only)')
    const diff = live.files.length > 0 ? live : { ...live, files: artifact.files }
    const base = await bundleBase(ctx, number, {
      pr,
      comments,
      capabilities,
      diff,
      canvas: pr,
      artifact: null,
      canvasCurrent: true,
      warnings,
    })
    const canvas: CanvasInfo = { headSha: pr.headSha, source: 'fixture', manifest: null }
    return {
      ...base,
      // The fixture artifact is read-only, so nobody settles its points.
      selfReview: false,
      status: 'ready',
      artifact,
      canvas,
      skillCommand: buildSkillCommand(number, { force: true }),
    }
  }

  let found = await lookupCanvas(ctx, number, pr)
  let sharedCanvas: SharedCanvasInfo | null = null
  // A canvas for this very head beats anything attached to the PR, so an ordinary load runs
  // discovery only when there is none, a carried-over canvas included, and its import can turn a
  // stale, missing, or carried-over bundle into one with the head's own canvas. Refresh runs it
  // whatever was found, to pick up a newer generation at the same head.
  if (found.status !== 'ready' || found.carriedOver !== undefined || opts.refresh) {
    const discovery = await runDiscovery(ctx, pr, comments, { refresh: opts.refresh })
    sharedCanvas = discovery.sharedCanvas
    warnings.push(...discovery.warnings)
    if (discovery.imported) {
      found = await lookupCanvas(ctx, number, pr)
    }
  }

  const loaded = found.status === 'missing' ? null : await loadCanvas(ctx, found)
  const canvas = reviewedDiff(found, pr, loaded?.canvas.manifest ?? null)
  const diff = await shownDiff(ctx, canvas, loaded)
  if (diff.warning !== null) {
    warnings.push(diff.warning)
  }
  const screen = canvasScreen(number, pr, found, loaded)
  if (screen.warning !== undefined) {
    warnings.push(screen.warning)
  }
  const base = await bundleBase(ctx, number, {
    pr,
    comments,
    capabilities,
    diff,
    canvas,
    artifact: loaded?.artifact ?? null,
    canvasCurrent: screen.status === 'ready',
    warnings,
  })
  const shared = sharedCanvas === null ? {} : { sharedCanvas }
  const { warning: _screenWarning, ...screenFields } = screen
  return { ...base, ...shared, ...(loaded ?? {}), ...screenFields }
}
