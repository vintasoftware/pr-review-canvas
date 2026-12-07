import { z } from 'zod'
import { SETTLEMENT_REASON_MAX } from '../../static/js/proposed-comment.js'
import { DEFAULT_FOLD_LEVEL, FOLD_LEVELS } from '../../static/js/fold-levels.js'

/** Character caps applied to model output. Numbers, so the prompt can print them. */
export const TEXT_CAPS = {
  summary: 1200,
  layerTitle: 60,
  rationale: 300,
  decisions: 600,
  checkByHand: 400,
  annotation: 240,
  pointTitle: 90,
  pointBody: 600,
  testBehavior: 120,
  backgroundTopic: 60,
  backgroundExplanation: 400,
  /** Mermaid source. Measured raw, since it is code and not text a reader reads. */
  diagram: 1500,
} as const
export type TextCaps = { -readonly [K in keyof typeof TEXT_CAPS]: number }

export const LIMITS = {
  maxPoints: 12,
  maxDiagramsPerLayer: 1,
  maxDiagramLinks: 12,
  maxBackgroundTopics: 10,
} as const
export type Limits = { -readonly [K in keyof typeof LIMITS]: number }

/** The text caps by name, in `TEXT_CAPS` order. A new cap is one entry there and nowhere else. */
export const TEXT_CAP_KEYS = Object.keys(TEXT_CAPS) as ReadonlyArray<keyof TextCaps>

/** One value per text cap, keyed like `TEXT_CAPS`: numbers here, zod fields in the config schemas. */
export function mapCaps<T>(fn: (key: keyof TextCaps) => T): { [K in keyof TextCaps]: T } {
  return Object.fromEntries(TEXT_CAP_KEYS.map(key => [key, fn(key)])) as { [K in keyof TextCaps]: T }
}

/** The project config may raise or lower a cap; the result is what the validator and the prompt use. */
export function effectiveCaps(
  overrides: { [K in keyof TextCaps]?: number | undefined } | undefined
): TextCaps {
  return mapCaps(key => Math.min(overrides?.[key] ?? TEXT_CAPS[key], ARTIFACT_HARD_CAPS[key]))
}

/**
 * The raw-text ceiling behind a cap: four times the cap. The cap itself is measured on the visible
 * text (review/text-length.ts) by the validator; the schema only refuses pathological input.
 */
export const HARD_CAP_FACTOR = 4
export function hardCaps(caps: TextCaps): TextCaps {
  return mapCaps(key => caps[key] * HARD_CAP_FACTOR)
}

/**
 * Ceilings on a stored or imported artifact: four times the default caps and point limit. A project
 * may raise its caps, but a zip from elsewhere must not hand the browser unbounded text.
 */
export const ARTIFACT_HARD_CAPS: TextCaps = hardCaps(TEXT_CAPS)
export const ARTIFACT_MAX_POINTS = LIMITS.maxPoints * HARD_CAP_FACTOR

export const FILE_STATUSES = ['added', 'modified', 'deleted', 'renamed', 'binary'] as const
export const POINT_KINDS = ['decision', 'risk', 'drift', 'tests', 'debt', 'question'] as const
export const POINT_LEVELS = ['decide', 'check', 'fyi'] as const
/**
 * What a wrong call on a `decide` point would cost, worst first. Only `decide` points carry one; a
 * canvas written before impact existed has `decide` points without it.
 */
export const POINT_IMPACTS = ['critical', 'high', 'low'] as const
/**
 * Who a point is for. The author can settle an `author` point before asking for review, because it
 * asks about intent the author already knows. A `reviewer` point needs a second pair of eyes.
 */
export const POINT_AUDIENCES = ['author', 'reviewer'] as const
export const TEST_STATUSES = ['covered', 'missing', 'not-needed'] as const
export const HARNESSES = ['claude-code', 'codex', 'other'] as const
/** What a background topic is about: this project, or the stack the change is written in. */
export const BACKGROUND_KINDS = ['project', 'language', 'framework', 'library', 'tool', 'concept'] as const

export const SideSchema = z.enum(['new', 'old'])
export type Side = z.infer<typeof SideSchema>

export {
  contains,
  coveredRows,
  fileRows,
  foldLevelRank,
  hiddenLines,
  UNDISCUSSED,
} from '../../static/js/fold-levels.js'
export { FOLD_LEVELS }
export const FoldLevelSchema = z.enum(FOLD_LEVELS)
export type FoldLevel = z.infer<typeof FoldLevelSchema>

/**
 * How a stored canvas names its levels. One written before levels existed says `collapsed: true`
 * and gives its folds no level; both read as light, so it hides exactly what it hid before. Past
 * this parse every canvas names a level wherever it hides something.
 */
const STORED_LEVELS = {
  collapsed: z
    .union([z.boolean(), FoldLevelSchema])
    .transform(value => (value === true ? DEFAULT_FOLD_LEVEL : value === false ? undefined : value)),
  fold: FoldLevelSchema.default(DEFAULT_FOLD_LEVEL),
}
/** The model names a level for every fold and every collapsed file. */
const MODEL_LEVELS = { collapsed: FoldLevelSchema, fold: FoldLevelSchema }
type Levels = typeof STORED_LEVELS | typeof MODEL_LEVELS

export const HunkSchema = z.object({
  id: z.string().min(1),
  header: z.string(),
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
})
export type Hunk = z.infer<typeof HunkSchema>

export const FileEntrySchema = z.object({
  path: z.string().min(1),
  oldPath: z.string().min(1).optional(),
  key: z.string().min(1),
  status: z.enum(FILE_STATUSES),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  lang: z.string().optional(),
  /**
   * The `old..new` blob ids from git's `index` line, kept for binary files (which carry no patch
   * text) so identical-diff checks can tell two versions of the same path apart. Absent on
   * non-binary files and on entries written before this field existed.
   */
  blobIds: z
    .string()
    .regex(/^[0-9a-f]+\.\.[0-9a-f]+$/)
    .optional(),
  hunks: z.array(HunkSchema),
})
export type FileEntry = z.infer<typeof FileEntrySchema>

export const RepoSchema = z.object({ owner: z.string().min(1), name: z.string().min(1) })
export type Repo = z.infer<typeof RepoSchema>

export const PrSchema = z.object({
  number: z.number().int().positive().nullable(),
  title: z.string(),
  body: z.string(),
  author: z.string(),
  url: z.string(),
  state: z.string(),
  draft: z.boolean(),
  /**
   * When the pull request was last edited; the body's attachment links are ranked by it. Absent
   * in a canvas written before this field existed, so an older zip still imports.
   */
  updatedAt: z.string().optional(),
  baseRef: z.string(),
  headRef: z.string(),
  headSha: z.string().regex(/^[0-9a-f]{40}$/),
  mergeBaseSha: z.string().regex(/^[0-9a-f]{40}$/),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFiles: z.number().int().nonnegative(),
  repo: RepoSchema,
})
export type Pr = z.infer<typeof PrSchema>

export const RiskTagSchema = z.object({
  label: z.string().min(1),
  source: z.enum(['config', 'model']),
  reason: z.string().optional(),
})
export type RiskTag = z.infer<typeof RiskTagSchema>

/** A link in one of the four canvas forms. Parsed and resolved by contract/links. */
export const LinkSchema = z.string().regex(/^#(layer|file|hunk|line):.+/)

/**
 * One diagram of a layer. `links` maps a node id of the mermaid source to a canvas link, so a
 * reader can click a node and land on the code it stands for. The validator checks that every key
 * names a node of the source and that every value resolves.
 */
export function diagramSchema(caps: Caps) {
  return z.object({
    mermaid: z.string().min(1).max(caps.diagram),
    links: z.record(z.string(), LinkSchema),
  })
}
export const DiagramSchema = diagramSchema(ARTIFACT_HARD_CAPS)
export type Diagram = z.infer<typeof DiagramSchema>

/**
 * The model output is checked against the caps in force; the artifact is the published result of
 * a validated output, so it reads back under the generous hard ceilings instead.
 */
type Caps = TextCaps

function text(caps: Caps, key: keyof TextCaps): z.ZodString {
  return textOrEmpty(caps, key).min(1)
}

function textOrEmpty(caps: Caps, key: keyof TextCaps): z.ZodString {
  const visibleCap = caps[key] / HARD_CAP_FACTOR
  const diagrams =
    key === 'summary' || key === 'rationale'
      ? ' Mermaid fences count toward the separate diagram cap, not this prose cap.'
      : ''
  return z
    .string()
    .max(Math.min(caps[key], ARTIFACT_HARD_CAPS[key]))
    .meta({
      description: `At most ${visibleCap} visible characters. Link targets, backticks, asterisks, and code-fence lines do not count. maxLength is only the raw Markdown ceiling.${diagrams}`,
      'x-visibleMaxLength': visibleCap,
    })
}

export function testEntrySchema(caps: Caps) {
  return z.object({
    behavior: text(caps, 'testBehavior'),
    title: text(caps, 'pointTitle').optional(),
    status: z.enum(TEST_STATUSES),
    testPath: z.string().min(1).optional(),
    audience: z.enum(['author', 'reviewer']).optional(),
    anchor: z
      .object({ path: z.string().min(1), line: z.number().int().positive(), side: SideSchema })
      .optional(),
    note: z
      .string()
      .meta({
        description: `For not-needed, the reason. For missing, the body of the attention point the entry adds: at most ${caps.pointBody / HARD_CAP_FACTOR} visible characters. Link targets, backticks, asterisks, and code-fence lines do not count.`,
      })
      .optional(),
  })
}
export const TestEntrySchema = testEntrySchema(ARTIFACT_HARD_CAPS)
export type TestEntry = z.infer<typeof TestEntrySchema>

/**
 * One topic of the background: something the change builds on that a reader new to the project
 * or to its stack may not know, with a short explanation to start from. The topic is plain text,
 * counted in full like a fold title. The explanation is Markdown, so it can link the code (canvas
 * links) and official documentation.
 */
export function backgroundTopicSchema(caps: Caps, topicCap: number) {
  return z.object({
    topic: z
      .string()
      .max(Math.min(topicCap, ARTIFACT_HARD_CAPS.backgroundTopic))
      .regex(/\S/, 'A background topic must contain visible text'),
    kind: z.enum(BACKGROUND_KINDS),
    explanation: text(caps, 'backgroundExplanation'),
  })
}
export const BackgroundTopicSchema = backgroundTopicSchema(
  ARTIFACT_HARD_CAPS,
  ARTIFACT_HARD_CAPS.backgroundTopic
)
export type BackgroundTopic = z.infer<typeof BackgroundTopicSchema>

export function annotationSchema(caps: Caps) {
  return z.object({
    side: SideSchema,
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    text: text(caps, 'annotation'),
  })
}
export const AnnotationSchema = annotationSchema(ARTIFACT_HARD_CAPS)
export type Annotation = z.infer<typeof AnnotationSchema>

function codeFoldSchema(caps: Caps, level: Levels['fold']) {
  return z.object({
    title: z.string().max(caps.pointTitle).regex(/\S/, 'A fold title must contain visible text'),
    side: SideSchema,
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    /** The lowest reading level that hides this range. */
    level,
  })
}
export const CodeFoldSchema = codeFoldSchema(ARTIFACT_HARD_CAPS, STORED_LEVELS.fold)
export type CodeFold = z.infer<typeof CodeFoldSchema>

function layerFileBase<L extends Levels>(caps: Caps, foldTitleCap: number, levels: L) {
  return {
    path: z.string().min(1),
    hunks: z.array(z.string().min(1)).min(1),
    note: textOrEmpty(caps, 'annotation').optional(),
    annotations: z.array(annotationSchema(caps)),
    /** The lowest reading level that hides the whole file body. */
    collapsed: levels.collapsed.optional(),
    folds: z.array(codeFoldSchema({ ...caps, pointTitle: foldTitleCap }, levels.fold)).optional(),
  }
}

export const LayerFileSchema = z.object({
  ...layerFileBase(ARTIFACT_HARD_CAPS, ARTIFACT_HARD_CAPS.pointTitle, STORED_LEVELS),
  isTest: z.boolean(),
})
export type LayerFile = z.infer<typeof LayerFileSchema>

export const LayerKeySchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9][a-z0-9-]*$/)

function layerBase(caps: Caps) {
  return {
    key: LayerKeySchema,
    title: text(caps, 'layerTitle'),
    rationale: textOrEmpty(caps, 'rationale'),
    /** Markdown: decisions and trade-offs a human should agree with. */
    decisions: text(caps, 'decisions').optional(),
    /** Markdown: what tests cannot verify (UI feel, migrations on real data, ...). */
    checkByHand: text(caps, 'checkByHand').optional(),
    kind: z.enum(['layer', 'other']),
    defaultLayerId: z.string().optional(),
    diagram: diagramSchema(caps).optional(),
    tests: z.array(testEntrySchema(caps)),
  }
}

export const LayerSchema = z.object({
  ...layerBase(ARTIFACT_HARD_CAPS),
  id: z.string().min(1),
  risk: z.array(RiskTagSchema),
  files: z.array(LayerFileSchema).min(1),
})
export type Layer = z.infer<typeof LayerSchema>

function pointBase(caps: Caps) {
  return {
    kind: z.enum(POINT_KINDS),
    level: z.enum(POINT_LEVELS),
    impact: z.enum(POINT_IMPACTS).optional(),
    title: text(caps, 'pointTitle'),
    path: z.string().min(1),
    line: z.number().int().positive(),
    endLine: z.number().int().positive().optional(),
    side: SideSchema.optional(),
    body: text(caps, 'pointBody'),
    audience: z.enum(POINT_AUDIENCES),
  }
}

export const PointSchema = z.object({
  ...pointBase(ARTIFACT_HARD_CAPS),
  /** A canvas written before audiences existed asked the reviewer everything. */
  audience: z.enum(POINT_AUDIENCES).default('reviewer'),
  id: z.string().min(1),
  fingerprint: z.string().min(1),
  /**
   * Who wrote the point: the generator, or publish for a missing test. `model` also covers the
   * point publish makes for a settled decision, which `decisionCommit` marks.
   */
  origin: z.enum(['model', 'tests']),
  /**
   * The commit whose `Settled-decision` line publish made the point from; absent on every other
   * point. Such a point keeps origin `model`, so a release that predates settled decisions still
   * opens the canvas and shows it as a resolved point.
   */
  decisionCommit: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
  /** The layer that owns the point's hunk; publish fills it from the file's layer. */
  layerId: z.string().optional(),
})
export type Point = z.infer<typeof PointSchema>

/** Whether the generator wrote the point: not a missing test's, and not a settled decision's. */
export function isGeneratorPoint(point: Point): boolean {
  return point.origin === 'model' && point.decisionCommit === undefined
}

// The longest reason the author may give for settling a point lives with the proposal parser, so a
// resolution AI Chat proposes is checked against the same limit the route enforces.
export { SETTLEMENT_REASON_MAX }

/**
 * The author's answer to a point, given before review. A settled point leaves the reviewer's list,
 * and the reason stays readable beside it. `commentUrl` is the comment the reason was posted as.
 */
export const SettlementSchema = z.object({
  reason: z.string().trim().min(1).max(SETTLEMENT_REASON_MAX),
  at: z.string(),
  commentUrl: z.string().optional(),
  /** The commit whose `Settled-decision` line gave the reason, when the answer came from one. */
  commit: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
})
export type Settlement = z.infer<typeof SettlementSchema>

/** A settled decision the author reopened on the canvas: the commit whose answer it set aside, and when. */
export const ReopenedDecisionSchema = z.object({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  at: z.string(),
})
export type ReopenedDecision = z.infer<typeof ReopenedDecisionSchema>

export const GeneratorSchema = z.object({
  agent: z.string().min(1),
  model: z.string().optional(),
  harness: z.enum(HARNESSES),
  attempts: z.number().int().positive(),
})
export type Generator = z.infer<typeof GeneratorSchema>

/**
 * A canvas's own times: ISO in UTC to the millisecond, the only shape `toISOString` writes, so they
 * sort as text in the order they happened. `revisionTime` trusts no other shape either.
 */
export const CanvasTimeSchema = z.iso.datetime({ precision: 3 })

export const ReviewArtifactSchema = z.object({
  version: z.literal(1),
  pr: PrSchema,
  files: z.array(FileEntrySchema),
  /** Markdown, PR-wide "what changes": behavior before and after, no required sections. */
  summary: textOrEmpty(ARTIFACT_HARD_CAPS, 'summary'),
  risk: z.array(RiskTagSchema),
  layers: z.array(LayerSchema).min(1),
  points: z.array(PointSchema).max(ARTIFACT_MAX_POINTS),
  /** Topics a newcomer may need to read the change. None on a canvas written before it existed. */
  background: z.array(BackgroundTopicSchema).max(LIMITS.maxBackgroundTopics).default([]),
  generatedAt: CanvasTimeSchema,
  generator: GeneratorSchema,
  source: z.enum(['local', 'import']),
  importedAt: z.string().optional(),
  /**
   * The basis canvas this one was generated from, when the run was incremental. It records where
   * the carried content came from; a reviewer's server recomputes for itself which marks may
   * follow, so this sha is a pointer and never a claim about what was reviewed.
   */
  basisCanvasSha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
  /** The points the author settled, by fingerprint. Absent until the author settles one. */
  settled: z.record(z.string(), SettlementSchema).optional(),
  /**
   * The settled decisions the author reopened, by fingerprint. Publish leaves such a point open on
   * every later canvas, until a later commit decides it again. A release that predates it drops it.
   */
  reopened: z.record(z.string(), ReopenedDecisionSchema).optional(),
  /**
   * When the author last changed the canvas after it was generated. An import keeps whichever copy
   * of a commit's canvas is newest by this time, or by `generatedAt` when it was never revised.
   */
  revisedAt: CanvasTimeSchema.optional(),
})
export type ReviewArtifact = z.infer<typeof ReviewArtifactSchema>

/**
 * What the agent writes to model.json. Raw Markdown must fit both the project's hard limit
 * (4x its visible cap) and the stored canvas. The validator measures visible text. Ids, fingerprints, layerId,
 * isTest, and config risk are added by publish. A layer may list no files here so the validator
 * can name the problem (`LAYER_EMPTY`) instead of a schema failure; the point count is checked by
 * the validator too, together with the points that missing tests add.
 */
export function modelOutputSchema(textCaps: TextCaps) {
  const caps = hardCaps(textCaps)
  return z.object({
    summary: textOrEmpty(caps, 'summary'),
    layers: z
      .array(
        z.object({
          ...layerBase(caps),
          risk: z.array(z.object({ label: z.string().min(1), reason: z.string().min(1) })).optional(),
          files: z.array(z.object(layerFileBase(caps, textCaps.pointTitle, MODEL_LEVELS))),
        })
      )
      .min(1),
    points: z.array(z.object(pointBase(caps))),
    /** Defaults to none, so a project's own prompt that predates it still publishes. */
    background: z.array(backgroundTopicSchema(caps, textCaps.backgroundTopic)).default([]),
  })
}
export const ModelOutputSchema = modelOutputSchema(TEXT_CAPS)
export type ModelOutput = z.infer<typeof ModelOutputSchema>
export type ModelLayer = ModelOutput['layers'][number]
export type ModelPoint = ModelOutput['points'][number]
