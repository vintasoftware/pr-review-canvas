import { z } from 'zod'
import type { GenerationModels, Sharing } from '../project-config.js'
import type { ReviewKey } from './review-key.js'
import { BACKGROUND_MODES } from '../../static/js/background-mode.js'
import { DEFAULT_DIFF_LAYOUT, DIFF_LAYOUTS } from '../../static/js/diff-layouts.js'
import { DEFAULT_FOLD_LEVEL, FOLD_LEVELS } from '../../static/js/fold-levels.js'
import { DEFAULT_LAYER_VIEW, LAYER_VIEWS } from '../../static/js/layer-views.js'
import { DEFAULT_POINT_COLORS, POINT_COLORS } from '../../static/js/point-colors.js'
import {
  DEFAULT_HIDDEN_ITEM_CLICK,
  DEFAULT_INLINE_KINDS,
  HIDDEN_ITEM_CLICKS,
  INLINE_KINDS,
} from '../../static/js/inline-hide.js'
import { DEFAULT_SKIN, isSkin, SKINS, type Skin } from '../../static/js/skin.js'
import { DEFAULT_THEME, isTheme, THEMES, type Theme } from '../../static/js/theme.js'

export type { Skin } from '../../static/js/skin.js'
// The skin and theme names live with the browser modules that apply them, because the page needs
// them before any server type could reach it.
export { DEFAULT_SKIN, SKINS } from '../../static/js/skin.js'
export type { Theme } from '../../static/js/theme.js'
export { DEFAULT_THEME, THEMES } from '../../static/js/theme.js'
export type { LayerView } from '../../static/js/layer-views.js'
export { DEFAULT_LAYER_VIEW, LAYER_VIEWS } from '../../static/js/layer-views.js'
export type { PointColors } from '../../static/js/point-colors.js'
export type { DiffLayout } from '../../static/js/diff-layouts.js'
export { DEFAULT_DIFF_LAYOUT, DIFF_LAYOUTS } from '../../static/js/diff-layouts.js'
export { DEFAULT_POINT_COLORS, POINT_COLORS } from '../../static/js/point-colors.js'
export type { HiddenItemClick, InlineKind } from '../../static/js/inline-hide.js'
export {
  DEFAULT_HIDDEN_ITEM_CLICK,
  DEFAULT_INLINE_KINDS,
  HIDDEN_ITEM_CLICKS,
  INLINE_KINDS,
} from '../../static/js/inline-hide.js'

/** The agents the chat knows how to reach through acpx. */
export const CHAT_AGENTS = ['claude', 'codex'] as const
export type ChatAgent = (typeof CHAT_AGENTS)[number]

export function isChatAgent(value: string): value is ChatAgent {
  return (CHAT_AGENTS as readonly string[]).includes(value)
}

export const CHAT_TIMEOUT_MIN_SEC = 30
export const CHAT_TIMEOUT_MAX_SEC = 3600

/** `checkoutIdleDays` that turns the idle cleanup of review checkouts off. */
export const CHECKOUT_IDLE_NEVER = -1
export const CHECKOUT_IDLE_MAX_DAYS = 365
export const CHECKOUT_SWEEP_MIN_MINUTES = 5
export const CHECKOUT_SWEEP_MAX_MINUTES = 1440

const CheckoutIdleDaysSchema = z
  .number()
  .int()
  .min(CHECKOUT_IDLE_NEVER)
  .max(CHECKOUT_IDLE_MAX_DAYS)
  .refine(days => days !== 0, { message: 'checkoutIdleDays is -1 or at least 1' })
/** The kinds the inline switch hides: each named once, in any order. */
const InlineKindsSchema = z
  .array(z.enum(INLINE_KINDS))
  .min(1, { message: 'hideInlineKinds names no kind; leave the switch off to hide nothing' })
  .refine(kinds => new Set(kinds).size === kinds.length, { message: 'hideInlineKinds names a kind twice' })
const CheckoutSweepMinutesSchema = z
  .number()
  .int()
  .min(CHECKOUT_SWEEP_MIN_MINUTES)
  .max(CHECKOUT_SWEEP_MAX_MINUTES)

export const SettingsSchema = z.object({
  version: z.literal(1),
  skin: z.enum(SKINS),
  theme: z.enum(THEMES),
  /** The reading level every review opens at; the control on the page changes it for one page. */
  foldLevel: z.enum(FOLD_LEVELS),
  /** Whether a diff reads as one column, or with the old and new code side by side. */
  diffLayout: z.enum(DIFF_LAYOUTS),
  /** Whether a review shows every layer on one page, or the overview or one layer at a time. */
  layerView: z.enum(LAYER_VIEWS),
  /**
   * Whether a review opens on its attention points, one at a time, with the rail's switch to its
   * layers; false reads the layers alone, as `layerView` shows them.
   */
  readByPoints: z.boolean(),
  /** The palette of the attention point level icons; their shapes are the same in each. */
  pointColors: z.enum(POINT_COLORS),
  /** Whether a review opens with only its first layer open and every file closed. */
  startCollapsed: z.boolean(),
  backgroundOpen: z.enum(BACKGROUND_MODES),
  /** Whether a layer's list draws each attention point as one line until the reader opens it. */
  compactPoints: z.boolean(),
  /** Whether the overview summary, a layer's rationale and the PR description fill their panel. */
  fullWidthText: z.boolean(),
  /** Whether the diff hides its inline items. A view setting only. */
  hideInline: z.boolean(),
  /** Which inline items the switch hides. */
  hideInlineKinds: InlineKindsSchema,
  /** What going to a hidden item does: show only that item, or turn hiding off. */
  hiddenItemClick: z.enum(HIDDEN_ITEM_CLICKS),
  /** Whether added lines show the coverage dots of the canvas's coverage, when it has some. */
  showCoverage: z.boolean(),
  /** Whether covered lines get a dot too, or only the partly covered and not covered ones. */
  showCoveredLines: z.boolean(),
  /** The agent that answers in AI Chat. Canvas generation does not read it. */
  chatAgent: z.enum(CHAT_AGENTS),
  /** The model AI Chat runs, or null for the agent's default. Canvas generation does not read it. */
  chatModel: z.string().min(1).nullable(),
  chatTimeoutSec: z.number().int().min(CHAT_TIMEOUT_MIN_SEC).max(CHAT_TIMEOUT_MAX_SEC),
  maxTurns: z.number().int().positive().max(100).nullable(),
  /**
   * Whether an ask opens the thread of the place it was asked from, starting one the first time,
   * or goes to the open thread.
   */
  chatThreadPerPlace: z.boolean(),
  /** Whether AI Chat starts minimized behind its launcher on a wide screen, on every load. */
  chatStartMinimized: z.boolean(),
  /** Whether AI Chat reads a review checkout at the reviewed commit, or the reader's own checkout. */
  checkoutEnabled: z.boolean(),
  /** Days without a chat turn before a review checkout is removed; -1 never removes one for that. */
  checkoutIdleDays: CheckoutIdleDaysSchema,
  /** How often `serve` looks for idle review checkouts. */
  checkoutSweepMinutes: CheckoutSweepMinutesSchema,
  /** Overrides `sharing.canvasComment` in pr-review.config.yml; null follows the project. */
  canvasComment: z.boolean().nullable(),
  /** Overrides `sharing.mentionCanvas` in pr-review.config.yml; null follows the project. */
  mentionCanvas: z.boolean().nullable(),
})
export type Settings = z.infer<typeof SettingsSchema>

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  skin: DEFAULT_SKIN,
  theme: DEFAULT_THEME,
  foldLevel: DEFAULT_FOLD_LEVEL,
  diffLayout: DEFAULT_DIFF_LAYOUT,
  layerView: DEFAULT_LAYER_VIEW,
  readByPoints: false,
  pointColors: DEFAULT_POINT_COLORS,
  startCollapsed: false,
  backgroundOpen: 'off',
  compactPoints: false,
  fullWidthText: false,
  hideInline: false,
  hideInlineKinds: [...DEFAULT_INLINE_KINDS],
  hiddenItemClick: DEFAULT_HIDDEN_ITEM_CLICK,
  showCoverage: true,
  showCoveredLines: false,
  chatAgent: 'claude',
  chatModel: null,
  chatTimeoutSec: 600,
  maxTurns: null,
  chatThreadPerPlace: true,
  chatStartMinimized: false,
  checkoutEnabled: true,
  checkoutIdleDays: 7,
  checkoutSweepMinutes: 60,
  canvasComment: null,
  mentionCanvas: null,
}

/** The project's sharing rules with this user's overrides applied: a set personal key wins. */
export function resolveSharing(project: Sharing, settings: Settings): Sharing {
  return {
    canvasComment: settings.canvasComment ?? project.canvasComment,
    mentionCanvas: settings.mentionCanvas ?? project.mentionCanvas,
    // The project's decision alone: a reader cannot point the comment at a viewer of their own.
    viewerLink: project.viewerLink,
  }
}

/**
 * What `PUT /api/settings` accepts: every field optional, the rest stays as it was. Unknown keys
 * are refused, so a body with the old `agent` or `model` fails instead of saving nothing.
 */
export const SettingsInputSchema = z.strictObject({
  skin: z.enum(SKINS).optional(),
  theme: z.enum(THEMES).optional(),
  foldLevel: z.enum(FOLD_LEVELS).optional(),
  diffLayout: z.enum(DIFF_LAYOUTS).optional(),
  layerView: z.enum(LAYER_VIEWS).optional(),
  readByPoints: z.boolean().optional(),
  pointColors: z.enum(POINT_COLORS).optional(),
  startCollapsed: z.boolean().optional(),
  backgroundOpen: SettingsSchema.shape.backgroundOpen.optional(),
  compactPoints: z.boolean().optional(),
  fullWidthText: z.boolean().optional(),
  hideInline: z.boolean().optional(),
  hideInlineKinds: InlineKindsSchema.optional(),
  hiddenItemClick: z.enum(HIDDEN_ITEM_CLICKS).optional(),
  showCoverage: z.boolean().optional(),
  showCoveredLines: z.boolean().optional(),
  chatAgent: z.enum(CHAT_AGENTS).optional(),
  chatModel: z.string().max(200).nullable().optional(),
  chatTimeoutSec: z.number().int().min(CHAT_TIMEOUT_MIN_SEC).max(CHAT_TIMEOUT_MAX_SEC).optional(),
  maxTurns: z.number().int().positive().max(100).nullable().optional(),
  chatThreadPerPlace: z.boolean().optional(),
  chatStartMinimized: z.boolean().optional(),
  checkoutEnabled: z.boolean().optional(),
  checkoutIdleDays: CheckoutIdleDaysSchema.optional(),
  checkoutSweepMinutes: CheckoutSweepMinutesSchema.optional(),
})
export type SettingsInput = z.infer<typeof SettingsInputSchema>

/** How the page is painted: the skin, and light or dark. Both live in the settings file. */
export interface Appearance {
  skin: Skin
  theme: Theme
}

/** The `?skin` and `?theme` of one request, either of which may be absent. */
export interface AppearanceQuery {
  skin?: string | undefined
  theme?: string | undefined
}

/** The appearance for one request: `?skin=` and `?theme=` win over the saved ones, for that load. */
export function appearanceForRequest(saved: Appearance, query: AppearanceQuery): Appearance {
  return {
    skin: isSkin(query.skin) ? query.skin : saved.skin,
    theme: isTheme(query.theme) ? query.theme : saved.theme,
  }
}

/**
 * What `PUT /api/appearance` accepts. It is its own route, apart from the chat settings, because a
 * repository with chat turned off still has a page to paint. A body that names neither is refused
 * rather than saved as a no-op.
 */
export const AppearanceInputSchema = z
  .object({ skin: z.enum(SKINS).optional(), theme: z.enum(THEMES).optional() })
  .refine(input => input.skin !== undefined || input.theme !== undefined, {
    message: 'name a skin, a theme, or both',
  })
export type AppearanceInput = z.infer<typeof AppearanceInputSchema>

/** How the page is painted right now, as the server has it saved. */
export type AppearanceResponse = Appearance

/** A `serve --chat-agent/--chat-model` flag wins over the file, and the dialog says so. */
export interface SettingsOverrides {
  chatAgent?: ChatAgent
  chatModel?: string
}

export interface SettingsResponse {
  settings: Settings
  /** The flags that win over the file for this run. */
  overrides: SettingsOverrides
  /** Absolute path of `.pr-review/settings.yml`, shown in the dialog. */
  file: string
  /** The committed project config, read-only in the UI. */
  project: {
    file: string | null
    chatEnabled: boolean
    rulebook: string | null
    maxRepairRounds: number
    inlineDiffMaxLines: number
    smallPrHunks: number
    /** `generation.models`: the model each agent generates canvases with. AI Chat does not read it. */
    generationModels: GenerationModels
    /** Whether a canvas still stands for a later head with an identical diff. */
    keepForIdenticalDiff: boolean
    layers: number
    highRisk: number
  }
}

/** Whether an agent can run right now, and why not when it cannot. */
export interface AgentAvailability {
  id: ChatAgent
  /** True when the binary is on PATH and its auth check passed. */
  available: boolean
  installed: boolean
  authenticated: boolean
  reason?: string
}

export interface AgentsResponse {
  /** False when `acpx` itself is missing: the whole pane is unusable then. */
  acpx: { installed: boolean; version: string | null }
  agents: AgentAvailability[]
}

/** The answer of `POST /api/settings/agents/:id/probe`: one real one-shot round trip. */
export interface AgentProbeResult {
  id: ChatAgent
  ok: boolean
  /** How long the round trip took, in milliseconds. */
  ms: number
  /** The agent's reply, cut to one short line; empty when it failed. */
  reply: string
  code?: string
  message?: string
  /** When this result was produced; results are reused for ten minutes. */
  at: string
  cached: boolean
}

/** `GET /api/checkouts`: the review checkouts of this repository, newest use first. */
export interface CheckoutsResponse {
  /** The folder they live in. */
  root: string
  checkouts: Array<{
    key: ReviewKey
    /** The linked worktree whose local review it is; null for a pull request's or the main checkout's. */
    worktree: string | null
    sha: string
    lastUsedAt: string
    /** True while a chat turn holds it. */
    locked: boolean
    /** Bytes on disk, `.git` excluded. */
    bytes: number
  }>
}
