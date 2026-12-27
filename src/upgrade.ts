// `pr-review upgrade`: brings pr-review, acpx, and the project's copy of the skill up to date. It
// says what it will change and asks first. Once pr-review itself moves, the new version checks the
// skill, so the skill it ships is stamped by the code that ships it, and the project's own prompt
// templates, so it names the tokens its release added that they lack and the copies made from
// another version of its templates.
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { type CliIo, EXIT, printJson, UsageError } from './commands.js'
import { ConfigError } from './config.js'
import { loadProjectConfig, PROJECT_CONFIG_FILE, type ProjectConfig } from './project-config.js'
import { type TemplateNotice, TemplateNoticeSchema, templateNotices } from './prompt-bases.js'
import {
  ADDED_TOKENS,
  type AddedToken,
  describeGap,
  promptGaps,
  type TokenGap,
  TokenGapSchema,
} from './prompt-tokens.js'
import { isNewer } from './version.js'
import {
  findSkillCopies,
  installSkill,
  SkillDirExistsError,
  type ReadSkill,
  type SkillCopy,
} from './review/install-skill.js'

export const ACPX_PACKAGE = 'acpx'

export interface CommandResult {
  ok: boolean
  stdout: string
  stderr: string
}

export interface UpgradeDeps {
  /** The running pr-review: its package name, version, and where it is installed. */
  packageName: string
  version: string
  packageRoot: string
  /** The repository whose skill copies are refreshed, or null outside one. */
  repoRoot: string | null
  acpxVersion: () => Promise<string | null>
  /** The acpx that PATH runs, which chat uses. */
  acpxPath: string | null
  /** Runs one command without a shell. Only `npm` is run. */
  run: (file: string, args: string[]) => Promise<CommandResult>
  /** Runs `pr-review <args>` from the package on disk, which is the new one after its upgrade. */
  runInstalled: (args: string[]) => Promise<CommandResult>
  /** Asks a yes/no question, or returns null when there is no one to ask. */
  confirm: (question: string) => Promise<boolean | null>
  readSkill?: ReadSkill
  /** Where the bundled skills are read from; the package's own unless a test says otherwise. */
  skillsRoot?: string
  /** The tokens releases added to the bundled templates; `ADDED_TOKENS` unless a test says. */
  addedTokens?: readonly AddedToken[]
}

/** What one step upgrades, in the order a plan runs them. */
const StepKindSchema = z.enum(['package', 'acpx', 'skill'])
type StepKind = z.infer<typeof StepKindSchema>

const NpmStepSchema = z.object({
  kind: z.enum(['package', 'acpx']),
  name: z.string(),
  from: z.string(),
  to: z.string(),
})
const SkillStepSchema = z.object({ kind: z.literal('skill'), paths: z.array(z.string()) })
const OutcomeFields = {
  status: z.enum(['done', 'failed']),
  detail: z.string().optional(),
}
const StepOutcomeSchema = z.discriminatedUnion('kind', [
  NpmStepSchema.extend(OutcomeFields),
  SkillStepSchema.extend(OutcomeFields),
])
/** What an applied upgrade prints, and so what the parent reads back from the new version. */
const AppliedReportSchema = z.object({
  steps: z.array(StepOutcomeSchema),
  /** Absent from a version before prompt checks. */
  prompts: z.array(TokenGapSchema).default([]),
  /** Absent from a version before base lines; one before 0.11.1 drops it. */
  templates: z.array(TemplateNoticeSchema).default([]),
})
type AppliedReport = z.infer<typeof AppliedReportSchema>

export type UpgradeStep = z.infer<typeof NpmStepSchema> | z.infer<typeof SkillStepSchema>
export type StepOutcome = z.infer<typeof StepOutcomeSchema>

export interface UpgradePlan {
  steps: UpgradeStep[]
  /** What was looked at and left alone, and why. */
  notes: string[]
}

async function latestVersion(deps: UpgradeDeps, name: string): Promise<string | null> {
  const result = await deps.run('npm', ['view', name, 'version'])
  const version = result.stdout.trim()
  return result.ok && version !== '' ? version : null
}

/**
 * Whether `installed` lies in the copy of `name` that `npm install -g` replaces. Installing over
 * any other copy (pnpm, brew, another node) would leave the one in use as it was.
 */
async function ownedByGlobalNpm(
  globalRoot: string | null,
  name: string,
  installed: string
): Promise<boolean> {
  if (globalRoot === null) return false
  try {
    const globalCopy = await realpath(path.join(globalRoot, name))
    const real = await realpath(installed)
    return real === globalCopy || real.startsWith(`${globalCopy}${path.sep}`)
  } catch {
    return false
  }
}

function notGlobalNote(name: string, latest: string, installed: string): string {
  return `${name} ${latest} is out, but the copy in use (${installed}) is not the global npm install; update it the way you installed it`
}

async function skillCopies(deps: UpgradeDeps): Promise<SkillCopy[]> {
  return deps.repoRoot === null ? [] : findSkillCopies(deps.repoRoot, deps.readSkill, deps.skillsRoot)
}

export async function planUpgrade(
  deps: UpgradeDeps,
  only: ReadonlySet<StepKind> | null = null
): Promise<UpgradePlan> {
  const steps: UpgradeStep[] = []
  const notes: string[] = []
  const wants = (kind: StepKind): boolean => only === null || only.has(kind)

  let globalRoot: string | null = null
  if (wants('package') || wants('acpx')) {
    const root = await deps.run('npm', ['root', '-g'])
    globalRoot = root.ok ? root.stdout.trim() : null
  }

  if (wants('package')) {
    const latest = await latestVersion(deps, deps.packageName)
    if (latest === null) {
      notes.push(`${deps.packageName}: could not read the latest version from npm`)
    } else if (!isNewer(latest, deps.version)) {
      notes.push(`${deps.packageName} ${deps.version} is up to date`)
    } else if (await ownedByGlobalNpm(globalRoot, deps.packageName, deps.packageRoot)) {
      steps.push({ kind: 'package', name: deps.packageName, from: deps.version, to: latest })
    } else {
      notes.push(notGlobalNote(deps.packageName, latest, deps.packageRoot))
    }
  }

  if (wants('acpx')) {
    const acpx = deps.acpxPath === null ? null : await deps.acpxVersion()
    const acpxLatest = acpx === null ? null : await latestVersion(deps, ACPX_PACKAGE)
    if (acpx === null || deps.acpxPath === null) {
      notes.push('acpx is not installed; AI Chat needs it: npm install -g acpx@latest')
    } else if (acpxLatest === null) {
      notes.push('acpx: could not read the latest version from npm')
    } else if (!isNewer(acpxLatest, acpx)) {
      notes.push(`acpx ${acpx} is up to date`)
    } else if (await ownedByGlobalNpm(globalRoot, ACPX_PACKAGE, deps.acpxPath)) {
      steps.push({ kind: 'acpx', name: ACPX_PACKAGE, from: acpx, to: acpxLatest })
    } else {
      notes.push(notGlobalNote(ACPX_PACKAGE, acpxLatest, deps.acpxPath))
    }
  }

  if (wants('skill')) {
    if (deps.repoRoot === null) {
      notes.push('not in a repository, so no project skill to refresh')
    } else {
      const copies = await skillCopies(deps)
      // A new pr-review can ship a new skill, so every copy is in question once the package moves.
      const packageMoves = steps.some(step => step.kind === 'package')
      const toCheck = copies.filter(copy => packageMoves || copy.state !== 'current')
      if (copies.length === 0) {
        notes.push('the project has no copy of the skill; run `pr-review install-skill` to add one')
      } else if (toCheck.length > 0) {
        steps.push({ kind: 'skill', paths: toCheck.map(copy => copy.path) })
      } else {
        notes.push(`the project skill matches pr-review ${deps.version}`)
      }
    }
  }
  return { steps, notes }
}

export function describeStep(step: UpgradeStep): string {
  if (step.kind === 'skill') {
    return `refresh the project skills where they differ from pr-review's: ${step.paths.join(', ')}`
  }
  return `upgrade ${step.name} ${step.from} -> ${step.to} (npm install -g ${step.name}@${step.to})`
}

async function applySkill(deps: UpgradeDeps): Promise<{ written: string[]; skipped: string[] }> {
  const written: string[] = []
  const skipped: string[] = []
  for (const copy of await skillCopies(deps)) {
    if (copy.state === 'current') continue
    try {
      await installSkill({
        name: copy.skill,
        skillsRoot: deps.skillsRoot,
        targets: [{ kind: copy.kind, dir: copy.dir }],
      })
      written.push(copy.path)
    } catch (err) {
      if (!(err instanceof SkillDirExistsError)) throw err
      skipped.push(copy.path)
    }
  }
  return { written, skipped }
}

async function applySkillStep(
  step: z.infer<typeof SkillStepSchema>,
  deps: UpgradeDeps
): Promise<StepOutcome> {
  const { written, skipped } = await applySkill(deps)
  if (skipped.length > 0) {
    return {
      ...step,
      paths: written,
      status: 'failed',
      detail: `not a managed copy, left alone: ${skipped.join(', ')}; run \`pr-review install-skill --force\` to replace it`,
    }
  }
  return { ...step, paths: written, status: 'done' }
}

/**
 * The new pr-review's own `upgrade --yes --json --from <this version> --only <kinds>`: it plans again
 * with its own code, runs only the kinds of step the user confirmed, none when nothing is left, and
 * checks the project's prompt templates against its own: the tokens added since this version, and
 * the base each copy names. Its report joins this one's, so this process stays the one that prints it.
 */
async function handOff(deps: UpgradeDeps, kinds: StepKind[]): Promise<AppliedReport> {
  const result = await deps.runInstalled([
    'upgrade',
    '--yes',
    '--json',
    '--from',
    deps.version,
    '--only',
    kinds.join(','),
    ...(deps.repoRoot === null ? [] : ['--repo', deps.repoRoot]),
  ])
  let report: unknown
  try {
    // The report is the last line; String() turns a missing one into text JSON.parse rejects.
    report = JSON.parse(String(result.stdout.trim().split('\n').at(-1)))
  } catch {
    report = null
  }
  const parsed = AppliedReportSchema.safeParse(report)
  if (parsed.success) return parsed.data
  return {
    steps: [
      {
        kind: 'skill',
        paths: [],
        status: 'failed',
        detail:
          `the new pr-review did not report a result; run \`pr-review upgrade\` again\n` +
          result.stderr.trim().split('\n').slice(-3).join('\n'),
      },
    ],
    prompts: [],
    templates: [],
  }
}

/**
 * Runs every step in order. A failed npm install does not stop the rest. Once pr-review itself is
 * upgraded, the new version plans and runs whatever is left, so the skill it ships is checked and
 * copied by its own code, and checks the prompt templates against its own. `own` is null
 * when no new version reported, and this one's own check stands.
 */
export async function applyUpgrade(
  plan: UpgradePlan,
  deps: UpgradeDeps
): Promise<{ steps: StepOutcome[]; own: OwnTemplates | null }> {
  const outcomes: StepOutcome[] = []
  for (const [index, step] of plan.steps.entries()) {
    if (step.kind === 'skill') {
      outcomes.push(await applySkillStep(step, deps))
      continue
    }
    const result = await deps.run('npm', ['install', '-g', `${step.name}@${step.to}`])
    if (!result.ok) {
      const detail = result.stderr.trim().split('\n').slice(-3).join('\n') || 'npm install failed'
      outcomes.push({ ...step, status: 'failed', detail })
      continue
    }
    outcomes.push({ ...step, status: 'done' })
    if (step.kind === 'package') {
      const report = await handOff(
        deps,
        plan.steps.slice(index + 1).map(later => later.kind)
      )
      const { prompts, templates } = report
      return { steps: [...outcomes, ...report.steps], own: { prompts, templates } }
    }
  }
  return { steps: outcomes, own: null }
}

/** What the project's own prompt templates need from this version's bundled ones. */
interface OwnTemplates {
  /** The tokens they lack. */
  prompts: TokenGap[]
  /** The copies whose base is not this version's bundled template, or the config file when it is invalid. */
  templates: TemplateNotice[]
}

/**
 * The tokens the project's own templates lack, those added after `from` up to this version or
 * without `from` the ones this version added, and the copies made from another bundled template.
 */
async function ownTemplates(deps: UpgradeDeps, from: string | undefined): Promise<OwnTemplates> {
  if (deps.repoRoot === null) return { prompts: [], templates: [] }
  let config: ProjectConfig
  try {
    config = (await loadProjectConfig(deps.repoRoot)).config
  } catch (err) {
    // The upgrade itself needs nothing from the file, so an invalid one only leaves the templates unchecked.
    if (!(err instanceof ConfigError)) throw err
    // The notice says so by itself: the pr-review that handed off prints it under its own heading.
    const message = `${err.message}, so your own prompt templates were not checked; fix the file`
    return { prompts: [], templates: [{ file: PROJECT_CONFIG_FILE, message }] }
  }
  const added = (deps.addedTokens ?? ADDED_TOKENS).filter(
    t =>
      !isNewer(t.since, deps.version) &&
      (from === undefined ? !isNewer(deps.version, t.since) : isNewer(t.since, from))
  )
  return {
    prompts: await promptGaps(deps.repoRoot, config.prompts, added),
    templates: await templateNotices(deps.repoRoot, config.prompts, deps.version),
  }
}

function printOwnTemplates(io: CliIo, { prompts, templates }: OwnTemplates): void {
  if (prompts.length > 0) {
    io.stderr(
      'Your own prompt templates lack tokens this pr-review added, so generation leaves out what they fill in. Add each one:'
    )
    for (const gap of prompts) io.stderr(`  - ${describeGap(gap)}`)
  }
  if (templates.length > 0) {
    io.stderr("Your own prompt templates were copied from another version of pr-review's:")
    for (const notice of templates) io.stderr(`  - ${notice.message}`)
  }
}

/** `--only package,acpx,skill`: the kinds of step this run may take. */
function parseOnly(raw: string | undefined): ReadonlySet<StepKind> | null {
  if (raw === undefined) return null
  // An empty list takes no step: the run only checks, as a hand-off with nothing left asks.
  const kinds = z.array(StepKindSchema).safeParse(raw.split(',').filter(kind => kind !== ''))
  if (!kinds.success) {
    throw new UsageError(`--only takes a comma list of ${StepKindSchema.options.join(', ')}; got "${raw}"`)
  }
  return new Set(kinds.data)
}

/**
 * `upgrade [--yes] [--only <kinds>] [--from <version>] [--json]`: the plan and each step's outcome on
 * stderr, with a confirmation in between, then what the project's own prompt templates need.
 * `--from` is the version a hand-off upgraded from. With `io.json`, stdout then gets one JSON line
 * with what happened.
 */
export async function runUpgrade(deps: UpgradeDeps, argv: string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { yes: { type: 'boolean', short: 'y' }, only: { type: 'string' }, from: { type: 'string' } },
    strict: true,
  })
  const only = parseOnly(values.only)
  const plan: UpgradePlan = only?.size === 0 ? { steps: [], notes: [] } : await planUpgrade(deps, only)
  for (const note of plan.notes) io.stderr(`  ${note}`)
  if (plan.steps.length === 0) {
    const own = await ownTemplates(deps, values.from)
    printOwnTemplates(io, own)
    // The templates are the one thing left, so the last line does not call everything current.
    io.stderr(
      own.prompts.length + own.templates.length === 0
        ? 'Everything is up to date.'
        : 'Nothing to upgrade; update your templates as above.'
    )
    if (io.json) printJson(io, { applied: false, steps: [], notes: plan.notes, ...own })
    return EXIT.ok
  }
  io.stderr('pr-review upgrade will:')
  for (const step of plan.steps) io.stderr(`  - ${describeStep(step)}`)
  if (plan.steps.some(step => step.kind === 'package')) {
    io.stderr('  Once pr-review is upgraded, the new version checks and runs the steps after it.')
  }

  const confirmed = values.yes === true ? true : await deps.confirm('Proceed? [y/N] ')
  if (confirmed !== true) {
    // Declining the upgrade leaves the templates as they are, so what they need still stands.
    const own = await ownTemplates(deps, values.from)
    printOwnTemplates(io, own)
    io.stderr(confirmed === null ? 'Nothing changed. Re-run with --yes to apply.' : 'Nothing changed.')
    if (io.json) printJson(io, { applied: false, steps: plan.steps, notes: plan.notes, ...own })
    return EXIT.ok
  }

  const applied = await applyUpgrade(plan, deps)
  const outcomes = applied.steps
  const own = applied.own ?? (await ownTemplates(deps, values.from))
  for (const outcome of outcomes) {
    io.stderr(
      `  ${outcome.status}: ${describeStep(outcome)}${outcome.detail ? `\n    ${outcome.detail}` : ''}`
    )
  }
  // A skill step lists only the copies it wrote, failed or not.
  const refreshed = outcomes.flatMap(o => (o.kind === 'skill' ? o.paths : []))
  if (refreshed.length > 0) {
    io.stderr(`The project skill changed. Commit and push ${refreshed.join(' and ')} so your team gets it.`)
  }
  printOwnTemplates(io, own)
  const ok = outcomes.every(o => o.status !== 'failed')
  if (io.json) {
    printJson(io, { applied: true, ok, steps: outcomes, notes: plan.notes, ...own })
  } else {
    io.stderr(ok ? 'Upgrade complete.' : 'Upgrade finished with failed steps; see above.')
  }
  return ok ? EXIT.ok : EXIT.error
}
