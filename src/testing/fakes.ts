// In-memory fakes for the two process boundaries (git, gh) and a test AppContext over a temp
// data dir. Tests build real stores on the real filesystem; only the processes are faked.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import type { AgentRunner } from '../acpx/acpx.js'
import type { CheckoutGit } from '../chat/checkouts.js'
import type { RuntimeConfig } from '../config.js'
import { GITHUB_HOST, type Host } from '../host/host.js'
import type { ReviewArtifact } from '../contract/review-artifact.js'
import { type CommitKeyedLines, execGitIn, type Git, GitError, type GitExec } from '../git/git.js'
import { prBaseRef } from '../git/pr-refs.js'
import { type CapabilityProbe, createCapabilityProbe } from '../host/capabilities.js'
import { type CliResponse, HostCliError, type HostClient } from '../host/client.js'
import { basePathOf, projectSlug, worktreeOf } from '../hub/slug.js'
import { DEFAULT_PROJECT_CONFIG, type LoadedProjectConfig } from '../project-config.js'
import {
  type AppContext,
  type CloneShared,
  createChatSet,
  createCloneShared,
  createContextGeneration,
  createStores,
  STATIC_DIR,
  type VendorRoots,
} from '../server/context.js'
import { createFakeRunner } from './fake-runner.js'
import { fakePendingReview } from './github-pending.js'

export interface FakeGitOptions {
  refs?: Record<string, string>
  mergeBases?: Record<string, string>
  diffs?: Record<string, string>
  /** `<sha>:<path>` → content */
  blobs?: Record<string, string>
  topLevel?: string
  commonDir?: string
  /** The checkout's own git dir; the common dir, a main checkout's, when omitted. */
  gitDir?: string
  remotes?: Record<string, string>
  /** `<sha>` → author name; unknown commits answer 'someone'. */
  authors?: Record<string, string>
  /** `<a>..<b>` → true when a is an ancestor of b; unlisted pairs are not ancestors. */
  ancestors?: Record<string, boolean>
  /** `<a>..<b>` → how many commits b is ahead of a; unlisted pairs count 0. */
  counts?: Record<string, number>
  /** Commits the fake origin serves when they are fetched by sha. */
  fetchable?: string[]
  /** The checked-out branch; null stands for a detached HEAD. */
  branch?: string | null
  /** The commit `snapshotWorktree` answers with; null means the working tree matches HEAD. */
  snapshot?: string | null
  /** `<ref>` → what it points at, short form; unlisted refs are not symbolic. */
  symbolicRefs?: Record<string, string>
  /** `git config user.name`. */
  user?: string | null
  /** The email `git var GIT_AUTHOR_IDENT` names. */
  email?: string | null
  /** `<from>..<to>` → the commits of that range with keyed lines, oldest first. */
  keyedLines?: Record<string, CommitKeyedLines[]>
}

export interface FakeGit extends Git {
  calls: string[][]
  options: FakeGitOptions
}

/** The id git gives a blob: the SHA-1 of `blob <size>\0` and the content. */
export function gitBlobId(content: Buffer): string {
  return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')
}

export function createFakeGit(options: FakeGitOptions = {}): FakeGit {
  const calls: string[][] = []
  // The ref table lives on the options, so a test that repoints a ref -- a push mid-test -- is
  // seen here. `moveFakeHead` is the way to do that.
  options.refs ??= {}
  const refs = options.refs
  const shas = new Set(Object.values(refs))
  const fail = (args: string[], msg: string): never => {
    throw new GitError(args, msg, 128)
  }
  return {
    calls,
    options,
    revParse: async ref => {
      calls.push(['rev-parse', ref])
      const sha = refs[ref] ?? (shas.has(ref) ? ref : undefined)
      return sha ?? fail(['rev-parse', ref], 'fatal: Needed a single revision')
    },
    mergeBase: async (a, b) => {
      calls.push(['merge-base', a, b])
      return (
        options.mergeBases?.[`${a}..${b}`] ?? fail(['merge-base', a, b], 'fatal: Not a valid object name')
      )
    },
    commitExists: async sha => {
      calls.push(['cat-file', '-e', sha])
      // Refs may be repointed after creation, as a test moves a pull request's head.
      return (
        shas.has(sha) ||
        Object.values(refs).includes(sha) ||
        Object.values(options.mergeBases ?? {}).includes(sha)
      )
    },
    isAncestor: async (a, b) => {
      calls.push(['merge-base', '--is-ancestor', a, b])
      return options.ancestors?.[`${a}..${b}`] === true
    },
    countCommitsBetween: async (a, b) => {
      calls.push(['rev-list', '--count', `${a}..${b}`])
      return options.counts?.[`${a}..${b}`] ?? 0
    },
    diff: async (base, head) => {
      calls.push(['diff', base, head])
      return options.diffs?.[`${base}..${head}`] ?? fail(['diff', base, head], 'fatal: bad revision')
    },
    fetch: async (remote, refspecs) => {
      calls.push(['fetch', remote, ...refspecs])
      for (const spec of refspecs) {
        const m = /^\+?([^:]+):(.+)$/.exec(spec)
        if (m === null) {
          // A bare sha: the fake origin serves it when it is on the fetchable list.
          if (options.fetchable?.includes(spec) === true) {
            shas.add(spec)
          }
          continue
        }
        const from = m[1] === undefined ? undefined : refs[m[1]]
        if (from !== undefined && m[2] !== undefined) {
          refs[m[2]] = from
        }
      }
    },
    show: async (ref, p) => {
      calls.push(['show', `${ref}:${p}`])
      const content = options.blobs?.[`${ref}:${p}`]
      return content === undefined ? null : Buffer.from(content, 'utf8')
    },
    blobSize: async (ref, p) => {
      calls.push(['cat-file', '-s', `${ref}:${p}`])
      const content = options.blobs?.[`${ref}:${p}`]
      return content === undefined ? null : Buffer.byteLength(content, 'utf8')
    },
    hashObject: async file => {
      calls.push(['hash-object', file])
      const content = await readFile(file).catch(() => null)
      return content === null ? null : gitBlobId(content)
    },
    blobId: async (ref, p) => {
      calls.push(['ls-tree', ref, p])
      const content = options.blobs?.[`${ref}:${p}`]
      return content === undefined ? null : gitBlobId(Buffer.from(content, 'utf8'))
    },
    commitAuthor: async ref => {
      calls.push(['log', '-1', '--format=%an', ref])
      const sha = refs[ref] ?? ref
      return options.authors?.[sha] ?? 'someone'
    },
    topLevel: async () => {
      calls.push(['rev-parse', '--show-toplevel'])
      return options.topLevel ?? fail(['rev-parse', '--show-toplevel'], 'fatal: not a git repository')
    },
    commonDir: async () => {
      calls.push(['rev-parse', '--git-common-dir'])
      return options.commonDir ?? fail(['rev-parse', '--git-common-dir'], 'fatal: not a git repository')
    },
    gitDir: async () => {
      calls.push(['rev-parse', '--git-dir'])
      return (
        options.gitDir ?? options.commonDir ?? fail(['rev-parse', '--git-dir'], 'fatal: not a git repository')
      )
    },
    remoteUrl: async name => {
      calls.push(['remote', 'get-url', name])
      return options.remotes?.[name] ?? null
    },
    symbolicRef: async name => {
      calls.push(['symbolic-ref', name])
      return options.symbolicRefs?.[name] ?? null
    },
    configuredUser: async () => {
      calls.push(['config', 'user.name'])
      return options.user ?? null
    },
    authorEmail: async () => {
      calls.push(['var', 'GIT_AUTHOR_IDENT'])
      return options.email ?? null
    },
    commitKeyedLines: async (from, to, key) => {
      calls.push(['log', `--keyed=${key}`, `${from}..${to}`])
      return options.keyedLines?.[`${from}..${to}`] ?? []
    },
    currentBranch: async () => {
      calls.push(['symbolic-ref', 'HEAD'])
      return options.branch === undefined ? 'feature' : options.branch
    },
    firstExistingRef: async wanted => {
      calls.push(['rev-parse', ...wanted])
      return wanted.find(ref => refs[ref] !== undefined) ?? null
    },
    snapshotWorktree: async () => {
      // The commands the real adapter runs, so a test that asserts on `calls` reads the truth.
      calls.push(['add', '-A'], ['write-tree'])
      const sha = options.snapshot ?? null
      if (sha !== null) {
        shas.add(sha)
        calls.push(['commit-tree', sha])
      }
      return sha
    },
    anchorCommit: async sha => {
      calls.push(['update-ref', sha])
    },
  }
}

/** A push that moved a fake pull request's head, as `moveFakeHead` applies it. */
export interface FakeHeadMove {
  /** The commit the head now points at. */
  headSha: string
  /** The merge base of the new head; the same one as before unless the base branch moved too. */
  mergeBaseSha: string
  /** The new head's diff against that merge base. */
  diff: string
  /** Commits the new head is ahead of, by sha: it contains each of them, that many commits back. */
  ahead?: Record<string, number>
}

/**
 * Repoints a fake pull request's head and updates every table that has to move with it: the ref,
 * the merge base, the diff, and the ancestry and commit counts of the commits left behind. A
 * mid-test push is one call, instead of four `Object.assign`s that can disagree.
 *
 * The pull request is #42 on GitHub, the one every test moves. Its refs are the two `fetchPrRefs`
 * reads, so a test cannot move a ref that nothing fetches.
 */
export function moveFakeHead(git: FakeGit, move: FakeHeadMove): void {
  const number = 42
  // The tables are edited in place: the fake reads the ones it was built with.
  const o = git.options
  const refs = (o.refs ??= {})
  const mergeBases = (o.mergeBases ??= {})
  const diffs = (o.diffs ??= {})
  const ancestors = (o.ancestors ??= {})
  const counts = (o.counts ??= {})
  refs[GITHUB_HOST.remoteHeadRef(number)] = move.headSha
  mergeBases[`${prBaseRef(number)}..${move.headSha}`] = move.mergeBaseSha
  diffs[`${move.mergeBaseSha}..${move.headSha}`] = move.diff
  for (const [sha, commitsBehind] of Object.entries(move.ahead ?? {})) {
    ancestors[`${sha}..${move.headSha}`] = true
    counts[`${sha}..${move.headSha}`] = commitsBehind
  }
}

/** What a fake REST path answers: a JSON body, a body computed from the query params, or a throw. */
export type FakeGhRoute =
  | { kind: 'json'; body: unknown }
  | { kind: 'handler'; handler: (params: Record<string, string>) => unknown }
  | { kind: 'error'; error: Error }

export const ghJson = (body: unknown): FakeGhRoute => ({ kind: 'json', body })
export const ghHandler = (handler: (params: Record<string, string>) => unknown): FakeGhRoute => ({
  kind: 'handler',
  handler,
})
export const ghError = (error: Error): FakeGhRoute => ({ kind: 'error', error })

/** What a fake POST answers: a JSON body computed from the posted payload, or a throw. */
export type FakePostRoute =
  | { kind: 'json'; handler: (body: unknown) => unknown }
  | { kind: 'error'; error: Error }

export const ghPost = (handler: (body: unknown) => unknown): FakePostRoute => ({ kind: 'json', handler })
export const ghPostError = (error: Error): FakePostRoute => ({ kind: 'error', error })

export interface FakeGhOptions {
  /** `path` → route; unknown paths answer like GitHub's 404. */
  routes?: Record<string, FakeGhRoute>
  /** `path` → what `gh api -i` answers. */
  rawRoutes?: Record<string, CliResponse | Error>
  /** `path` → what a POST answers. */
  postRoutes?: Record<string, FakePostRoute>
  /** GraphQL pages in call order, apart from the calls about the reader's pending review. */
  graphql?: Array<unknown | Error>
  /** The reader's pending review; they have none when unset. */
  pending?: ReturnType<typeof fakePendingReview>
  auth?: { installed: boolean; authenticated: boolean; detail: string }
  /** What `gh auth token` answers; null means no login. */
  token?: string | null
}

export interface FakeGh extends HostClient {
  calls: Array<{
    kind: 'api' | 'raw' | 'post' | 'graphql' | 'auth'
    path: string
    params: Record<string, string | number>
    body?: unknown
  }>
}

export function createFakeGh(options: FakeGhOptions = {}): FakeGh {
  const calls: FakeGh['calls'] = []
  const pending = options.pending ?? fakePendingReview('')
  let gqlCall = 0
  return {
    calls,
    api: async (p, params = {}) => {
      calls.push({ kind: 'api', path: p, params })
      const route = options.routes?.[p]
      if (route === undefined) {
        throw new HostCliError('gh', p, 'gh: Not Found (HTTP 404)', 1)
      }
      switch (route.kind) {
        case 'json':
          return route.body
        case 'handler':
          return route.handler(params)
        case 'error':
          throw route.error
      }
    },
    apiWithHeaders: async p => {
      calls.push({ kind: 'raw', path: p, params: {} })
      const route = options.rawRoutes?.[p]
      if (route === undefined) {
        throw new HostCliError('gh', p, 'gh: Not Found (HTTP 404)', 1)
      }
      if (route instanceof Error) {
        throw route
      }
      return route
    },
    post: async (p, body) => {
      calls.push({ kind: 'post', path: p, params: {}, body })
      const route = options.postRoutes?.[p]
      if (route === undefined) {
        throw new HostCliError('gh', p, 'gh: Not Found (HTTP 404)', 1)
      }
      if (route.kind === 'error') {
        throw route.error
      }
      return route.handler(body)
    },
    graphql: async (query, variables) => {
      calls.push({ kind: 'graphql', path: query.slice(0, 20), params: variables })
      if (/states: PENDING|PullRequestReview/.test(query)) {
        return pending.graphql(query, variables)
      }
      const page = options.graphql?.[gqlCall++]
      if (page === undefined) {
        throw new HostCliError('gh', 'graphql', 'no more pages', 1)
      }
      if (page instanceof Error) {
        throw page
      }
      return page
    },
    authStatus: async () => {
      calls.push({ kind: 'auth', path: 'auth status', params: {} })
      return options.auth ?? { installed: true, authenticated: true, detail: 'Logged in to github.com' }
    },
    authToken: async () => {
      calls.push({ kind: 'auth', path: 'auth token', params: {} })
      return options.token === undefined ? 'gh-test-token' : options.token
    },
  }
}

export const TEST_REPO = { owner: 'acme', name: 'widgets' }

export interface FakeCheckoutGit extends CheckoutGit {
  calls: string[][]
}

/**
 * Review checkouts without git: a checkout is a folder holding a `HEAD` file with its commit.
 * `fail` makes every add and move throw, as a full disk would; `delayMs` makes them take a while,
 * as a large repository does.
 */
export function createFakeCheckoutGit(options: { fail?: string; delayMs?: number } = {}): FakeCheckoutGit {
  const calls: string[][] = []
  const write = async (dir: string, sha: string): Promise<void> => {
    if (options.delayMs !== undefined) {
      await new Promise(resolve => setTimeout(resolve, options.delayMs))
    }
    if (options.fail !== undefined) {
      throw new GitError(['worktree', 'add'], options.fail, 128)
    }
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'HEAD'), sha)
  }
  return {
    calls,
    add: async (dir, sha) => {
      calls.push(['add', dir, sha])
      await write(dir, sha)
    },
    move: async (dir, sha) => {
      calls.push(['move', dir, sha])
      await write(dir, sha)
    },
    head: async dir => {
      try {
        return (await readFile(path.join(dir, 'HEAD'), 'utf8')).trim()
      } catch {
        return null
      }
    },
    remove: async dir => {
      calls.push(['remove', dir])
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** A test that does not expect an outbound request fails loudly instead of reaching the network. */
const notFetched: typeof fetch = input => {
  throw new Error(`unexpected fetch: ${String(input)}`)
}

export interface TestContextOptions {
  git?: Git
  gh?: HostClient
  /** The forge the context serves; GitHub unless a test says otherwise. */
  host?: Host
  capabilities?: CapabilityProbe
  fetch?: typeof fetch
  fixtureArtifact?: ReviewArtifact | null
  projectConfig?: LoadedProjectConfig
  runner?: AgentRunner
  /** The git behind review checkouts; a fake that makes folders by default. */
  checkoutGit?: CheckoutGit
  /** `serve --agent/--model` for this context. */
  chatOverrides?: RuntimeConfig['chatOverrides']
  /**
   * The checkout's folder, `/repo` by default, which names it on the server as the real config
   * does: the main checkout of `/repo/.git` is `acme/widgets`, any other folder a worktree of it.
   */
  repoRoot?: string
  /** A data dir to share with another context, as the worktrees of one clone do; a fresh one by default. */
  dataDir?: string
  /** The part shared with the other worktrees of the clone; one of the context's own by default. */
  clone?: CloneShared
  now?: () => Date
  vendorRoots?: VendorRoots
}

export interface TestContext {
  ctx: AppContext
  dataDir: string
  cleanup: () => Promise<void>
}

export async function makeTempDir(prefix = 'pr-review-test-'): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix))
}

/** The variables a `git commit` sets for its hooks, which name who the commit is by. */
const IDENTITY_ENV_VARS = [
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_AUTHOR_DATE',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'GIT_COMMITTER_DATE',
]

/**
 * Git for a throwaway repository whose commits must be by the people its own config names. Under
 * the pre-commit hook, the outer commit's identity is in the environment and would win over that
 * config, so it is taken out.
 */
export const execGitAsRepoConfig: GitExec = execGitIn(
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !IDENTITY_ENV_VARS.includes(name)))
)

/** A full AppContext with real stores under a fresh temp data dir. */
export async function makeTestContext(opts: TestContextOptions = {}): Promise<TestContext> {
  const dataDir = opts.dataDir ?? (await makeTempDir())
  const repoRoot = opts.repoRoot ?? '/repo'
  const commonDir = '/repo/.git'
  // Any other folder is a linked worktree, whose git dir git names after the folder.
  const gitDir = repoRoot === '/repo' ? commonDir : path.join(commonDir, 'worktrees', path.basename(repoRoot))
  const worktree = worktreeOf(gitDir, commonDir)
  const slug = projectSlug(TEST_REPO, worktree)
  const config: RuntimeConfig = {
    port: 3010,
    repoRoot,
    commonDir,
    dataDir,
    repo: TEST_REPO,
    host: opts.host ?? GITHUB_HOST,
    worktree,
    slug,
    basePath: basePathOf(slug),
    fixtureCanvasPath: null,
    chatOverrides: opts.chatOverrides ?? {},
  }
  const git = opts.git ?? createFakeGit()
  const now = opts.now ?? (() => new Date('2026-09-10T12:00:00.000Z'))
  const gh = opts.gh ?? createFakeGh()
  const stores = createStores(dataDir, config, git, now)
  const clone = opts.clone ?? createCloneShared(config, now, opts.checkoutGit ?? createFakeCheckoutGit())
  const parts: Omit<AppContext, 'generation'> = {
    log: () => undefined,
    clone,
    config,
    projectConfig: opts.projectConfig ?? { config: DEFAULT_PROJECT_CONFIG, warnings: [], source: null },
    git,
    gh,
    capabilities:
      opts.capabilities ?? createCapabilityProbe(() => config.host.probeCapabilities(gh, TEST_REPO), now),
    fetch: opts.fetch ?? notFetched,
    ...stores,
    ...createChatSet(
      config,
      opts.runner ?? createFakeRunner(),
      stores,
      now,
      git,
      clone,
      opts.projectConfig?.config.prompts
    ),
    now,
    version: '0.0.0-test',
    staticDir: STATIC_DIR,
    vendorRoots: opts.vendorRoots ?? {
      diff: '/nonexistent/diff',
      marked: '/nonexistent/marked.js',
      dompurify: '/nonexistent/purify.js',
      hljs: '/nonexistent/hljs.js',
      mermaid: '/nonexistent/mermaid',
    },
    fixtureArtifact: opts.fixtureArtifact ?? null,
  }
  const ctx: AppContext = {
    ...parts,
    generation: createContextGeneration(parts, clone.generationLane, () => ctx),
  }
  // A data dir the caller shares belongs to the caller, who removes it once.
  const cleanup =
    opts.dataDir === undefined ? () => rm(dataDir, { recursive: true, force: true }) : async () => {}
  return { ctx, dataDir, cleanup }
}

export interface FakeTerminal {
  output: Writable
  /** Everything written so far, without color codes: the text a person sees. */
  text: () => string
}

/**
 * A terminal `columns` wide, for the commands that wrap their text to the stream they write to.
 * Without `columns` it is a pipe.
 */
export function createFakeTerminal(columns?: number): FakeTerminal {
  let written = ''
  const output = new Writable({
    write(chunk, _encoding, callback) {
      written += String(chunk)
      callback()
    },
  })
  if (columns !== undefined) Object.defineProperty(output, 'columns', { value: columns })
  return { output, text: () => stripVTControlCharacters(written) }
}
