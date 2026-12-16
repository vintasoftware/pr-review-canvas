import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test'
import { createHubApp } from '../src/hub/hub-app.js'
import { createHub } from '../src/hub/hub.js'
import type { SettingsInput } from '../src/contract/settings.js'
import { resolveVendorRoots, type VendorRoots } from '../src/server/context.js'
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

interface CachedAsset {
  headers: Array<[string, string]>
  body: Uint8Array
}

interface WorkerServer {
  origin: string
  port: number
  vendorRoots: VendorRoots
  mount: (handler: (request: Request) => Promise<Response>) => (() => void) | null
}

interface SharedPage {
  page: Page
  clearOrigin: () => Promise<void>
  close: () => Promise<void>
  dirty: boolean
  addedListeners: Array<[string, (...args: never[]) => void]>
}

interface WorkerContext {
  context: BrowserContext
  viewport: { width: number; height: number } | null
  sharedPage: SharedPage | null
  acquirePage: () => Promise<SharedPage>
  discardPage: () => Promise<void>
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
  {
    workerServer: WorkerServer
    workerContext: WorkerContext
  }
>({
  settings: [{}, { option: true }],
  workerServer: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function names.
    async ({}, use) => {
      const vendorRoots = resolveVendorRoots()
      const assetCache = new Map<string, CachedAsset>()
      let active: ((request: Request) => Promise<Response>) | null = null
      const server = serve({
        fetch: async request => {
          const handler = active
          if (handler === null) {
            return new Response('no active test server', { status: 503 })
          }
          const pathname = new URL(request.url).pathname
          if (
            request.method === 'GET' &&
            (pathname.startsWith('/static/') || pathname.startsWith('/vendor/'))
          ) {
            const hit = assetCache.get(pathname)
            if (hit !== undefined) {
              return new Response(new Uint8Array(hit.body), { status: 200, headers: hit.headers })
            }
            const response = await handler(request)
            if (response.status === 200) {
              const body = new Uint8Array(await response.arrayBuffer())
              const headers = new Headers(response.headers)
              // Static and vendored assets never change during a test run, so letting Chromium
              // cache them across tests on the worker avoids re-transferring ~115 files per test.
              headers.set('cache-control', 'public, max-age=86400, immutable')
              const entries = [...headers.entries()]
              assetCache.set(pathname, { headers: entries, body })
              return new Response(new Uint8Array(body), { status: 200, headers: entries })
            }
            return response
          }
          return handler(request)
        },
        port: 0,
        hostname: '127.0.0.1',
      })
      await once(server, 'listening')
      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('worker test server did not bind a port')
      }
      const workerServer: WorkerServer = {
        origin: `http://127.0.0.1:${address.port}`,
        port: address.port,
        vendorRoots,
        mount: handler => {
          if (active !== null) {
            return null
          }
          active = handler
          return () => {
            if (active === handler) {
              active = null
            }
          }
        },
      }
      try {
        await use(workerServer)
      } finally {
        if ('closeAllConnections' in server) {
          server.closeAllConnections()
        }
        await new Promise<void>((resolve, reject) =>
          server.close(error => (error ? reject(error) : resolve()))
        )
      }
    },
    { scope: 'worker' },
  ],
  workerContext: [
    async ({ browser, workerServer }, use, workerInfo) => {
      const viewport = workerInfo.project.use.viewport ?? null
      const context = await browser.newContext(viewport === null ? {} : { viewport })
      const state: WorkerContext = {
        context,
        viewport,
        sharedPage: null,
        async acquirePage() {
          if (state.sharedPage !== null && !state.sharedPage.page.isClosed()) {
            state.sharedPage.dirty = false
            state.sharedPage.addedListeners.length = 0
            return state.sharedPage
          }
          const page = await context.newPage()
          const cdp = await context.newCDPSession(page)
          const shared: SharedPage = {
            page,
            dirty: false,
            addedListeners: [],
            clearOrigin: async () => {
              await cdp.send('Storage.clearDataForOrigin', {
                origin: workerServer.origin,
                storageTypes: 'cookies,local_storage,session_storage,indexeddb,websql,service_workers',
              })
            },
            close: async () => {
              await cdp.detach().catch(() => undefined)
              if (!page.isClosed()) {
                await page.close()
              }
            },
          }
          // Mark the page dirty whenever a test installs persistent page-level state so the next
          // test starts on a fresh page instead of inheriting fake clocks, init scripts, or media overrides.
          const origClockInstall = page.clock.install.bind(page.clock)
          page.clock.install = (...args) => {
            shared.dirty = true
            return origClockInstall(...args)
          }
          const origAddInitScript = page.addInitScript.bind(page)
          page.addInitScript = ((...args: Parameters<Page['addInitScript']>) => {
            shared.dirty = true
            return origAddInitScript(...args)
          }) as Page['addInitScript']
          const origEmulateMedia = page.emulateMedia.bind(page)
          page.emulateMedia = (...args) => {
            shared.dirty = true
            return origEmulateMedia(...args)
          }
          const origExposeFunction = page.exposeFunction.bind(page)
          page.exposeFunction = (...args) => {
            shared.dirty = true
            return origExposeFunction(...args)
          }
          const origExposeBinding = page.exposeBinding.bind(page)
          page.exposeBinding = (...args) => {
            shared.dirty = true
            return origExposeBinding(...args)
          }
          const origSetExtraHeaders = page.setExtraHTTPHeaders.bind(page)
          page.setExtraHTTPHeaders = (...args) => {
            shared.dirty = true
            return origSetExtraHeaders(...args)
          }
          const origOn = page.on.bind(page)
          page.on = ((event: string, listener: (...args: never[]) => void) => {
            shared.addedListeners.push([event, listener])
            return origOn(event as never, listener as never)
          }) as Page['on']
          const origAddListener = page.addListener.bind(page)
          page.addListener = ((event: string, listener: (...args: never[]) => void) => {
            shared.addedListeners.push([event, listener])
            return origAddListener(event as never, listener as never)
          }) as Page['addListener']
          state.sharedPage = shared
          return shared
        },
        async discardPage() {
          const prev = state.sharedPage
          state.sharedPage = null
          if (prev !== null) {
            await prev.close()
          }
        },
      }
      try {
        await use(state)
      } finally {
        await state.discardPage()
        await context.close()
      }
    },
    { scope: 'worker' },
  ],
  context: async ({ browser, workerContext, viewport, hasTouch, isMobile }, use) => {
    const customContext =
      hasTouch === true ||
      isMobile === true ||
      viewport?.width !== workerContext.viewport?.width ||
      viewport?.height !== workerContext.viewport?.height
    const context = customContext
      ? await browser.newContext({
          ...(viewport === undefined ? {} : { viewport }),
          ...(hasTouch === undefined ? {} : { hasTouch }),
          ...(isMobile === undefined ? {} : { isMobile }),
        })
      : workerContext.context
    try {
      await use(context)
    } finally {
      if (customContext) {
        await context.close()
      } else {
        await context.clearCookies()
        await context.clearPermissions()
        await context.unrouteAll({ behavior: 'ignoreErrors' })
      }
    }
  },
  page: async ({ context, workerContext }, use, testInfo) => {
    if (context !== workerContext.context) {
      await use(await context.newPage())
      return
    }
    const shared = await workerContext.acquirePage()
    try {
      await use(shared.page)
    } finally {
      for (const [event, listener] of shared.addedListeners) {
        shared.page.off(event as never, listener as never)
      }
      shared.addedListeners.length = 0
      for (const p of context.pages()) {
        if (p !== shared.page && !p.isClosed()) {
          await p.close()
        }
      }
      if (!shared.page.isClosed()) {
        await shared.page.unrouteAll({ behavior: 'ignoreErrors' })
        await shared.clearOrigin().catch(() => undefined)
      }
      if (shared.dirty || shared.page.isClosed() || testInfo.status !== testInfo.expectedStatus) {
        await workerContext.discardPage()
      } else {
        if (workerContext.viewport !== null) {
          const size = shared.page.viewportSize()
          if (
            size?.width !== workerContext.viewport.width ||
            size?.height !== workerContext.viewport.height
          ) {
            await shared.page.setViewportSize(workerContext.viewport)
          }
        }
        await shared.page.goto('about:blank')
      }
    }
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

/**
 * Serves PR 42 on the worker's shared HTTP server (falling back to a dedicated port if a test
 * mounts a second server at once), with `settings` saved first; `stop` fails the test if the page
 * threw or a request 500ed. The login is octocat, who opened the pull request, unless
 * `opts.login` names another.
 */
async function startServer(
  page: Page,
  workerServer: WorkerServer,
  extra: Partial<TestContextOptions> = {},
  settings: SettingsInput = {},
  opts: { login?: string } = {}
): Promise<{ url: string; t: TestContext; stop: () => Promise<void> }> {
  const errors: string[] = []
  const onPageError = (error: Error) => errors.push(error.message)
  const onResponse = (response: { status: () => number; url: () => string }) => {
    if (response.status() >= 500) {
      errors.push(`${response.status()} ${new URL(response.url()).pathname}`)
    }
  }
  page.on('pageerror', onPageError)
  page.on('response', onResponse)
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
    vendorRoots: workerServer.vendorRoots,
    ...extra,
  })
  await t.ctx.settings.write(settings)
  // Closing the server drops the sockets, not the handlers: a request the page fired and the test
  // never waited for (a rebuild of `derived/` behind a reload or refresh) keeps writing into the
  // data dir. `stop` waits for every handler to return before that dir is removed, or `rm` races
  // the write and fails with ENOTEMPTY.
  // Served as the shared server serves it: under the project's base path, behind the hub's front.
  let port = workerServer.port
  const hub = await createHub({ registry: t.dataDir, load: async () => t.ctx, log: () => undefined })
  // As `open` does: with the shell's environment, so the project runs under it.
  await hub.register({ repoRoot: t.ctx.config.repoRoot, env: process.env })
  const app = createHubApp({
    hub,
    home: t.dataDir,
    token: 'test-token',
    version: t.ctx.version,
    port: () => port,
    staticDir: t.ctx.staticDir,
    vendorRoots: t.ctx.vendorRoots,
    log: () => undefined,
  })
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
  const unmount = workerServer.mount(fetch)
  let dedicated: ReturnType<typeof serve> | null = null
  let origin = workerServer.origin
  if (unmount === null) {
    dedicated = serve({ fetch, port: 0, hostname: '127.0.0.1' })
    await once(dedicated, 'listening')
    const address = dedicated.address()
    if (address === null || typeof address === 'string') {
      throw new Error('test server did not bind a port')
    }
    port = address.port
    origin = `http://127.0.0.1:${address.port}`
  }
  const stop = async (): Promise<void> => {
    // Detach page listeners before unmounting so background polls (e.g. /settled) that fire
    // while the page is still open during fixture teardown do not record teardown 503s.
    page.off('pageerror', onPageError)
    page.off('response', onResponse)
    try {
      unmount?.()
      hub.close()
      if (dedicated !== null) {
        if ('closeAllConnections' in dedicated) {
          dedicated.closeAllConnections()
        }
        await new Promise<void>((resolve, reject) =>
          dedicated!.close(error => (error ? reject(error) : resolve()))
        )
      }
      if (inFlight.size > 0) {
        await new Promise<void>(resolve => settled.push(resolve))
      }
    } finally {
      await t.cleanup()
    }
    expect(errors).toEqual([])
  }
  return { url: `${origin}${t.ctx.config.basePath}review/42`, t, stop }
}
