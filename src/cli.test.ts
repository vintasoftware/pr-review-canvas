// @vitest-environment node
// The one-shot commands over a real throwaway repository, as `pr-review <command>` runs them.
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { main } from './cli.js'
import { execGit } from './git/git.js'
import { makeTempDir } from './testing/fakes.js'

let dir: string
let repo: string

beforeEach(async () => {
  dir = await realpath(await makeTempDir('pr-review-cli-'))
  repo = path.join(dir, 'widgets')
  await mkdir(repo)
  await execGit(repo, ['init', '-q', '-b', 'main'])
  await execGit(repo, ['remote', 'add', 'origin', 'git@github.com:acme/widgets.git'])
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

/** Runs the CLI and returns its exit code and what it wrote. */
async function run(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const written = { stdout: '', stderr: '' }
  for (const stream of ['stdout', 'stderr'] as const) {
    vi.spyOn(process[stream], 'write').mockImplementation(chunk => {
      written[stream] += String(chunk)
      return true
    })
  }
  return { code: await main(argv), ...written }
}

it('fails on an invalid project config, naming the value and how to go on', async () => {
  await writeFile(
    path.join(repo, 'pr-review.config.yml'),
    'sharing:\n  canvasComment: false\n  viewerLink: true\n'
  )
  // publish is a command the skill runs, so its error is the JSON line on stdout.
  const { code, stdout } = await run(['publish', '--repo', repo, '--data-dir', path.join(dir, 'data')])
  expect(code).toBe(1)
  expect(JSON.parse(stdout)).toEqual({
    error: {
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/^pr-review\.config\.yml is invalid: sharing\.viewerLink: /),
      hint: 'fix the file, then try again',
    },
  })
})

it("prints the project config's warnings on stderr", async () => {
  await writeFile(path.join(repo, 'pr-review.config.yml'), 'tests:\n  patterns: []\n')
  const { stderr } = await run(['validate', '--repo', repo, '--data-dir', path.join(dir, 'data')])
  expect(stderr).toContain('warning: pr-review.config.yml: "tests.patterns" is empty')
})

it('stops on a settings.yml with a key it does not know, and warns about a chat key before 0.6.0', async () => {
  const data = path.join(dir, 'data')
  await mkdir(data)
  await writeFile(path.join(data, 'settings.yml'), 'canvasComent: false\n')
  const stopped = await run(['validate', '--repo', repo, '--data-dir', data])
  expect(stopped.code).toBe(1)
  expect(stopped.stdout + stopped.stderr).toContain(
    'settings.yml is invalid: (root): Unrecognized key: \\"canvasComent\\"'
  )
  vi.restoreAllMocks()
  await writeFile(path.join(data, 'settings.yml'), 'agent: codex\n')
  const { stderr } = await run(['validate', '--repo', repo, '--data-dir', data])
  expect(stderr).toContain('warning: settings.yml: "agent" is now "chatAgent"')
})

it('prints no warning when the project config is valid', async () => {
  await writeFile(path.join(repo, 'pr-review.config.yml'), 'sharing:\n  viewerLink: false\n')
  const { stderr } = await run(['validate', '--repo', repo, '--data-dir', path.join(dir, 'data')])
  expect(stderr).not.toContain('warning:')
})
