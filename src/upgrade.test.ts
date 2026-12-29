// @vitest-environment node
import { appendFile, cp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type CliIo, outputMode, splitCommonFlags } from './commands.js'
import { PROMPTS_DIR } from './paths.js'
import { baseLine } from './prompt-bases.js'
import {
  CLAUDE_SKILLS_DIR,
  CODEX_SKILLS_DIR,
  findSkillCopies,
  installBundledSkills,
  listBundledSkills,
  SKILLS_ROOT,
} from './review/install-skill.js'
import { makeTempDir } from './testing/fakes.js'
import { type CommandResult, planUpgrade, runUpgrade, type UpgradeDeps } from './upgrade.js'
import { isNewer } from './version.js'

const NAME = '@vintasoftware/pr-review-canvas'
const BUNDLED = await listBundledSkills()
/** Every bundled skill's copy under `dir`, in install order. */
const copiesIn = (dir: string): string[] => BUNDLED.map(name => `${dir}/${name}`)
/** The companions that an upgrade adds beside a canvas skill copy. */
const companionsIn = (dir: string): string[] =>
  BUNDLED.filter(name => name !== 'pr-review-canvas').map(name => `${dir}/${name}`)

let tmp: string
let repo: string
let globalRoot: string
let packageRoot: string
/** The acpx PATH runs when it came from `npm install -g`: a file inside the global package. */
let globalAcpx: string

beforeEach(async () => {
  tmp = await realpath(await makeTempDir('pr-review-upgrade-'))
  repo = path.join(tmp, 'repo')
  globalRoot = path.join(tmp, 'global')
  packageRoot = path.join(globalRoot, NAME)
  await mkdir(repo, { recursive: true })
  await mkdir(packageRoot, { recursive: true })
  globalAcpx = path.join(globalRoot, 'acpx', 'dist', 'cli.js')
  await mkdir(path.dirname(globalAcpx), { recursive: true })
  await writeFile(globalAcpx, '')
})
afterEach(() => rm(tmp, { recursive: true, force: true }))

interface Fake {
  deps: UpgradeDeps
  calls: string[]
}

/**
 * A machine with npm on it. `npm view` answers from `latest` (a missing name is one npm cannot
 * find), and `npm install -g` changes what is installed, so the next look sees the new version.
 * `runInstalled` runs the real upgrade as whatever pr-review version is installed by then.
 */
function fake(opts: {
  version?: string
  latest?: Record<string, string>
  /** The installed acpx version; null means acpx is not on PATH. */
  acpx?: string | null
  acpxPath?: string
  confirm?: boolean | null
  /** npm install fails with this stderr. */
  failInstall?: string
  /** The installed pr-review prints something other than its report. */
  garbledInstalled?: boolean
  packageRoot?: string
  repoRoot?: string | null
  /** `npm root -g` fails. */
  noGlobalRoot?: boolean
  /** The tokens every pr-review version on this machine says releases added. */
  addedTokens?: UpgradeDeps['addedTokens']
}): Fake {
  const calls: string[] = []
  const installed: Record<string, string | null> = {
    [NAME]: opts.version ?? '0.5.0',
    acpx: opts.acpx === undefined ? '0.13.2' : opts.acpx,
  }
  const ok = (stdout: string): CommandResult => ({ ok: true, stdout, stderr: '' })
  const depsFor = (version: string): UpgradeDeps => ({
    packageName: NAME,
    version,
    packageRoot: opts.packageRoot ?? packageRoot,
    repoRoot: opts.repoRoot === undefined ? repo : opts.repoRoot,
    acpxVersion: async () => installed['acpx'] ?? null,
    acpxPath: installed['acpx'] === null ? null : (opts.acpxPath ?? globalAcpx),
    run: async (_file, args) => {
      calls.push(args.join(' '))
      if (args[0] === 'view') {
        const latest = opts.latest?.[args[1] ?? '']
        return latest === undefined ? { ok: false, stdout: '', stderr: 'E404' } : ok(`${latest}\n`)
      }
      if (args[0] === 'root') {
        return opts.noGlobalRoot ? { ok: false, stdout: '', stderr: 'EACCES' } : ok(`${globalRoot}\n`)
      }
      if (opts.failInstall !== undefined) return { ok: false, stdout: '', stderr: opts.failInstall }
      const [pkg, to] = (args[2] ?? '').split(/@(?=[^@]*$)/)
      installed[pkg ?? ''] = to ?? null
      return ok('')
    },
    runInstalled: async args => {
      calls.push(`pr-review ${installed[NAME]} ${args.join(' ')}`)
      if (opts.garbledInstalled) return { ok: false, stdout: 'Segmentation fault', stderr: 'boom' }
      // What cli.ts does with the arguments: the command name, the output mode on the pipe
      // execFile gives the child, then the common flags.
      const [command = '', ...commandArgs] = args
      const { json, rest: flags } = outputMode(command, commandArgs, false)
      const { repo: childRepo, rest } = splitCommonFlags(flags)
      const child = capture(json)
      const code =
        command === 'upgrade' && (childRepo ?? null) === (opts.repoRoot === undefined ? repo : opts.repoRoot)
          ? await runUpgrade(depsFor(installed[NAME] ?? ''), rest, child.io)
          : 2
      return { ok: code === 0, stdout: child.out.join('\n'), stderr: child.err.join('\n') }
    },
    confirm: async () => (opts.confirm === undefined ? true : opts.confirm),
    ...(opts.addedTokens === undefined ? {} : { addedTokens: opts.addedTokens }),
  })
  return { deps: depsFor(installed[NAME] ?? ''), calls }
}

function capture(json = true): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  return { io: { stdout: line => out.push(line), stderr: line => err.push(line), json }, out, err }
}

async function installCopies(): Promise<void> {
  await installBundledSkills({
    targets: [
      { kind: 'claude', dir: path.join(repo, CLAUDE_SKILLS_DIR) },
      { kind: 'codex', dir: path.join(repo, CODEX_SKILLS_DIR) },
    ],
  })
}

describe('isNewer', () => {
  it.each([
    ['0.19.1', '0.13.2', true],
    ['1.2.10', '1.2.9', true],
    ['1.2.1', '1.2', true],
    ['1.2', '1.2.0', false],
    ['0.5.0', '0.5.0', false],
    ['0.4.0', '0.5.0', false],
    ['v1.0.0', '0.9.9', true],
    ['1.0.0-beta.1', '1.0.0', false],
    ['garbage', '1.0.0', false],
  ])('%s over %s is %s', (candidate, current, expected) => {
    expect(isNewer(candidate, current)).toBe(expected)
  })
})

describe('planUpgrade', () => {
  it('plans pr-review, acpx, then every skill copy, since a new pr-review can ship a new skill', async () => {
    await installCopies()
    const { deps } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.19.1' } })
    expect((await planUpgrade(deps)).steps).toEqual([
      { kind: 'package', name: NAME, from: '0.5.0', to: '0.6.0' },
      { kind: 'acpx', name: 'acpx', from: '0.13.2', to: '0.19.1' },
      {
        kind: 'skill',
        paths: [...copiesIn(CLAUDE_SKILLS_DIR), ...copiesIn(CODEX_SKILLS_DIR)],
      },
    ])
  })

  it('leaves a pr-review that is not the global npm install to the user', async () => {
    const { deps } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, packageRoot: tmp })
    const plan = await planUpgrade(deps)
    expect(plan.steps).toEqual([])
    expect(plan.notes).toContain(
      `${NAME} 0.6.0 is out, but the copy in use (${tmp}) is not the global npm install; update it the way you installed it`
    )
    expect(plan.notes).toContain('acpx 0.13.2 is up to date')
  })

  it('leaves an acpx that did not come from npm install -g to the user', async () => {
    const elsewhere = path.join(tmp, 'pnpm', 'acpx')
    await mkdir(path.dirname(elsewhere), { recursive: true })
    await writeFile(elsewhere, '')
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, acpxPath: elsewhere })
    const plan = await planUpgrade(deps)
    expect(plan.steps).toEqual([])
    expect(plan.notes).toContain(
      `acpx 0.19.1 is out, but the copy in use (${elsewhere}) is not the global npm install; update it the way you installed it`
    )
  })

  it('plans nothing it cannot confirm when npm does not answer', async () => {
    const { deps } = fake({ latest: {} })
    const plan = await planUpgrade({
      ...deps,
      run: async () => ({ ok: false, stdout: '', stderr: 'npm: not found' }),
    })
    expect(plan.steps).toEqual([])
    expect(plan.notes).toEqual([
      `${NAME}: could not read the latest version from npm`,
      'acpx: could not read the latest version from npm',
      'the project has no copy of the skill; run `pr-review install-skill` to add one',
    ])
  })

  it('upgrades nothing in place when npm has no global root', async () => {
    const { deps } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.19.1' }, noGlobalRoot: true })
    expect((await planUpgrade(deps)).steps).toEqual([])
  })

  it('has no skill to look at outside a repository', async () => {
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.13.2' } })
    const plan = await planUpgrade({ ...deps, repoRoot: null })
    expect(plan.notes).toContain('not in a repository, so no project skill to refresh')
  })

  it('suggests installing acpx instead of upgrading one that is missing', async () => {
    const { deps } = fake({ latest: { [NAME]: '0.5.0' }, acpx: null })
    const plan = await planUpgrade(deps)
    expect(plan.steps).toEqual([])
    expect(plan.notes).toContain('acpx is not installed; AI Chat needs it: npm install -g acpx@latest')
  })

  it('plans only the stale skill copy when the package stays', async () => {
    await installCopies()
    await appendFile(path.join(repo, CODEX_SKILLS_DIR, 'pr-review-canvas', 'SKILL.md'), '\nedited\n')
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, acpx: '0.19.1' })
    expect((await planUpgrade(deps)).steps).toEqual([
      { kind: 'skill', paths: [`${CODEX_SKILLS_DIR}/pr-review-canvas`] },
    ])
  })
})

describe('runUpgrade', () => {
  it('asks, installs, refreshes the skill, and says to commit it', async () => {
    await installCopies()
    await appendFile(path.join(repo, CLAUDE_SKILLS_DIR, 'pr-review-canvas', 'SKILL.md'), '\nold\n')
    const { deps, calls } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' } })
    const { io, out, err } = capture()

    expect(await runUpgrade(deps, [], io)).toBe(0)
    expect(calls).toContain('install -g acpx@0.19.1')
    expect((await findSkillCopies(repo)).every(copy => copy.state === 'current')).toBe(true)
    expect(err.join('\n')).toContain(
      `Commit and push ${CLAUDE_SKILLS_DIR}/pr-review-canvas so your team gets it.`
    )
    expect(JSON.parse(out[0] ?? '')).toMatchObject({ applied: true, ok: true })
  })

  it('hands the skill to the new pr-review after upgrading itself', async () => {
    await installCopies()
    await appendFile(path.join(repo, CODEX_SKILLS_DIR, 'pr-review-canvas', 'SKILL.md'), '\nold\n')
    const { deps, calls } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.19.1' } })
    const { io, out, err } = capture()

    expect(await runUpgrade(deps, [], io)).toBe(0)
    expect(calls).toContain(
      `pr-review 0.6.0 upgrade --yes --json --from 0.5.0 --only acpx,skill --repo ${repo}`
    )
    expect((await findSkillCopies(repo)).every(copy => copy.state === 'current')).toBe(true)
    expect(JSON.parse(out[0] ?? '').steps).toEqual([
      { kind: 'package', name: NAME, from: '0.5.0', to: '0.6.0', status: 'done' },
      { kind: 'acpx', name: 'acpx', from: '0.13.2', to: '0.19.1', status: 'done' },
      { kind: 'skill', paths: [`${CODEX_SKILLS_DIR}/pr-review-canvas`], status: 'done' },
    ])
    expect(err.filter(line => line.startsWith('The project skill changed.'))).toEqual([
      `The project skill changed. Commit and push ${CODEX_SKILLS_DIR}/pr-review-canvas so your team gets it.`,
    ])
  })

  it('still refreshes the skill with the current pr-review when its own install fails', async () => {
    await installCopies()
    await appendFile(path.join(repo, CODEX_SKILLS_DIR, 'pr-review-canvas', 'SKILL.md'), '\nold\n')
    const { deps, calls } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, failInstall: 'EACCES' })
    const { io, out } = capture()

    expect(await runUpgrade(deps, ['--yes'], io)).toBe(1)
    expect(calls.some(call => call.startsWith('pr-review '))).toBe(false)
    expect((await findSkillCopies(repo)).every(copy => copy.state === 'current')).toBe(true)
    expect(JSON.parse(out[0] ?? '').steps).toEqual([
      { kind: 'package', name: NAME, from: '0.5.0', to: '0.6.0', status: 'failed', detail: 'EACCES' },
      { kind: 'skill', paths: [`${CODEX_SKILLS_DIR}/pr-review-canvas`], status: 'done' },
    ])
  })

  it('reports a new pr-review that does not answer as a failed skill step', async () => {
    await installCopies()
    const { deps } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, garbledInstalled: true })
    const { io, out } = capture()
    expect(await runUpgrade(deps, ['--yes'], io)).toBe(1)
    expect(JSON.parse(out[0] ?? '').steps.at(-1)).toEqual({
      kind: 'skill',
      paths: [],
      status: 'failed',
      detail: 'the new pr-review did not report a result; run `pr-review upgrade` again\nboom',
    })
  })

  it('changes nothing when the answer is no, or when there is no one to ask', async () => {
    for (const answer of [false, null]) {
      const { deps, calls } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, confirm: answer })
      const { io, out, err } = capture()
      expect(await runUpgrade(deps, [], io)).toBe(0)
      expect(calls.some(call => call.startsWith('install'))).toBe(false)
      expect(JSON.parse(out[0] ?? '')).toMatchObject({ applied: false })
      expect(err.at(-1)).toBe(
        answer === null ? 'Nothing changed. Re-run with --yes to apply.' : 'Nothing changed.'
      )
    }
  })

  it('applies without asking under --yes', async () => {
    const { deps, calls } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, confirm: null })
    expect(await runUpgrade(deps, ['--yes'], capture().io)).toBe(0)
    expect(calls).toContain('install -g acpx@0.19.1')
  })

  it('leaves a stale skill directory it did not make, and says how to replace it', async () => {
    const handMade = path.join(repo, CLAUDE_SKILLS_DIR, 'pr-review-canvas')
    await mkdir(handMade, { recursive: true })
    await writeFile(path.join(handMade, 'SKILL.md'), '---\nname: pr-review-canvas\n---\nmine\n')
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.13.2' } })
    const { io, out, err } = capture()
    expect(await runUpgrade(deps, ['--yes'], io)).toBe(1)
    // The companions are the installer's own, so they are written beside the hand-made copy.
    expect(JSON.parse(out[0] ?? '').steps).toEqual([
      {
        kind: 'skill',
        paths: companionsIn(CLAUDE_SKILLS_DIR),
        status: 'failed',
        detail: `not a managed copy, left alone: ${CLAUDE_SKILLS_DIR}/pr-review-canvas; run \`pr-review install-skill --force\` to replace it`,
      },
    ])
    expect(err.some(line => line.startsWith('The project skill changed.'))).toBe(true)
  })

  it('refreshes a stale copy beside one another tool made, which it leaves as it is', async () => {
    const claude = path.join(repo, CLAUDE_SKILLS_DIR)
    await installCopies()
    await rm(claude, { recursive: true })
    await cp(SKILLS_ROOT, claude, { recursive: true })
    await appendFile(path.join(repo, CODEX_SKILLS_DIR, 'pr-review-canvas', 'SKILL.md'), '\nold\n')
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.13.2' } })
    const { io, out } = capture()
    expect(await runUpgrade(deps, ['--yes'], io)).toBe(0)
    expect(JSON.parse(out[0] ?? '').steps).toEqual([
      { kind: 'skill', paths: [`${CODEX_SKILLS_DIR}/pr-review-canvas`], status: 'done' },
    ])
    expect(await readFile(path.join(claude, 'pr-review-canvas', 'SKILL.md'), 'utf8')).toBe(
      await readFile(path.join(SKILLS_ROOT, 'pr-review-canvas', 'SKILL.md'), 'utf8')
    )
  })

  it('hands off without --repo outside a repository', async () => {
    const { deps, calls } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.19.1' }, repoRoot: null })
    expect(await runUpgrade(deps, ['--yes'], capture().io)).toBe(0)
    expect(calls).toContain('pr-review 0.6.0 upgrade --yes --json --from 0.5.0 --only acpx')
    expect(calls).toContain('install -g acpx@0.19.1')
  })

  it('hands off with no step left, so the new pr-review checks without planning again', async () => {
    const { deps, calls } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, repoRoot: null })
    expect(await runUpgrade(deps, ['--yes'], capture().io)).toBe(0)
    expect(calls.filter(call => call.startsWith('pr-review '))).toEqual([
      'pr-review 0.6.0 upgrade --yes --json --from 0.5.0 --only ',
    ])
    // The new pr-review takes no step, so it asks npm nothing.
    expect(calls.filter(call => call === 'root -g')).toHaveLength(1)
  })

  it('names the tokens the new pr-review added that the project’s own templates lack', async () => {
    await mkdir(path.join(repo, 'review-prompts'), { recursive: true })
    await writeFile(path.join(repo, 'review-prompts', 'format.md'), '## Attention points\n\nno token here\n')
    await writeFile(
      path.join(repo, 'pr-review.config.yml'),
      'prompts:\n  generation-format.md: review-prompts/format.md\n'
    )
    const addedTokens = [
      { since: '0.5.0', template: 'generation-format.md', token: 'MAX_POINTS' },
      { since: '0.6.0', template: 'generation-format.md', token: 'RESOLVED' },
    ] as const
    const { deps } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, addedTokens })
    const { io, out, err } = capture()
    expect(await runUpgrade(deps, ['--yes'], io)).toBe(0)
    // Only the token added after 0.5.0: the copy was made from 0.5.0 or later, or dropped it on purpose.
    const gap = {
      since: '0.6.0',
      template: 'generation-format.md',
      token: 'RESOLVED',
      file: 'review-prompts/format.md',
      heading: '## Attention points',
    }
    expect(JSON.parse(out[0] ?? '').prompts).toEqual([gap])
    expect(err).toContain(
      '  - add {{RESOLVED}} to review-prompts/format.md under "## Attention points", where pr-review 0.6.0\'s generation-format.md has it'
    )
    // Run at the new version with nothing to do, it names the tokens that version added.
    const current = fake({ version: '0.6.0', latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, addedTokens })
    const again = capture()
    expect(await runUpgrade(current.deps, [], again.io)).toBe(0)
    expect(JSON.parse(again.out[0] ?? '').prompts).toEqual([gap])
  })

  it('still names the missing tokens when the plan is declined or cannot be asked', async () => {
    await mkdir(path.join(repo, 'review-prompts'), { recursive: true })
    await writeFile(path.join(repo, 'review-prompts', 'format.md'), '## Attention points\n\nno token here\n')
    await writeFile(
      path.join(repo, 'pr-review.config.yml'),
      'prompts:\n  generation-format.md: review-prompts/format.md\n'
    )
    const addedTokens = [{ since: '0.6.0', template: 'generation-format.md', token: 'RESOLVED' }] as const
    const gap = {
      since: '0.6.0',
      template: 'generation-format.md',
      token: 'RESOLVED',
      file: 'review-prompts/format.md',
      heading: '## Attention points',
    }
    for (const answer of [false, null]) {
      // Running 0.6.0 with an acpx upgrade pending, which the user declines.
      const { deps } = fake({
        version: '0.6.0',
        latest: { [NAME]: '0.6.0', acpx: '0.19.1' },
        confirm: answer,
        addedTokens,
      })
      const { io, out, err } = capture()
      expect(await runUpgrade(deps, [], io)).toBe(0)
      expect(JSON.parse(out[0] ?? '')).toMatchObject({ applied: false, prompts: [gap] })
      expect(err).toContain(
        '  - add {{RESOLVED}} to review-prompts/format.md under "## Attention points", where pr-review 0.6.0\'s generation-format.md has it'
      )
      expect(err.at(-1)).toBe(
        answer === null ? 'Nothing changed. Re-run with --yes to apply.' : 'Nothing changed.'
      )
    }
  })

  it('does not call everything current while a template lacks a token', async () => {
    await installCopies()
    await mkdir(path.join(repo, 'review-prompts'), { recursive: true })
    // Copied from this version's bundled template, so the missing token is all there is to say.
    const bundled = await readFile(path.join(PROMPTS_DIR, 'generation-format.md'), 'utf8')
    await writeFile(
      path.join(repo, 'review-prompts', 'format.md'),
      `${baseLine('generation-format.md', '0.6.0', bundled)}\n## Attention points\n\nno token here\n`
    )
    await writeFile(
      path.join(repo, 'pr-review.config.yml'),
      'prompts:\n  generation-format.md: review-prompts/format.md\n'
    )
    const { deps } = fake({
      version: '0.6.0',
      latest: { [NAME]: '0.6.0', acpx: '0.19.1' },
      acpx: '0.19.1',
      addedTokens: [{ since: '0.6.0', template: 'generation-format.md', token: 'RESOLVED' }],
    })
    const { io, err } = capture(false)
    expect(await runUpgrade(deps, [], io)).toBe(0)
    expect(err).not.toContain('Everything is up to date.')
    expect(err.at(-1)).toBe('Nothing to upgrade; update your templates as above.')
    expect(err.at(-2)).toMatch(/^ {2}- add \{\{RESOLVED\}\} to review-prompts\/format\.md/)
  })

  it('says an invalid project config left the own templates unchecked', async () => {
    await writeFile(path.join(repo, 'pr-review.config.yml'), 'sharing:\n  viewerLink: true\n')
    const { deps } = fake({ version: '0.6.0', latest: { [NAME]: '0.6.0', acpx: '0.19.1' }, acpx: '0.19.1' })
    const { io, err } = capture(false)
    expect(await runUpgrade(deps, [], io)).toBe(0)
    expect(err.at(-1)).toBe('Nothing to upgrade; update your templates as above.')
    expect(err.at(-2)).toMatch(
      /^ {2}- pr-review\.config\.yml is invalid: sharing\.viewerLink: .*, so your own prompt templates were not checked; fix the file$/
    )
  })

  it('names the own templates copied from another version, as the new pr-review sees them', async () => {
    await mkdir(path.join(repo, 'review-prompts'), { recursive: true })
    await writeFile(
      path.join(repo, 'review-prompts', 'format.md'),
      '<!-- pr-review-canvas 0.5.0 generation-format.md 000000000000 -->\nmine\n'
    )
    await writeFile(
      path.join(repo, 'pr-review.config.yml'),
      'prompts:\n  generation-format.md: review-prompts/format.md\n'
    )
    const { deps } = fake({ latest: { [NAME]: '0.6.0', acpx: '0.13.2' }, addedTokens: [] })
    const { io, out, err } = capture()
    expect(await runUpgrade(deps, ['--yes'], io)).toBe(0)
    // The new pr-review's own bundled template and version, reported back through the hand-off.
    const bundled = await readFile(path.join(PROMPTS_DIR, 'generation-format.md'), 'utf8')
    const message =
      "review-prompts/format.md: pr-review's generation-format.md changed after 0.5.0, the version this copy counts as copied from. " +
      'Merge what you want from https://github.com/vintasoftware/pr-review-canvas/compare/v0.5.0...v0.6.0, ' +
      `then make \`${baseLine('generation-format.md', '0.6.0', bundled)}\` its first line`
    expect(JSON.parse(out[0] ?? '').templates).toEqual([{ file: 'review-prompts/format.md', message }])
    expect(err).toContain("Your own prompt templates were copied from another version of pr-review's:")
    expect(err).toContain(`  - ${message}`)
  })

  it('checks and runs only the kinds of step --only names, without querying npm for excluded ones', async () => {
    await installCopies()
    await appendFile(path.join(repo, CODEX_SKILLS_DIR, 'pr-review-canvas', 'SKILL.md'), '\nold\n')
    const { deps, calls } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' } })
    const { io, out } = capture()
    expect(await runUpgrade(deps, ['--yes', '--only', 'skill'], io)).toBe(0)
    expect(calls).toEqual([])
    const report = JSON.parse(out[0] ?? '')
    expect(report.steps).toEqual([
      { kind: 'skill', paths: [`${CODEX_SKILLS_DIR}/pr-review-canvas`], status: 'done' },
    ])
    expect(report.notes).toEqual([])
  })

  it('refuses an --only it does not know', async () => {
    const { deps } = fake({ latest: {} })
    await expect(runUpgrade(deps, ['--only', 'skill,everything'], capture().io)).rejects.toThrow(
      '--only takes a comma list of package, acpx, skill; got "skill,everything"'
    )
  })

  it('names the install that failed when npm says nothing', async () => {
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, failInstall: '' })
    const { io, out } = capture()
    expect(await runUpgrade(deps, ['--yes'], io)).toBe(1)
    expect(JSON.parse(out[0] ?? '').steps[0]).toMatchObject({
      status: 'failed',
      detail: 'npm install failed',
    })
  })

  it('reports a failed install and exits 1', async () => {
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, failInstall: 'npm ERR! EACCES' })
    const { io, out } = capture()
    expect(await runUpgrade(deps, ['-y'], io)).toBe(1)
    expect(JSON.parse(out[0] ?? '')).toMatchObject({
      applied: true,
      ok: false,
      steps: [{ kind: 'acpx', status: 'failed', detail: 'npm ERR! EACCES' }],
    })
  })

  it('prints only text for a person at a terminal', async () => {
    await installCopies()
    const upgrading = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' } })
    const applied = capture(false)
    expect(await runUpgrade(upgrading.deps, [], applied.io)).toBe(0)
    expect(applied.out).toEqual([])
    expect(applied.err).toContain('  done: upgrade acpx 0.13.2 -> 0.19.1 (npm install -g acpx@0.19.1)')
    expect(applied.err.at(-1)).toBe('Upgrade complete.')

    const failing = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, failInstall: 'npm ERR! EACCES' })
    const failed = capture(false)
    expect(await runUpgrade(failing.deps, [], failed.io)).toBe(1)
    expect(failed.out).toEqual([])
    expect(failed.err.at(-1)).toBe('Upgrade finished with failed steps; see above.')

    const declined = capture(false)
    expect(await runUpgrade(fake({ latest: { acpx: '0.19.1' }, confirm: false }).deps, [], declined.io)).toBe(
      0
    )
    expect(declined.out).toEqual([])
    expect(declined.err.at(-1)).toBe('Nothing changed.')

    const current = capture(false)
    const noSteps = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, acpx: '0.19.1' })
    expect(await runUpgrade(noSteps.deps, [], current.io)).toBe(0)
    expect(current.out).toEqual([])
  })

  it('says so when everything is current', async () => {
    await installCopies()
    const { deps } = fake({ latest: { [NAME]: '0.5.0', acpx: '0.19.1' }, acpx: '0.19.1' })
    const { io, out, err } = capture()
    expect(await runUpgrade(deps, [], io)).toBe(0)
    expect(err.at(-1)).toBe('Everything is up to date.')
    expect(JSON.parse(out[0] ?? '')).toEqual({
      applied: false,
      steps: [],
      notes: expect.any(Array),
      prompts: [],
      templates: [],
    })
  })
})
