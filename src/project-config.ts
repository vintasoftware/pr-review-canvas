import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { ConfigError } from './config.js'
import { mapCaps } from './contract/review-artifact.js'
import { DEFAULT_TEST_PATTERNS } from './review/test-paths.js'
import { readText } from './store/atomic-json.js'

export const PROJECT_CONFIG_FILE = 'pr-review.config.yml'
export const GenerationModeSchema = z.enum(['strict', 'surfacing'])
export type GenerationMode = z.infer<typeof GenerationModeSchema>

export const DefaultLayerSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  paths: z.array(z.string()).optional(),
})
export type DefaultLayer = z.infer<typeof DefaultLayerSchema>

export const GenerationModelsSchema = z.record(z.string().min(1), z.string().min(1))
export type GenerationModels = z.infer<typeof GenerationModelsSchema>

export const HighRiskRuleSchema = z.object({ pattern: z.string().min(1), label: z.string().min(1) })
export type HighRiskRule = z.infer<typeof HighRiskRuleSchema>

/**
 * A static viewer's address (viewer/, ADR 0005): https, or http on this machine to try one out. It
 * takes no query or fragment, since the link adds the pull request as `?pr=`.
 */
export function isViewerAddress(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  const scheme = url.protocol === 'https:' || (url.protocol === 'http:' && local)
  return scheme && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
}

export const ViewerLinkSchema = z.union([
  z.literal(false),
  z
    .string()
    .refine(
      isViewerAddress,
      'a static viewer address: https, or http on localhost or 127.0.0.1, with no query or fragment'
    ),
])

export const SharingSchema = z.object({
  /** Publish posts the canvas as a PR/MR comment. False keeps the canvas on this machine. */
  canvasComment: z.boolean(),
  /** What the review page posts names the canvas. False drops every mention and credit. */
  mentionCanvas: z.boolean(),
  /**
   * The static viewer the canvas comment links to, or false for none. A project sets it once it
   * has decided its client terms allow a third-party page to read its repository (ADR 0005), so it
   * has no personal override. Only GitHub pull requests get the link: the viewer reads no GitLab.
   */
  viewerLink: ViewerLinkSchema,
})
export type Sharing = z.infer<typeof SharingSchema>

/** One optional override per text cap. */
const capsShape = mapCaps(() => z.number().int().positive().optional())

export const PromptOverridesSchema = z
  .object({
    'generation-format.md': z.string().min(1).optional(),
    'generation-strict.md': z.string().min(1).optional(),
    'generation-surfacing.md': z.string().min(1).optional(),
    'generation-strict-incremental.md': z.string().min(1).optional(),
    'generation-surfacing-incremental.md': z.string().min(1).optional(),
    'judging-strict.md': z.string().min(1).optional(),
    'judging-surfacing.md': z.string().min(1).optional(),
    'quality-standards.md': z.string().min(1).optional(),
    'layering-guidance.md': z.string().min(1).optional(),
    'writing.md': z.string().min(1).optional(),
    'chat-seed.md': z.string().min(1).optional(),
    'tour.md': z.string().min(1).optional(),
  })
  .strict()
export type PromptOverrides = z.infer<typeof PromptOverridesSchema>

export const TOUR_CATEGORIES = ['trade-off', 'architecture', 'product', 'pokayoke', 'nfr', 'spec'] as const
const OnOff = z.enum(['on', 'off'])

const TourBudgetConfigSchema = z.strictObject({
  /** Hard ceilings: at most this many why landmarks, decisions, and quiz questions. */
  whyLandmarks: z.number().int().positive(),
  decisions: z.number().int().positive(),
  quiz: z.number().int().positive(),
  /** About one why landmark per this many changed lines. */
  linesPerLandmark: z.number().int().positive(),
})

/** The tour's settings, under `tour:`. */
export const TourConfigSchema = z.strictObject({
  /** A tour's page, with excerpts of the diff, is stored on claude.ai: off for a project that may not keep them there. */
  enabled: z.boolean(),
  budget: TourBudgetConfigSchema,
  /** `required`: the plan can be confirmed only once every question was answered right. */
  finalQuiz: z.enum(['on', 'off', 'required']),
  /** Whether Claude talks a reader's own change through, or the page takes their words as written. */
  grill: OnOff,
  /** Speaking instead of typing, through claude.ai's own dictation. */
  dictation: OnOff,
  microWorld: OnOff,
  /** `auto`: on when the guide has a run recipe. */
  tryIt: z.enum(['on', 'off', 'auto']),
  categories: z.array(z.enum(TOUR_CATEGORIES)),
  /** Whether the pull request gets a comment linking the tour; `auto` follows `sharing.canvasComment`. */
  share: z.enum(['on', 'off', 'auto']),
  /** Whether a pull request's tour is meant for everyone in the organization: while it is private, the skill asks its owner to share it. */
  shareWithOrganization: z.boolean(),
  /**
   * Where a pull request's tour links its canvas: the review app on the reader's machine, the viewer that
   * `sharing.viewerLink` names, another viewer by its address, or nowhere.
   */
  canvasLink: z.union([
    z.enum(['local', 'viewer', 'off']),
    z.string().refine(isViewerAddress, 'local, viewer, off, or the address of a static viewer'),
  ]),
  /** The model each agent generates tours with; falls back to `generation.models`. */
  models: GenerationModelsSchema,
  /** The committed guide, a file of the repository: its text goes into the prompt, and from there into the tour. */
  guide: z
    .string()
    .min(1)
    .refine(
      p => !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..'),
      'names a file inside the repository'
    ),
  /** A tour of a later commit updates the newest tour of an ancestor, rather than starting blank. */
  incremental: z.boolean(),
})
export type TourConfig = z.infer<typeof TourConfigSchema>

const PartialTourConfigSchema = TourConfigSchema.extend({
  budget: TourBudgetConfigSchema.partial(),
}).partial()

export const DEFAULT_TOUR_CONFIG: TourConfig = {
  enabled: true,
  budget: { whyLandmarks: 4, decisions: 5, quiz: 5, linesPerLandmark: 400 },
  finalQuiz: 'on',
  grill: 'on',
  dictation: 'on',
  microWorld: 'on',
  tryIt: 'auto',
  categories: [...TOUR_CATEGORIES],
  share: 'auto',
  shareWithOrganization: true,
  canvasLink: 'local',
  models: {},
  guide: 'docs/pr-tour.md',
  incremental: true,
}

export const ProjectConfigSchema = z.object({
  version: z.literal(1),
  rulebook: z.string().min(1).optional(),
  prompts: PromptOverridesSchema.optional(),
  layers: z.array(DefaultLayerSchema),
  highRisk: z.array(HighRiskRuleSchema),
  generation: z.object({
    mode: GenerationModeSchema.default('strict'),
    maxRepairRounds: z.number().int().positive(),
    inlineDiffMaxLines: z.number().int().positive(),
    /** A change set with at most this many hunks is "small": one layer unless concerns differ. */
    smallPrHunks: z.number().int().positive(),
    caps: z.object(capsShape).optional(),
    /**
     * The model each agent generates canvases with, keyed by the agent id publish records
     * (`claude`, `codex`, ...). Claude defaults to Opus; an agent with no entry keeps the
     * session's model.
     */
    models: GenerationModelsSchema,
  }),
  /** Which paths count as tests, for the layering rules and the `isTest` flag on a file. */
  tests: z.object({ patterns: z.array(z.string().min(1)) }),
  chat: z.object({ enabled: z.boolean() }),
  canvas: z.object({
    /**
     * A canvas still stands for a later head whose diff is identical to the one it was generated
     * from, as after merging the base branch in. False marks the canvas outdated on any commit.
     */
    keepForIdenticalDiff: z.boolean(),
    /**
     * Regenerating a canvas for a new head starts from the newest canvas of a commit the head was
     * built on, carrying what the head's diff leaves untouched. False generates every canvas from
     * a blank page, as `--force` always does.
     */
    incremental: z.boolean(),
  }),
  /** What publish and the review page put on the PR/MR. `.pr-review/settings.yml` can override both. */
  sharing: SharingSchema,
  tour: TourConfigSchema,
})
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>

/**
 * The shape a user may write: everything optional, filled from the defaults. An unknown key stops
 * the file like a wrong value does, since a misspelled `canvasComment` would leave sharing on.
 */
const PartialProjectConfigSchema = z.strictObject({
  version: z.literal(1).optional(),
  rulebook: z.string().min(1).optional(),
  prompts: PromptOverridesSchema.optional(),
  layers: z.array(DefaultLayerSchema.strict()).optional(),
  highRisk: z.array(HighRiskRuleSchema.strict()).optional(),
  generation: z
    .strictObject({
      mode: GenerationModeSchema.optional(),
      maxRepairRounds: z.number().int().positive().optional(),
      inlineDiffMaxLines: z.number().int().positive().optional(),
      smallPrHunks: z.number().int().positive().optional(),
      caps: z.strictObject(capsShape).optional(),
      models: GenerationModelsSchema.optional(),
    })
    .optional(),
  tests: z.strictObject({ patterns: z.array(z.string().min(1)).optional() }).optional(),
  chat: z.strictObject({ enabled: z.boolean().optional() }).optional(),
  canvas: z
    .strictObject({ keepForIdenticalDiff: z.boolean().optional(), incremental: z.boolean().optional() })
    .optional(),
  sharing: z
    .strictObject({
      canvasComment: z.boolean().optional(),
      mentionCanvas: z.boolean().optional(),
      viewerLink: ViewerLinkSchema.optional(),
    })
    .optional(),
  tour: PartialTourConfigSchema.optional(),
})

function mergeTourConfig(user: z.infer<typeof PartialTourConfigSchema> = {}): TourConfig {
  // A key left out of the file is absent from the parsed object, so it never overwrites a default.
  const { budget, ...rest } = user
  return TourConfigSchema.parse({
    ...structuredClone(DEFAULT_TOUR_CONFIG),
    ...rest,
    budget: { ...DEFAULT_TOUR_CONFIG.budget, ...budget },
  })
}

export const DEFAULT_PROJECT_CONFIG: ProjectConfig = {
  version: 1,
  layers: [],
  highRisk: [],
  generation: {
    mode: 'strict',
    maxRepairRounds: 3,
    inlineDiffMaxLines: 1500,
    smallPrHunks: 10,
    models: { claude: 'opus' },
  },
  tests: { patterns: [...DEFAULT_TEST_PATTERNS] },
  chat: { enabled: true },
  canvas: { keepForIdenticalDiff: true, incremental: true },
  sharing: { canvasComment: true, mentionCanvas: true, viewerLink: false },
  tour: DEFAULT_TOUR_CONFIG,
}

/**
 * A file that does not parse stops whatever read it. No default stands in for it, since the value
 * that failed may be the one that turned sharing or chat off.
 */
function invalidFile(problem: string, detail: string): ConfigError {
  return new ConfigError(
    'BAD_REQUEST',
    `${PROJECT_CONFIG_FILE} ${problem}: ${detail}`,
    'fix the file, then try again'
  )
}

export interface LoadedProjectConfig {
  config: ProjectConfig
  warnings: string[]
  /** Absolute path of the file that was read, or null when the defaults are in use. */
  source: string | null
}

function formatIssues(err: z.ZodError): string {
  return err.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
}

/**
 * Merges a parsed user file over the defaults, and throws a `ConfigError` for one that does not fit.
 * Exported for tests; `loadProjectConfig` reads the file.
 */
export function mergeProjectConfig(raw: unknown): { config: ProjectConfig; warnings: string[] } {
  const parsed = PartialProjectConfigSchema.safeParse(raw)
  if (!parsed.success) {
    throw invalidFile('is invalid', formatIssues(parsed.error))
  }
  const user = parsed.data
  const generation: ProjectConfig['generation'] = {
    mode: user.generation?.mode ?? DEFAULT_PROJECT_CONFIG.generation.mode,
    maxRepairRounds: user.generation?.maxRepairRounds ?? DEFAULT_PROJECT_CONFIG.generation.maxRepairRounds,
    inlineDiffMaxLines:
      user.generation?.inlineDiffMaxLines ?? DEFAULT_PROJECT_CONFIG.generation.inlineDiffMaxLines,
    smallPrHunks: user.generation?.smallPrHunks ?? DEFAULT_PROJECT_CONFIG.generation.smallPrHunks,
    // Per agent: a project that names only codex still generates with Opus on Claude.
    models: { ...DEFAULT_PROJECT_CONFIG.generation.models, ...user.generation?.models },
  }
  if (user.generation?.caps !== undefined) {
    generation.caps = user.generation.caps
  }
  const config: ProjectConfig = {
    version: 1,
    layers: user.layers ?? [],
    highRisk: user.highRisk ?? [],
    generation,
    tests: { patterns: user.tests?.patterns ?? [...DEFAULT_TEST_PATTERNS] },
    chat: { enabled: user.chat?.enabled ?? true },
    canvas: {
      keepForIdenticalDiff:
        user.canvas?.keepForIdenticalDiff ?? DEFAULT_PROJECT_CONFIG.canvas.keepForIdenticalDiff,
      incremental: user.canvas?.incremental ?? DEFAULT_PROJECT_CONFIG.canvas.incremental,
    },
    sharing: {
      canvasComment: user.sharing?.canvasComment ?? DEFAULT_PROJECT_CONFIG.sharing.canvasComment,
      mentionCanvas: user.sharing?.mentionCanvas ?? DEFAULT_PROJECT_CONFIG.sharing.mentionCanvas,
      viewerLink: user.sharing?.viewerLink ?? DEFAULT_PROJECT_CONFIG.sharing.viewerLink,
    },
    tour: mergeTourConfig(user.tour),
  }
  if (user.rulebook !== undefined) {
    config.rulebook = user.rulebook
  }
  if (user.prompts !== undefined) {
    config.prompts = user.prompts
  }
  const warnings: string[] = []
  if (config.tests.patterns.length === 0) {
    warnings.push(`${PROJECT_CONFIG_FILE}: "tests.patterns" is empty, so no file counts as a test`)
  }
  const ids = new Set<string>()
  for (const layer of config.layers) {
    if (ids.has(layer.id)) {
      warnings.push(`${PROJECT_CONFIG_FILE}: duplicate layer id "${layer.id}"`)
    }
    ids.add(layer.id)
  }
  return { config, warnings }
}

/** The names a rulebook at the repository root goes by when the config names none: first wins, any case. */
const RULEBOOK_NAMES = ['review.md', 'code_review.md', 'code-review.md']

/**
 * The project config, with a rulebook found at the repository root when it names none. Throws a
 * `ConfigError` when the file is not YAML or a value does not fit.
 */
export async function loadProjectConfig(repoRoot: string): Promise<LoadedProjectConfig> {
  const loaded = await readProjectConfig(repoRoot)
  if (loaded.config.rulebook !== undefined) return loaded
  // Files only, sorted, so a case-sensitive file system with both REVIEW.md and review.md picks the same one each time.
  const names = (await readdir(repoRoot, { withFileTypes: true }).catch(() => []))
    .filter(entry => !entry.isDirectory())
    .map(entry => entry.name)
    .sort()
  for (const wanted of RULEBOOK_NAMES) {
    const rulebook = names.find(name => name.toLowerCase() === wanted)
    if (rulebook !== undefined) return { ...loaded, config: { ...loaded.config, rulebook } }
  }
  return loaded
}

async function readProjectConfig(repoRoot: string): Promise<LoadedProjectConfig> {
  const file = path.join(repoRoot, PROJECT_CONFIG_FILE)
  const text = await readText(file)
  if (text === null) {
    return { config: DEFAULT_PROJECT_CONFIG, warnings: [], source: null }
  }
  let raw: unknown
  try {
    raw = parseYaml(text)
  } catch (err) {
    throw invalidFile('is not valid YAML', err instanceof Error ? err.message : String(err))
  }
  const merged = mergeProjectConfig(raw ?? {})
  return { ...merged, source: file }
}
