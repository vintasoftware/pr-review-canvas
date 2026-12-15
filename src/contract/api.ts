import type { z } from 'zod'
import type { CanvasManifest } from './canvas-manifest.js'
import type { CommentsPayload, IssueComment, ReviewComment } from './comments.js'
import type { CanvasCoverage } from './coverage.js'
import type { SharedCanvasInfoSchema } from './discovery.js'
import type { FileEntry, FoldLevel, Pr, ReviewArtifact } from './review-artifact.js'
import type { LocalKey, ReviewKey } from './review-key.js'
import type { DiffLayout, HiddenItemClick, InlineKind, LayerView, PointColors, Settings } from './settings.js'
import type { PrState } from './state.js'

export const ERROR_CODES = [
  'BAD_REQUEST',
  'NOT_FOUND',
  'FORBIDDEN_HOST',
  'CROSS_ORIGIN',
  'NOT_A_REPO',
  'NO_ORIGIN',
  'GIT_ERROR',
  'GH_MISSING',
  'GH_UNAUTHENTICATED',
  'GITHUB_API_ERROR',
  'GLAB_MISSING',
  'GLAB_UNAUTHENTICATED',
  'GITLAB_API_ERROR',
  'PR_NOT_FOUND',
  'CANVAS_NOT_FOUND',
  'CANVAS_INVALID',
  'CANVAS_REPO_MISMATCH',
  'CANVAS_PR_MISMATCH',
  'CANVAS_TOO_LARGE',
  'CANVAS_STALE',
  'CANVAS_ELSEWHERE',
  'MODEL_INVALID',
  'SKILL_DIR_EXISTS',
  'COMMENT_FORBIDDEN',
  'NOT_AUTHOR',
  'RESOLVING_ELSEWHERE',
  'COMMENT_LINE_NOT_IN_DIFF',
  'SIGNOFF_INCOMPLETE',
  'SIGNOFF_BY_AUTHOR',
  'CHAT_BUSY',
  'GENERATION_BUSY',
  'GENERATION_FAILED',
  'SERVER_NOT_RUNNING',
  'SERVER_TOKEN_INVALID',
  'NOT_IMPLEMENTED',
  'INTERNAL',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export interface ErrorEnvelope {
  /** `issues` names what a rejected file got wrong, one line each, never its content. */
  error: { code: ErrorCode; message: string; hint?: string; issues?: string[] }
}

export type BundleStatus = 'missing' | 'ready' | 'stale' | 'error'

export interface Capabilities {
  canComment: boolean | 'unknown'
  tokenKind: string
  login: string | null
  reason?: string
  hint?: string
}

export interface CanvasInfo {
  headSha: string
  source: 'local' | 'import' | 'fixture'
  manifest: CanvasManifest | null
  importedAt?: string
}

/**
 * How a canvas of another diff relates to the PR head: generated for a commit the head was built
 * on, for one off a discarded branch, or for the head itself diffed from a merge base the pull
 * request no longer has, as after it moved to another base branch.
 */
export type StaleRelation =
  | { relation: 'ancestor'; commitsBehind: number }
  | { relation: 'unrelated' }
  | { relation: 'other-base'; canvasMergeBaseSha: string; currentMergeBaseSha: string }

export type CanvasRelation = StaleRelation['relation']

export type StaleInfo = { canvasHeadSha: string; currentHeadSha: string } & StaleRelation

/**
 * A ready canvas generated for an earlier commit of the pull request whose diff is identical to
 * the head's, so the page keeps it and says so.
 */
export interface CarriedOverInfo {
  canvasHeadSha: string
  currentHeadSha: string
  /** How many commits the head is ahead of the canvas's commit; absent when the head does not contain it. */
  commitsBehind?: number
}

/** The answer of `POST /import`, of `pr-review import`, and of an imported shared canvas. */
export type ImportResult = {
  headSha: string
  currentHeadSha: string
  /** True when the diffs of this canvas can be rebuilt from the local clone. */
  derivable: boolean
  warnings: string[]
} & ({ status: 'ready' } | { status: 'exists' } | ({ status: 'stale' } & StaleRelation))

/** The answer of `POST /shared-canvas/fetch`. */
export interface SharedCanvasFetchResponse {
  imported: boolean
  status: 'ready' | 'stale' | 'missing'
  sharedCanvas: SharedCanvasInfo | null
  warnings: string[]
}

/** A canvas zip found on the pull request. Shaped by the schema the discovery cache stores. */
export type SharedCanvasInfo = z.infer<typeof SharedCanvasInfoSchema>

/** The forge the server talks to, as the page and the health endpoint learn it. */
export interface PublicHost {
  kind: 'github' | 'gitlab'
  /** `GitHub` or `GitLab`, for the words on the page. */
  label: string
  /** `https://github.com` or the GitLab instance, for links to profiles. */
  webBase: string
}

export interface PrBundle {
  status: BundleStatus
  pr: Pr
  files: FileEntry[]
  derivable: boolean
  artifact?: ReviewArtifact
  canvas?: CanvasInfo
  /** The coverage stored with the canvas on screen; null when it has none or there is no canvas. */
  coverage: CanvasCoverage | null
  stale?: StaleInfo
  /** Set on a ready bundle whose canvas was generated for another commit with an identical diff. */
  carriedOver?: CarriedOverInfo
  /**
   * The canvas the reviewed marks on this page were made on, when they followed a line of descent
   * onto this one; absent when none did. Not necessarily this canvas's own basis: the reviewer may
   * have marked nothing on the canvases in between.
   */
  marksCarriedFrom?: string
  sharedCanvas?: SharedCanvasInfo
  skillCommand: string
  /**
   * True when the reader may resolve the points on screen: they wrote the change (the login that
   * runs the server is the pull request's author, or the review is of local work) and the canvas
   * describes the current head. The page then offers to settle attention points.
   */
  selfReview: boolean
  /**
   * Why the login that runs the server cannot approve or request changes: it opened this pull
   * request. The page disables both commands with this sentence, and the server refuses them with
   * it. Unlike `selfReview`, it stays set on an outdated canvas. Null on local work, on a pull
   * request someone else opened, and when the login is unknown.
   */
  authorSignOffReason: string | null
  /** Set on a local review: work that has no pull request, so the forge side of the page is off. */
  local?: LocalKey
  comments: CommentsPayload
  state: PrState
  capabilities: Capabilities
  /** From the project config plus the acpx check; the client hides the pane when either says no. */
  chat: ChatStatus
  /** More than 400 files or 50 000 changed lines: the page says the canvas was capped. */
  largePr: boolean
  /**
   * Whether settling shares the canvas comment again: false when `sharing.canvasComment` is off or
   * the review is local, where there is no pull request to share on.
   */
  canvasComment: boolean
  /** False when `sharing.mentionCanvas` is off: text the page writes for the forge never names the canvas. */
  mentionCanvas: boolean
  error?: ErrorEnvelope['error']
  warnings: string[]
}

/** Every answer of a state route, so the page can replace its copy of the state in one step. */
export interface StateResponse {
  /** The target the state belongs to: a pull request number, or `local`. */
  prNumber: ReviewKey
  state: PrState
}

export type PostCommentResponse = (
  | { kind: 'review'; comment: ReviewComment }
  | { kind: 'issue'; comment: IssueComment }
) & { state: PrState }

/** The review GitHub created, as the page shows it: a link and its state. */
export interface ReviewSummary {
  id: number
  state: string
  url: string
  submittedAt: string | null
}

/** What the sign-off dialog shows before anything is posted. */
export interface ReviewBodyResponse {
  headSha: string
  body: string
  /** How many pending comments would go out with the review. */
  pending: number
  /**
   * What the reviewer's pending review on GitHub sends besides those. Only the local app sets it:
   * the viewer's drafts are that review, so `pending` counts them.
   */
  hostReview?: { comments: number; url: string }
  /** The titles of the layers that still need a look; approve is refused while this is not empty. */
  unreviewed: string[]
}

export interface PostReviewResponse {
  review: ReviewSummary
  comments: ReviewComment[]
  warnings: string[]
  /** How many pending comments went out with the review. */
  submitted: number
  /** The state after the pending review was cleared, so the page drops its drafts in one step. */
  state: PrState
}

export interface PatchesResponse {
  headSha: string
  patches: Record<string, string>
}

export interface ContextResponse {
  path: string
  side: 'new' | 'old'
  from: number
  to: number
  lines: string[]
}

/** One changed file, whole, on one side of the diff on screen: what the rendered Markdown view reads. */
export interface FileResponse {
  path: string
  side: 'new' | 'old'
  headSha: string
  text: string
}

export interface HealthCheck {
  ok: boolean
  detail?: string
}

export interface HealthResponse {
  ok: boolean
  version: string
  checks: {
    git: HealthCheck
    origin: HealthCheck
    gh: HealthCheck
    ghAuth: HealthCheck
    /** Chat only; absent when the project config turns chat off. */
    acpx?: HealthCheck
    agentInstalled?: HealthCheck
    agentAuth?: HealthCheck
  }
  repo: { owner: string; name: string } | null
  host: PublicHost
  dataDir: string
  chat: ChatStatus
}

/** What the page needs to decide whether to draw the AI Chat pane, and what to say when it cannot. */
export interface ChatStatus {
  enabled: boolean
  /** False when acpx is not on PATH: the pane is hidden and a banner says why. */
  acpx: boolean
  agent?: string
  model?: string | null
  /** The reader's `chatThreadPerPlace`: an ask opens its place's thread, or goes to the open one. */
  threadPerPlace?: boolean
  /** The reader's `chatStartMinimized`: a wide screen starts the chat behind its launcher. */
  startMinimized?: boolean
}

export interface HomeData {
  recentPrs: Array<{ number: number; title: string; updatedAt: string; hasCanvas?: boolean }>
}

/** The JSON the review page carries in its bootstrap script; the app reads it before any request. */
export interface ReviewBootstrap {
  prNumber: ReviewKey
  owner: string
  repo: string
  /** The project's name on the server: `<owner>/<repo>`, or `<owner>/<repo>~<worktree>`. */
  project: string
  /** The checkout's folder when the project runs under the server's environment, not the shell's. */
  reopenIn?: string | undefined
  /** Where the project's pages and API live on the server, with a trailing slash. */
  base: string
  version: string
  host: PublicHost
  /** The reading level the canvas opens at, from the settings file. */
  foldLevel: FoldLevel
  /** Whether diffs read as one column or side by side, from the settings file. */
  diffLayout: DiffLayout
  /** Whether the canvas shows every layer, or one at a time, from the settings file. */
  layerView: LayerView
  /** Whether the canvas opens on its attention points, one at a time, from the settings file. */
  readByPoints: boolean
  /** The palette of the point level icons, from the settings file. */
  pointColors: PointColors
  /** Whether the canvas opens with only its first layer open and every file closed. */
  startCollapsed: boolean
  backgroundOpen: Settings['backgroundOpen']
  /** Whether a layer's list draws each attention point as one line until the reader opens it. */
  compactPoints: boolean
  /** Whether the overview summary, a layer's rationale and the PR description fill their panel. */
  fullWidthText: boolean
  /** Whether the diff hides its inline items, from the settings file. */
  hideInline: boolean
  /** Which inline items the switch hides, from the settings file. */
  hideInlineKinds: InlineKind[]
  /** What going to a hidden item does, from the settings file. */
  hiddenItemClick: HiddenItemClick
  /** Whether added lines show the coverage dots, from the settings file. */
  showCoverage: boolean
  /** Whether covered lines get a dot too, from the settings file. */
  showCoveredLines: boolean
  /**
   * Set by the hosted static viewer (viewer/), never by the local server. No local app stands behind
   * the page, so it draws no command that generates, imports, or exports a canvas, or opens the
   * settings, which live in the local app's settings file, and it words its errors and footer for
   * the viewer (`isViewer` in static/js/host.js).
   */
  viewer?: true
}
