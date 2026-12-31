// `pr-review doctor`: one pass over everything the tool needs before it can serve a review.
// It reports instead of throwing, so a broken setup still answers. The CLI prints one checklist
// a person or an agent can read. `--json` prints the same report as one JSON line.
import { randomBytes } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ConfigError, ORIGIN_HINT, readEnv } from '../config.js'
import { type Git, redactCredentials } from '../git/git.js'
import { CLI_INFO, type HostCli, type HostClient } from '../host/client.js'
import { GITHUB_HOST, type Host } from '../host/host.js'
import { parseOriginRemote } from '../host/remote.js'
import { loadProjectConfig, type ProjectConfig } from '../project-config.js'
import { templateNotices } from '../prompt-bases.js'
import { ADDED_TOKENS, type AddedToken, describeGap, promptGaps } from '../prompt-tokens.js'
import { ensureDataDir, resolveDataDir } from '../store/data-dir.js'
import { createSettingsStore } from '../store/settings-store.js'
import { isNewer } from '../version.js'
import {
  CLAUDE_SKILLS_DIR,
  CODEX_SKILLS_DIR,
  findSkillCopies,
  needsForce,
  SKILL_NAME,
  type ReadSkill,
  type SkillCopy,
} from './install-skill.js'

export const DOCTOR_CHECKS = [
  'git',
  'origin',
  'gh',
  'ghAuth',
  'dataDir',
  'settings',
  'skill',
  'prompts',
] as const
export type DoctorCheckName = (typeof DOCTOR_CHECKS)[number]

export interface DoctorCheck {
  ok: boolean
  detail: string
  hint?: string
}

export interface DoctorReport {
  ok: boolean
  version: string
  /** The CLI the `gh` and `ghAuth` checks ran: `glab` for a GitLab origin, `gh` otherwise. */
  cli: HostCli
  checks: Record<DoctorCheckName, DoctorCheck> & { acpx?: DoctorCheck }
}

export interface DoctorDeps {
  git: Git
  /** Where `PR_REVIEW_HOST` is read from. */
  env: NodeJS.ProcessEnv
  /** The CLI client for the host origin names; without a usable origin, GitHub's is checked. */
  client: (host: Host) => HostClient
  version: string
  acpxVersion: () => Promise<string | null>
  /** `--data-dir` or `PR_REVIEW_DATA_DIR`; without it the dir sits next to the git common dir. */
  dataDirOverride?: string | undefined
  readSkill?: ReadSkill
  /** The tokens releases added to the bundled templates; `ADDED_TOKENS` unless a test says. */
  addedTokens?: readonly AddedToken[]
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Can the process write where canvases go? A probe file is written and removed. Its name is
 * random and it is created with `wx`, so the probe writes over nothing.
 */
async function checkDataDir(dir: string): Promise<DoctorCheck> {
  const probe = path.join(dir, `.doctor-probe-${randomBytes(8).toString('hex')}`)
  try {
    await ensureDataDir(dir)
    await writeFile(probe, '', { encoding: 'utf8', flag: 'wx' })
    await rm(probe, { force: true })
    return { ok: true, detail: dir }
  } catch (err) {
    return { ok: false, detail: `${dir}: ${message(err)}`, hint: 'pass --data-dir <dir> to a writable place' }
  }
}

/** The personal settings, read as the server reads them: what it would skip fails here. */
async function checkSettings(dataDir: string | null): Promise<DoctorCheck> {
  if (dataDir === null) {
    return { ok: true, detail: 'no data directory, so no settings file' }
  }
  const { file, load } = createSettingsStore(dataDir)
  try {
    const { warnings } = await load()
    return warnings.length === 0
      ? { ok: true, detail: file }
      : { ok: false, detail: warnings.join('; '), hint: `edit ${file}` }
  } catch (err) {
    return { ok: false, detail: message(err), hint: `fix ${file}` }
  }
}

/** The skill the generation flow needs, in either harness's directory. */
export async function checkSkill(repoRoot: string | null, readSkill?: ReadSkill): Promise<DoctorCheck> {
  if (repoRoot === null) {
    return { ok: false, detail: 'no repository, so no skill directory to look in', hint: 'run from a clone' }
  }
  let copies: SkillCopy[]
  try {
    copies = await findSkillCopies(repoRoot, readSkill)
  } catch (err) {
    return { ok: false, detail: message(err), hint: 'reinstall the pr-review package' }
  }
  const stale = copies.filter(copy => copy.state !== 'current')
  if (stale.length > 0) {
    // `upgrade` leaves these alone. One that cannot be inspected stops it too.
    const forced = await Promise.all(
      stale.map(copy => needsForce(path.join(copy.dir, copy.skill)).catch(() => true))
    )
    const named = stale.map(copy => (copy.state === 'unreadable' ? `${copy.path}: ${copy.error}` : copy.path))
    return {
      ok: false,
      detail: `outdated, modified, or missing skill: ${named.join(', ')}`,
      // Not a plain `install-skill`: it refuses a current copy that it did not make.
      hint: forced.includes(true)
        ? 'run `pr-review install-skill --force` to replace the project skills'
        : 'run `pr-review upgrade`',
    }
  }
  if (copies.every(copy => copy.skill !== SKILL_NAME)) {
    return {
      ok: false,
      detail: `${SKILL_NAME} is in neither ${CLAUDE_SKILLS_DIR} nor ${CODEX_SKILLS_DIR}`,
      hint: 'run `pr-review install-skill`',
    }
  }
  return {
    ok: true,
    detail: copies.map(copy => copy.path).join(', '),
  }
}

/**
 * The project's own prompt templates, against every token a release up to this one added and the
 * bundled template each names as its base. Unlike `upgrade`, which names only the tokens its
 * release added, it names every missing one.
 */
export async function checkPrompts(
  repoRoot: string | null,
  version: string,
  added: readonly AddedToken[] = ADDED_TOKENS
): Promise<DoctorCheck> {
  if (repoRoot === null) {
    return { ok: true, detail: 'no repository, so no project templates' }
  }
  let config: ProjectConfig
  try {
    config = (await loadProjectConfig(repoRoot)).config
  } catch (err) {
    // An invalid file fails every other command, so this one says what is wrong with it.
    if (!(err instanceof ConfigError)) throw err
    return { ok: false, detail: err.message, hint: 'fix the file' }
  }
  const own = Object.keys(config.prompts ?? {})
  if (own.length === 0) {
    return { ok: true, detail: 'bundled templates' }
  }
  const gaps = await promptGaps(
    repoRoot,
    config.prompts,
    added.filter(t => !isNewer(t.since, version))
  )
  const notices = await templateNotices(repoRoot, config.prompts, version)
  if (gaps.length + notices.length === 0) {
    return { ok: true, detail: `own templates are based on this pr-review's: ${own.join(', ')}` }
  }
  const detail = [
    gaps.length === 0
      ? null
      : `own templates lack tokens: ${gaps.map(g => `{{${g.token}}} in ${g.file}`).join(', ')}`,
    notices.length === 0
      ? null
      : `copied from another version of pr-review's templates: ${notices.map(n => n.file).join(', ')}`,
  ]
  return {
    ok: false,
    detail: detail.filter(part => part !== null).join('; '),
    hint: [...gaps.map(describeGap), ...notices.map(n => n.message)].join('; '),
  }
}

async function checkAcpx(deps: DoctorDeps): Promise<DoctorCheck> {
  const hint = 'install with `npm install -g acpx@latest` and check `acpx --version`'
  try {
    const version = (await deps.acpxVersion())?.trim()
    return version
      ? { ok: true, detail: version }
      : { ok: false, detail: 'acpx is missing or could not report its version', hint }
  } catch (err) {
    return { ok: false, detail: message(err), hint }
  }
}

/** Runs core checks and, with allChecks, checks acpx for AI Chat. */
export async function runDoctorChecks(
  deps: DoctorDeps,
  options: { allChecks?: boolean } = {}
): Promise<DoctorReport> {
  let repoRoot: string | null = null
  let git: DoctorCheck
  try {
    repoRoot = await deps.git.topLevel()
    git = { ok: true, detail: repoRoot }
  } catch (err) {
    git = { ok: false, detail: message(err), hint: 'run from a clone or pass --repo <dir>' }
  }

  let host = GITHUB_HOST
  let origin: DoctorCheck
  try {
    const url = await deps.git.remoteUrl('origin')
    const parsed = url === null ? null : parseOriginRemote(url, readEnv(deps.env, 'PR_REVIEW_HOST'))
    if (parsed === null) {
      origin = {
        ok: false,
        detail: url === null ? 'no origin remote' : redactCredentials(url),
        hint: ORIGIN_HINT,
      }
    } else {
      host = parsed.host
      origin = { ok: true, detail: `${parsed.repo.owner}/${parsed.repo.name} (${host.label})` }
    }
  } catch (err) {
    origin = { ok: false, detail: message(err), hint: ORIGIN_HINT }
  }

  // The `gh` keys are the report's public names; for a GitLab origin they describe glab.
  const status = await deps.client(host).authStatus()
  const cli = CLI_INFO[host.cli.cli]
  const gh: DoctorCheck = status.installed
    ? { ok: true, detail: status.detail }
    : { ok: false, detail: status.detail, hint: `install it from ${cli.installUrl}` }
  const ghAuth: DoctorCheck = status.authenticated
    ? { ok: true, detail: status.detail }
    : { ok: false, detail: status.detail, hint: `run \`${cli.loginCommand}\`` }

  let dataDir: DoctorCheck
  let dir: string | null = null
  try {
    const commonDir = await deps.git.commonDir()
    dir = resolveDataDir({ override: deps.dataDirOverride, commonDir })
    dataDir = await checkDataDir(dir)
  } catch (err) {
    dataDir = { ok: false, detail: message(err), hint: 'pass --data-dir <dir>' }
  }

  const settings = await checkSettings(dataDir.ok ? dir : null)
  const skill = await checkSkill(repoRoot, deps.readSkill)
  const prompts = await checkPrompts(repoRoot, deps.version, deps.addedTokens)
  const checks: DoctorReport['checks'] = { git, origin, gh, ghAuth, dataDir, settings, skill, prompts }
  if (options.allChecks) {
    checks.acpx = await checkAcpx(deps)
  }
  return {
    ok: Object.values(checks).every(check => check.ok),
    version: deps.version,
    cli: host.cli.cli,
    checks,
  }
}
