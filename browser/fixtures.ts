import { once } from 'node:events'
import { serve } from '@hono/node-server'
import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
  type Request as PageRequest,
} from '@playwright/test'
import { createHubApp } from '../src/hub/hub-app.js'
import { createHub } from '../src/hub/hub.js'
import type { SettingsInput } from '../src/contract/settings.js'
import { resolveVendorRoots } from '../src/server/context.js'
import { DEFAULT_PROJECT_CONFIG } from '../src/project-config.js'
import { createFakeRunner, type FakeRunnerOptions } from '../src/testing/fake-runner.js'
import {
  createFakeCheckoutGit,
  ghHandler,
  ghJson,
  ghPost,
  makeTestContext,
  type TestContext,
  type TestContextOptions,
} from '../src/testing/fakes.js'
import { fakePendingReview } from '../src/testing/github-pending.js'
import {
  GH_ISSUE_COMMENTS,
  GH_REVIEW_COMMENTS,
  ghFor42,
  gitFor42,
  gitFor42WithMarkdown,
  HEAD_SHA,
  markdownArtifact,
  syntheticArtifact,
} from '../src/testing/synthetic.js'

export { expect } from '@playwright/test'

/** What a chat-enabled server is built with: how the fake agent and the fake checkout behave. */
export interface ChatServerOptions {
  runner?: FakeRunnerOptions
  checkout?: { delayMs?: number; fail?: string; gate?: Promise<void> }
  /** Runs against the server's context before the page loads, e.g. to save settings. */
  setup?: (t: TestContext) => Promise<void>
  /** Serve PR 42 with no canvas, so the page starts on the empty screen. */
  noCanvas?: boolean
  /** The reader's login; octocat, who opened PR 42, when unset. */
  login?: string
}

/** A review server with AI Chat on, driven by a fake agent and fake review checkouts. */
export interface ChatServer {
  url: string
  ctx: TestContext['ctx']
}

const POSTED_INLINE = ghPost(body => ({
  ...GH_REVIEW_COMMENTS[0],
  ...(body as Record<string, unknown>),
  id: 5001,
  html_url: 'https://github.com/acme/widgets/pull/42#discussion_r5001',
}))

/** One server per worker, so its browser context keeps the static files cached. A test sets `fetch`. */
interface WorkerServer {
  port: number
  fetch: (request: Request) => Promise<Response>
}
const noTest = async () => new Response('no active test', { status: 503 })

/** Contexts the next test cannot take: touch ones, and ones given a clock, init script or media. */
const spent = new WeakSet<BrowserContext>()

async function newPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  const marks =
    <A extends unknown[], R>(run: (...args: A) => R) =>
    (...args: A): R => {
      spent.add(context)
      return run(...args)
    }
  page.clock.install = marks(page.clock.install.bind(page.clock))
  page.addInitScript = marks(page.addInitScript.bind(page))
  page.emulateMedia = marks(page.emulateMedia.bind(page))
  page.reload = reloadAfterWrites(page)
  return page
}

/**
 * The page shows most changes before the server has saved them, and a reload in between reads the old
 * state. So this `reload` first waits until each write has its answer, or the start of one that streams.
 */
function reloadAfterWrites(page: Page): Page['reload'] {
  const reload = page.reload.bind(page)
  const waiting = new Set<PageRequest>()
  // The context's events, since the page's listeners are removed between tests.
  const context = page.context()
  context.on('request', request => {
    if (request.method() !== 'GET') waiting.add(request)
  })
  context.on('response', response => waiting.delete(response.request()))
  context.on('requestfailed', request => waiting.delete(request))
  // A write that a navigation cut off never reports an end.
  page.on('domcontentloaded', () => waiting.clear())
  return async options => {
    // The page answers after it has reported the requests of the last key or click.
    await page.evaluate(() => undefined)
    await expect
      .poll(() => [...waiting].map(r => `${r.method()} ${r.url()}`), 'writes without an answer')
      .toEqual([])
    return reload(options)
  }
}

export const test = base.extend<
  {
    /** Personal settings the server saves before the page opens, as the settings dialog would. */
    settings: SettingsInput
    reviewUrl: string
    /** PR #42 with a review of one comment that the reader began on GitHub's page. */
    githubReview: { url: string; pending: ReturnType<typeof fakePendingReview> }
    /** PR #42 with a Markdown guide changed too, for its rendered view. */
    markdownUrl: string
    reviewerUrl: string
    selfReviewUrl: string
    noChatUrl: string
    chatServer: (options?: ChatServerOptions) => Promise<ChatServer>
  },
  { workerServer: WorkerServer; shared: { context: BrowserContext | null } }
>({
  settings: [{}, { option: true }],
  workerServer: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function names.
    async ({}, use) => {
      const state: WorkerServer = { port: 0, fetch: noTest }
      const server = serve({
        fetch: async request => {
          const response = await state.fetch(request)
          if (response.ok && /^\/(static|vendor)\//.test(new URL(request.url).pathname)) {
            response.headers.set('cache-control', 'max-age=86400, immutable')
          }
          return response
        },
        port: 0,
        hostname: '127.0.0.1',
        // A socket kept from the last test must not close under the next one's `route.fetch`.
        serverOptions: { keepAliveTimeout: 0 },
      })
      await once(server, 'listening')
      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('test server did not bind a port')
      }
      state.port = address.port
      await use(state)
      if ('closeAllConnections' in server) server.closeAllConnections()
      server.close()
    },
    { scope: 'worker' },
  ],
  shared: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function names.
    async ({}, use) => {
      const shared: { context: BrowserContext | null } = { context: null }
      await use(shared)
      await shared.context?.close()
    },
    { scope: 'worker' },
  ],
  /**
   * The worker's context, for its cache of static files. A touch test takes one of its own, and one a
   * test spent is replaced: a fake clock belongs to the context, so closing its page leaves it running.
   */
  context: async ({ browser, shared, hasTouch }, use) => {
    const context = (hasTouch ? null : shared.context) ?? (await browser.newContext())
    if (hasTouch) spent.add(context)
    else shared.context = context
    await use(context)
    if (spent.has(context)) {
      if (shared.context === context) shared.context = null
      return context.close()
    }
    const [page, ...others] = context.pages()
    await Promise.all(others.map(other => other.close()))
    if (page !== undefined) {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.evaluate(() => (localStorage.clear(), sessionStorage.clear())).catch(() => undefined)
      for (const event of ['pageerror', 'response', 'request', 'dialog'] as const)
        page.removeAllListeners(event)
      await page.goto('about:blank')
      await page.mouse.move(0, 0)
    }
    await context.clearCookies()
    await context.clearPermissions()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
  },
  page: async ({ context, viewport }, use) => {
    const page = context.pages()[0] ?? (await newPage(context))
    if (viewport) await page.setViewportSize(viewport)
    await use(page)
  },
  chatServer: async ({ page, settings, workerServer }, use) => {
    const stops: Array<() => Promise<void>> = []
    await use(async (options = {}) => {
      const server = await startServer(
        page,
        workerServer,
        {
          projectConfig: {
            config: { ...DEFAULT_PROJECT_CONFIG, chat: { ...DEFAULT_PROJECT_CONFIG.chat, enabled: true } },
            warnings: [],
            source: null,
          },
          runner: createFakeRunner(options.runner),
          checkoutGit: createFakeCheckoutGit(options.checkout),
          ...(options.noCanvas ? { fixtureArtifact: null } : {}),
        },
        settings,
        options
      )
      stops.push(server.stop)
      await options.setup?.(server.t)
      return { url: server.url, ctx: server.t.ctx }
    })
    for (const stop of stops) {
      await stop()
    }
  },
  /** PR #42 with AI Chat turned off, so the side pane holds the review alone. */
  noChatUrl: async ({ page, settings, workerServer }, use) => {
    const server = await startServer(
      page,
      workerServer,
      {
        projectConfig: {
          config: { ...DEFAULT_PROJECT_CONFIG, chat: { ...DEFAULT_PROJECT_CONFIG.chat, enabled: false } },
          warnings: [],
          source: null,
        },
      },
      settings
    )
    try {
      await use(server.url)
    } finally {
      await server.stop()
    }
  },
  reviewUrl: async ({ page, settings, workerServer }, use) => {
    const server = await startServer(page, workerServer, {}, settings)
    try {
      await use(server.url)
    } finally {
      await server.stop()
    }
  },
  githubReview: async ({ page, settings, workerServer }, use) => {
    const reviews = 'repos/acme/widgets/pulls/42/reviews'
    const summary = {
      id: 7001,
      user: { login: 'octocat' },
      body: '',
      html_url: 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001',
    }
    const pending = fakePendingReview(HEAD_SHA)
    await pending.graphql('addPullRequestReviewThread', {
      path: 'src/app.ts',
      line: 5,
      body: 'Begun on GitHub',
    })
    const gh = ghFor42({
      pending,
      routes: {
        [reviews]: ghHandler(() =>
          pending.github.review === null ? [] : [{ ...summary, state: 'PENDING' }]
        ),
        [`${reviews}/7001/comments`]: ghHandler(() =>
          pending.github.threads.map(t => ({
            ...GH_REVIEW_COMMENTS[0],
            id: t.comments.nodes[0]!.databaseId,
            body: t.comments.nodes[0]!.body,
            path: t.path,
            line: t.line,
            original_line: t.line,
          }))
        ),
      },
      postRoutes: {
        [`${reviews}/7001/events`]: ghPost(() => {
          pending.submit()
          return { ...summary, state: 'COMMENTED' }
        }),
      },
    })
    const server = await startServer(page, workerServer, { gh }, settings)
    try {
      await use({ url: server.url, pending })
    } finally {
      await server.stop()
    }
  },
  markdownUrl: async ({ page, settings, workerServer }, use) => {
    const server = await startServer(
      page,
      workerServer,
      { git: gitFor42WithMarkdown(), fixtureArtifact: markdownArtifact() },
      settings
    )
    try {
      await use(server.url)
    } finally {
      await server.stop()
    }
  },
  /** PR #42 served to a reviewer who is not its author. */
  reviewerUrl: async ({ page, settings, workerServer }, use) => {
    const server = await startServer(page, workerServer, {}, settings, { login: 'reviewer' })
    try {
      await use(server.url)
    } finally {
      await server.stop()
    }
  },
  /** PR #42 with a published canvas, served to its author, who may settle its points. */
  selfReviewUrl: async ({ page, settings, workerServer }, use) => {
    let shared: Record<string, unknown> | null = null
    const share = ghPost(body => {
      shared = {
        ...GH_ISSUE_COMMENTS[0],
        ...(body as object),
        id: 6001,
        html_url: 'https://github.com/acme/widgets/pull/42#issuecomment-6001',
      }
      return shared
    })
    const server = await startServer(
      page,
      workerServer,
      {
        gh: ghFor42({
          routes: {
            'repos/acme/widgets/issues/42/comments': ghHandler(() =>
              shared === null ? GH_ISSUE_COMMENTS : [...GH_ISSUE_COMMENTS, shared]
            ),
          },
          postRoutes: {
            'repos/acme/widgets/pulls/42/comments': POSTED_INLINE,
            'repos/acme/widgets/issues/42/comments': share,
            'repos/acme/widgets/issues/comments/6001': share,
          },
        }),
        fixtureArtifact: null,
      },
      settings
    )
    try {
      const artifact = syntheticArtifact()
      await server.t.ctx.canvases.write(artifact.pr.headSha, artifact, {
        formatVersion: 1,
        tool: { name: 'pr-review', version: '0.0.0-test' },
        repo: artifact.pr.repo,
        prNumber: 42,
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
        baseRef: 'main',
        headRef: 'feat/b',
        generatedAt: artifact.generatedAt,
        generator: artifact.generator,
      })
      await use(server.url)
    } finally {
      await server.stop()
    }
  },
})

/** How far the page scrolls sideways, which none should: wide code scrolls inside its own box. */
export const sideways = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/**
 * Serves PR 42 on the worker's server, with `settings` saved first; `stop` fails the test if the page
 * threw, a request 500ed, or the page ends wider than its window. The login is octocat, who opened
 * the pull request, unless `opts.login` names another.
 */
async function startServer(
  page: Page,
  workerServer: WorkerServer,
  extra: Partial<TestContextOptions> = {},
  settings: SettingsInput = {},
  opts: { login?: string } = {}
): Promise<{ url: string; t: TestContext; stop: () => Promise<void> }> {
  const errors: string[] = []
  let stopped = false
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (!stopped && response.status() >= 500) {
      errors.push(`${response.status()} ${new URL(response.url()).pathname}`)
    }
  })
  let submitted: Array<Record<string, unknown>> = []
  const t = await makeTestContext({
    git: gitFor42(),
    gh: ghFor42({
      routes: {
        ...(opts.login === undefined ? {} : { user: ghJson({ login: opts.login }) }),
        'repos/acme/widgets/pulls/42/reviews/7001/comments': ghHandler(() =>
          submitted.map(
            ({ line: _line, start_line: _start, side: _side, original_line: _original, ...c }) => ({
              ...c,
              position: 17,
            })
          )
        ),
        'repos/acme/widgets/pulls/42/comments': ghHandler(() => [...GH_REVIEW_COMMENTS, ...submitted]),
        'repos/acme/widgets/pulls/comments/8001': ghHandler(() => submitted[0]),
        'repos/acme/widgets/pulls/comments/8002': ghHandler(() => submitted[1]),
      },
      postRoutes: {
        'repos/acme/widgets/pulls/42/reviews': ghPost(body => {
          const input = body as {
            comments?: Array<Record<string, unknown>>
            event: string
            commit_id: string
          }
          submitted = (input.comments ?? []).map((comment, index) => ({
            ...GH_REVIEW_COMMENTS[0],
            ...comment,
            id: 8001 + index,
            pull_request_review_id: 7001,
            commit_id: input.commit_id,
            original_line: comment['line'],
            original_start_line: comment['start_line'] ?? null,
            html_url: `https://github.com/acme/widgets/pull/42#discussion_r${8001 + index}`,
          }))
          return {
            id: 7001,
            state: 'COMMENTED',
            html_url: 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001',
          }
        }),
        'repos/acme/widgets/pulls/42/comments': POSTED_INLINE,
      },
    }),
    fixtureArtifact: syntheticArtifact(),
    vendorRoots: resolveVendorRoots(),
    ...extra,
  })
  await t.ctx.settings.write(settings)
  // Served as the shared server serves it: under the project's base path, behind the hub's front.
  const hub = await createHub({ registry: t.dataDir, load: async () => t.ctx, log: () => undefined })
  // As `open` does: with the shell's environment, so the project runs under it.
  await hub.register({ repoRoot: t.ctx.config.repoRoot, env: process.env })
  const app = createHubApp({
    hub,
    home: t.dataDir,
    token: 'test-token',
    version: t.ctx.version,
    port: () => workerServer.port,
    staticDir: t.ctx.staticDir,
    vendorRoots: t.ctx.vendorRoots,
    log: () => undefined,
  })
  // A request the page fired and the test never waited for (a rebuild of `derived/` behind a reload
  // or refresh) keeps writing into the data dir. `stop` waits for every handler to return before that
  // dir is removed, or `rm` races the write and fails with ENOTEMPTY.
  const inFlight = new Set<Request>()
  const settled: Array<() => void> = []
  const fetch = async (request: Request): Promise<Response> => {
    inFlight.add(request)
    try {
      return await app.fetch(request)
    } finally {
      inFlight.delete(request)
      if (inFlight.size === 0) settled.splice(0).forEach(resolve => resolve())
    }
  }
  if (workerServer.fetch !== noTest) throw new Error('a test can serve one project at a time')
  workerServer.fetch = fetch
  const origin = `http://127.0.0.1:${workerServer.port}`
  const stop = async (): Promise<void> => {
    stopped = true
    workerServer.fetch = noTest
    let wider = 0
    try {
      if (!page.isClosed()) wider = await sideways(page)
      hub.close()
      if (inFlight.size > 0) {
        await new Promise<void>(resolve => settled.push(resolve))
      }
    } finally {
      await t.cleanup()
    }
    expect(errors).toEqual([])
    expect(wider, 'the page is wider than its window').toBe(0)
  }
  return { url: `${origin}${t.ctx.config.basePath}review/42`, t, stop }
}
