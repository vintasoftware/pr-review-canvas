import { buildCanvasComment, readCanvasComment } from '../src/canvas/comment.js'
import { buildCanvasZipName } from '../src/canvas/name.js'
import { buildCanvasZip, readCanvasZip, zipCanvas } from '../src/canvas/zip.js'
import type { PrBundle, ReviewBodyResponse, StateResponse } from '../src/contract/api.js'
import type { CanvasManifest } from '../src/contract/canvas-manifest.js'
import type { ReviewArtifact } from '../src/contract/review-artifact.js'
import type { SettleResponse } from '../src/contract/self-review.js'
import { VIEWER_REVIEW_BODY_FOOTER } from '../src/review/review-body.js'
import { tallyCanvas } from '../src/review/self-review.js'
import { createStateStore } from '../src/store/state-store.js'
import { fakePendingReview } from '../src/testing/github-pending.js'
import {
  ACCENTED_DIFF,
  BASE_SHA,
  GH_ISSUE_COMMENTS,
  GH_PULL,
  GH_REVIEW_COMMENTS,
  HEAD_SHA,
  MARKDOWN_BLOBS,
  publishedSyntheticArtifact,
  RUN_PATH_MARKS,
  SYNTHETIC_DIFF,
} from '../src/testing/synthetic.js'
import { withMarks } from '../static/js/progress.js'
import type { BrowserGithub } from './github-client.js'
import { browserState } from './review-state.js'
import { createViewerApi } from './viewer-api.js'

const OLD_HEAD = 'c'.repeat(40)
const target = { owner: 'acme', repo: 'widgets', number: 42 }
const now = () => new Date('2026-11-19T12:00:00Z')

function manifest(over: Partial<CanvasManifest> = {}): CanvasManifest {
  return {
    formatVersion: 1,
    tool: { name: 'pr-review', version: '0.11.1' },
    repo: { owner: 'acme', name: 'widgets' },
    prNumber: 42,
    headSha: HEAD_SHA,
    mergeBaseSha: BASE_SHA,
    baseRef: 'main',
    headRef: 'feat/b',
    generatedAt: '2026-11-18T10:00:00.000Z',
    generator: { agent: 'claude', harness: 'claude-code', attempts: 1 },
    ...over,
  }
}

/** The canvas comment `pr-review publish` posts for a canvas of `m`, linking `viewerUrl` if given. */
function canvasComment(m: CanvasManifest, id = 3001, viewerUrl?: string) {
  const artifact = {
    ...publishedSyntheticArtifact(),
    pr: { ...publishedSyntheticArtifact().pr, headSha: m.headSha, number: m.prNumber ?? 42 },
  }
  const bytes = buildCanvasZip(m, artifact)
  // Named for acme/widgets, as discovery requires, whatever repository the manifest names.
  const name = buildCanvasZipName({
    repo: { owner: 'acme', name: 'widgets' },
    headSha: m.headSha,
    generatedAt: m.generatedAt,
    prNumber: 42,
  })
  const zip = { name, headSha: m.headSha, prNumber: 42, bytes }
  return {
    id,
    user: { login: 'octocat' },
    body: buildCanvasComment(zip, tallyCanvas(artifact), 1_000_000, viewerUrl),
    created_at: '2026-11-18T11:00:00Z',
    html_url: `https://github.com/acme/widgets/pull/42#issuecomment-${id}`,
  }
}

/** GitHub for acme/widgets#42 at HEAD_SHA, with `diffs` keyed `base...head`. */
function fakeGithub(opts: {
  comments?: unknown[]
  /** The raw diff of each `base...head`; an Error is GitHub refusing to send it. */
  diffs?: Record<string, string | Error>
  /** The commit messages of each `base...head`, oldest first; one plain commit when not given. */
  messages?: Record<string, string[]>
  routes?: Record<string, unknown>
  /** The text of each file GitHub has, keyed `sha:path`. */
  files?: Record<string, string>
  signedIn?: boolean
  /** What GitHub answers to each write, by path; an Error is thrown as GitHub's refusal. */
  writes?: Record<string, unknown>
  /** The reader's pending review on GitHub. */
  pending?: ReturnType<typeof fakePendingReview>
}) {
  const pending = opts.pending ?? fakePendingReview(HEAD_SHA)
  const posts: Array<{ path: string; body: unknown }> = []
  const calls: string[] = []
  /** The token a signed-in reader's requests carry; a renewal changes it. */
  const reader = { token: 'ghu_reader' }
  const routes: Record<string, unknown> = {
    'repos/acme/widgets/pulls/42': GH_PULL,
    [`repos/acme/widgets/compare/main...${HEAD_SHA}`]: { merge_base_commit: { sha: BASE_SHA } },
    'repos/acme/widgets/pulls/42/comments': GH_REVIEW_COMMENTS,
    'repos/acme/widgets/pulls/42/reviews': [],
    'repos/acme/widgets/issues/42/comments': [...GH_ISSUE_COMMENTS, ...(opts.comments ?? [])],
    ...opts.routes,
  }
  const diffs: Record<string, string | Error> = {
    [`${BASE_SHA}...${HEAD_SHA}`]: SYNTHETIC_DIFF,
    ...opts.diffs,
  }
  // A range GitHub can diff is one it can compare: it lists the range's commits with their messages.
  for (const range of Object.keys(diffs)) {
    routes[`repos/acme/widgets/compare/${range}`] ??= {
      commits: (opts.messages?.[range] ?? ['feat: change']).map(message => ({ commit: { message } })),
    }
  }
  const gh: BrowserGithub = {
    api(path, params) {
      calls.push(path)
      if (!(path in routes)) return Promise.reject(new Error(`HTTP 404: no route ${path}`))
      const body = routes[path]
      // One page holds everything: a second page asked for is empty.
      return Promise.resolve(params?.['page'] === '2' ? [] : body)
    },
    apiWithHeaders: () => Promise.reject(new Error('unused')),
    post(path, body) {
      posts.push({ path, body })
      const answer = opts.writes?.[path]
      if (answer instanceof Error) return Promise.reject(answer)
      if (answer === undefined) return Promise.reject(new Error(`HTTP 404: no write ${path}`))
      if (path.endsWith('/events')) pending.submit()
      return Promise.resolve(answer)
    },
    graphql: (query, vars) =>
      opts.signedIn === true ? pending.graphql(query, vars) : Promise.reject(new Error('needs a token')),
    authStatus: () =>
      Promise.resolve({ installed: true, authenticated: opts.signedIn === true, detail: 'fake' }),
    authToken: () => Promise.resolve(opts.signedIn === true ? reader.token : null),
    diff(_owner, _repo, base, head) {
      calls.push(`diff ${base}...${head}`)
      const text = diffs[`${base}...${head}`]
      if (text instanceof Error) return Promise.reject(text)
      return text === undefined ? Promise.reject(new Error('HTTP 404: no diff')) : Promise.resolve(text)
    },
    file(_owner, _repo, path, sha) {
      const text = opts.files?.[`${sha}:${path}`]
      return text === undefined ? Promise.reject(new Error('HTTP 404: Not Found')) : Promise.resolve(text)
    },
    refresh: () => calls.push('refresh'),
    apiFresh(path) {
      calls.push(`fresh ${path}`)
      return path in routes
        ? Promise.resolve(routes[path])
        : Promise.reject(new Error(`HTTP 404: no route ${path}`))
    },
  }
  return { gh, calls, posts, routes, reader, pending: pending.github }
}

/** The review state as the viewer keeps it when the browser refuses storage: in memory. */
const memoryState = () => createStateStore(browserState(null), now)

function viewer(
  opts: Parameters<typeof fakeGithub>[0] = {},
  resolving?: (canvasSha: string) => Promise<boolean>
) {
  const github = fakeGithub(opts)
  const api = createViewerApi(target, {
    gh: github.gh,
    state: memoryState(),
    now,
    draftGap: 0,
    pageUrl: 'https://viewer.example/',
    ...(resolving === undefined ? {} : { resolving }),
  })
  const call = (method: string, path: string, body: unknown = null) =>
    api.handle(method, new URL(path, 'http://viewer.test'), body)
  return { ...github, call }
}

it('shows the canvas comment of the head as a ready canvas over the diff GitHub serves', async () => {
  const { call } = viewer({ comments: [canvasComment(manifest())] })
  const answer = await call('GET', '/api/prs/42')
  expect(answer.status).toBe(200)
  const bundle = answer.body as PrBundle
  expect(bundle.status).toBe('ready')
  expect(bundle.canvas).toMatchObject({ headSha: HEAD_SHA, source: 'import' })
  expect(bundle.pr).toMatchObject({
    headSha: HEAD_SHA,
    mergeBaseSha: BASE_SHA,
    repo: { owner: 'acme', name: 'widgets' },
  })
  expect(bundle.files.map(f => f.path)).toContain('src/app.ts')
  expect(bundle.capabilities.canComment).toBe(false)
  expect(bundle.chat.enabled).toBe(false)
  expect(bundle.skillCommand).toBe('/pr-review-canvas 42 --force')
  expect(bundle.warnings).toEqual([])

  const patches = (await call('GET', '/api/prs/42/patches')).body as { patches: Record<string, string> }
  expect(Object.keys(patches.patches)).toEqual(bundle.files.map(f => f.key))
})

it("ranks canvas comments as the local app does: the head's canvas first, then the newest", async () => {
  const headCanvas = {
    ...canvasComment(manifest(), 3001),
    created_at: '2026-11-01T00:00:00Z',
  }
  const newerOfOlder = canvasComment(manifest({ headSha: OLD_HEAD }), 3002)
  const { call } = viewer({ comments: [headCanvas, newerOfOlder] })
  expect(((await call('GET', '/api/prs/42')).body as PrBundle).canvas?.headSha).toBe(HEAD_SHA)

  const older = {
    ...canvasComment(manifest({ headSha: 'd'.repeat(40) }), 3003),
    created_at: '2026-11-01T00:00:00Z',
  }
  const twoOlder = viewer({
    comments: [older, newerOfOlder],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  })
  expect(((await twoOlder.call('GET', '/api/prs/42')).body as PrBundle).canvas?.headSha).toBe(OLD_HEAD)
})

it('skips a canvas comment from someone with no role on the repository, and says whose it was', async () => {
  const author = {
    ...canvasComment(manifest({ headSha: OLD_HEAD }), 3001),
    created_at: '2026-11-01T00:00:00Z',
  }
  const stranger = {
    ...canvasComment(manifest(), 3002),
    user: { login: 'mallory' },
    author_association: 'CONTRIBUTOR',
  }
  const { call } = viewer({
    comments: [author, stranger],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.canvas?.headSha).toBe(OLD_HEAD)
  expect(bundle.warnings).toContain(
    "the canvas comment at https://github.com/acme/widgets/pull/42#issuecomment-3002 is by @mallory, who is neither the pull request's author nor an owner, member, or collaborator of acme/widgets; skipped"
  )
})

it('takes a canvas comment from a collaborator who did not open the pull request', async () => {
  const teammate = {
    ...canvasComment(manifest()),
    user: { login: 'teammate' },
    author_association: 'COLLABORATOR',
  }
  const { call } = viewer({ comments: [teammate] })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('ready')
  expect(bundle.warnings ?? []).toEqual([])
})

it('carries an older canvas over when its diff is identical to the head', async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 2 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('ready')
  expect(bundle.carriedOver).toEqual({ canvasHeadSha: OLD_HEAD, currentHeadSha: HEAD_SHA, commitsBehind: 2 })
})

it('marks a canvas outdated when a commit only settles a decision, as the local app does', async () => {
  const settled = 'Settled-decision: src/app.ts:2 Why b? The spec says so.'
  const moved = {
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  }
  // The head added a commit that changes no code and carries a decision the canvas never saw.
  const { call } = viewer({
    ...moved,
    messages: { [`${BASE_SHA}...${HEAD_SHA}`]: ['feat: change', `chore: keep b\n\n${settled}`] },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('stale')
  expect(bundle.carriedOver).toBeUndefined()

  // A rebase that keeps the messages keeps the decisions, so the canvas still stands.
  const rebased = viewer({
    ...moved,
    messages: {
      [`${BASE_SHA}...${OLD_HEAD}`]: [`feat: change\n\n${settled}`],
      [`${BASE_SHA}...${HEAD_SHA}`]: [`feat: change\n\n${settled}`],
    },
  })
  expect(((await rebased.call('GET', '/api/prs/42')).body as PrBundle).status).toBe('ready')
})

it('marks a canvas outdated when a commit only renames a file to a name with the same file key', async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: {
      [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF,
      // The file the change adds, under another name: `src/new.ts` and `src/new-ts` share the key `src_new_ts`.
      [`${BASE_SHA}...${HEAD_SHA}`]: SYNTHETIC_DIFF.replaceAll('src/new.ts', 'src/new-ts'),
    },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('stale')
  expect(bundle.carriedOver).toBeUndefined()
})

it('marks a canvas outdated when a commit only replaces a binary file', async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: {
      [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF,
      [`${BASE_SHA}...${HEAD_SHA}`]: SYNTHETIC_DIFF.replace(
        'index 7777777..8888888',
        'index 7777777..9999999'
      ),
    },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('stale')
  expect(bundle.carriedOver).toBeUndefined()
})

it('does not carry an older canvas over when both diffs are empty, as the local app does not', async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: '', [`${BASE_SHA}...${HEAD_SHA}`]: '' },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('stale')
  expect(bundle.carriedOver).toBeUndefined()
})

it("shows the head's own canvas from another base as ready when the diff is the same, not carried over", async () => {
  const otherBase = '9'.repeat(40)
  const { call } = viewer({
    comments: [canvasComment(manifest({ mergeBaseSha: otherBase }))],
    diffs: { [`${otherBase}...${HEAD_SHA}`]: SYNTHETIC_DIFF },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('ready')
  expect(bundle.carriedOver).toBeUndefined()
})

it('marks a canvas of another diff outdated, and serves that canvas its own patches', async () => {
  const oldDiff = SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: oldDiff },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'diverged', ahead_by: 1 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('stale')
  expect(bundle.stale).toEqual({ canvasHeadSha: OLD_HEAD, currentHeadSha: HEAD_SHA, relation: 'unrelated' })
  const own = (await call('GET', `/api/prs/42/patches?headSha=${OLD_HEAD}`)).body as {
    patches: Record<string, string>
  }
  expect(Object.values(own.patches).join('\n')).toContain('const y = 3')
})

it('diffs a merged pull request from the base as it was at merge time', async () => {
  const merge = 'd'.repeat(40)
  const parent = 'e'.repeat(40)
  const { call, calls } = viewer({
    routes: {
      'repos/acme/widgets/pulls/42': { ...GH_PULL, state: 'closed', merged: true, merge_commit_sha: merge },
      [`repos/acme/widgets/commits/${merge}`]: { parents: [{ sha: parent }] },
      [`repos/acme/widgets/compare/${parent}...${HEAD_SHA}`]: { merge_base_commit: { sha: BASE_SHA } },
    },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.pr.state).toBe('merged')
  expect(bundle.pr.mergeBaseSha).toBe(BASE_SHA)
  expect(calls).toContain(`repos/acme/widgets/compare/${parent}...${HEAD_SHA}`)
})

it('says so when the pull request has no canvas comment, and skips one for another repository', async () => {
  const elsewhere = canvasComment(manifest({ repo: { owner: 'acme', name: 'other' } }))
  const { call, calls } = viewer({ comments: [elsewhere] })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('missing')
  // The page draws no diff without a canvas, so the viewer asks GitHub for none.
  expect((await call('GET', '/api/prs/42/patches')).body).toEqual({ headSha: HEAD_SHA, patches: {} })
  expect(calls.filter(c => c.startsWith('diff '))).toEqual([])
  expect(bundle.skillCommand).toBe('/pr-review-canvas 42')
  expect(bundle.artifact).toBeUndefined()
  expect(bundle.warnings).toEqual([
    'the canvas comment at https://github.com/acme/widgets/pull/42#issuecomment-3001 is for acme/other; skipped',
  ])
})

it('keeps review marks per canvas, and dismissals and hidden threads, in the browser', async () => {
  const { call } = viewer({ comments: [canvasComment(manifest())] })
  // Each mark names the canvas on the page, as the page sends it.
  const marked = (
    await call('PUT', '/api/prs/42/reviewed', {
      marks: RUN_PATH_MARKS,
      reviewed: true,
      canvasSha: HEAD_SHA,
      canvasMergeBaseSha: BASE_SHA,
    })
  ).body as StateResponse
  expect(marked.state.reviewed).toEqual(withMarks({}, RUN_PATH_MARKS, true))
  expect(marked.state.reviewedCanvasSha).toBe(HEAD_SHA)

  await call('PUT', '/api/prs/42/points/fp-1/dismissed', { dismissed: true })
  await call('PUT', '/api/prs/42/threads/1001/hidden', { hidden: true })
  const { state } = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(state.reviewed).toEqual(withMarks({}, RUN_PATH_MARKS, true))
  expect(state.dismissed).toEqual({ 'fp-1': { at: now().toISOString() } })
  expect(state.hiddenThreads).toEqual({ '1001': { at: now().toISOString() } })

  // A mark made on another canvas starts the marks again.
  const other = (
    await call('PUT', '/api/prs/42/reviewed', {
      marks: ['src/new.ts:added#1'],
      reviewed: true,
      canvasSha: OLD_HEAD,
      canvasMergeBaseSha: BASE_SHA,
    })
  ).body as StateResponse
  expect(other.state.reviewed).toEqual({ 'src/new.ts:added#1': true })
})

it("asks GitHub a signed-in reader's login once per token, so a mark waits on no request", async () => {
  const { call, calls, reader, routes } = signedInViewer()
  await call('GET', '/api/prs/42')
  const asked = () => calls.filter(c => c === 'user').length
  expect(asked()).toBe(1)
  const before = calls.length
  await call('PUT', '/api/prs/42/reviewed', {
    marks: RUN_PATH_MARKS,
    reviewed: true,
    canvasSha: HEAD_SHA,
    canvasMergeBaseSha: BASE_SHA,
  })
  await call('PUT', '/api/prs/42/points/fp-1/dismissed', { dismissed: true })
  expect(calls.slice(before)).toEqual([])

  // A new token, here another reader's, is asked about once, and their review is their own.
  reader.token = 'ghu_teammate'
  routes['user'] = { login: 'teammate' }
  const { state } = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(asked()).toBe(2)
  expect(state.reviewed).toEqual({})
  expect(state.dismissed).toEqual({})
})

it('refuses what needs the local app with the error envelope the page reads', async () => {
  const { call } = viewer()
  for (const [method, path] of [
    ['POST', '/api/prs/42/chat'],
    ['POST', '/api/prs/42/import'],
    ['GET', '/api/settings'],
  ] as const) {
    const answer = await call(method, path, {})
    expect(answer.status).toBe(501)
    expect(answer.body).toMatchObject({ error: { code: 'NOT_IMPLEMENTED' } })
  }
  expect((await call('GET', '/api/prs/7')).status).toBe(404)
  expect(await call('GET', '/elsewhere')).toMatchObject({
    status: 404,
    body: { error: { code: 'NOT_FOUND' } },
  })
})

it('reports a pull request GitHub does not serve as not found', async () => {
  const { gh } = fakeGithub({})
  const api = createViewerApi({ ...target, number: 43 }, { gh, state: memoryState(), now })
  const answer = await api.handle('GET', new URL('http://viewer.test/api/prs/43'), null)
  expect(answer).toMatchObject({
    status: 404,
    body: { error: { code: 'PR_NOT_FOUND', message: 'acme/widgets#43 was not found, or is not public' } },
  })
})

it('asks GitHub again on refresh', async () => {
  const { call, calls } = viewer()
  await call('GET', '/api/prs/42')
  await call('GET', '/api/prs/42')
  expect(calls.filter(c => c === 'repos/acme/widgets/pulls/42')).toHaveLength(1)
  await call('GET', '/api/prs/42?refresh=1')
  expect(calls).toContain('refresh')
  expect(calls.filter(c => c === 'repos/acme/widgets/pulls/42')).toHaveLength(2)
})

it('names the signed-in reader, and points a missing private pull request at the app install', async () => {
  const { gh } = fakeGithub({ signedIn: true, routes: { user: { login: 'octocat' } } })
  const api = createViewerApi(target, {
    gh,
    state: memoryState(),
    now,
    installUrl: 'https://github.com/apps/pr-review-canvas/installations/new',
  })
  const bundle = (await api.handle('GET', new URL('http://viewer.test/api/prs/42'), null)).body as PrBundle
  expect(bundle.capabilities).toMatchObject({
    login: 'octocat',
    tokenKind: 'github-app',
    canComment: 'unknown',
  })

  const other = createViewerApi(
    { ...target, number: 43 },
    {
      gh,
      state: memoryState(),
      now,
      installUrl: 'https://github.com/apps/pr-review-canvas/installations/new',
    }
  )
  expect(await other.handle('GET', new URL('http://viewer.test/api/prs/43'), null)).toMatchObject({
    status: 404,
    body: {
      error: {
        message:
          'acme/widgets#43 was not found, or the GitHub App is not installed where it can read acme/widgets',
        hint: 'ask an admin of acme to install the app: https://github.com/apps/pr-review-canvas/installations/new',
      },
    },
  })
})

/** GitHub's answer to a review comment on src/app.ts, line 2 of the new side. */
const GH_POSTED_INLINE = {
  id: 5001,
  user: { login: 'octocat' },
  body: 'Why b?',
  path: 'src/app.ts',
  line: 2,
  side: 'RIGHT',
  commit_id: HEAD_SHA,
  created_at: '2026-11-23T12:00:00Z',
  updated_at: '2026-11-23T12:00:00Z',
  html_url: 'https://github.com/acme/widgets/pull/42#discussion_r5001',
  pull_request_review_id: 7001,
}

function signedInViewer(writes: Record<string, unknown> = {}, extra: Parameters<typeof fakeGithub>[0] = {}) {
  return viewer({
    comments: [canvasComment(manifest())],
    signedIn: true,
    ...extra,
    routes: { user: { login: 'reviewer' }, ...extra.routes },
    writes,
  })
}

it('asks a signed-out reader to sign in before posting, and offers posting once they have', async () => {
  const anonymous = viewer({ comments: [canvasComment(manifest())] })
  expect(((await anonymous.call('GET', '/api/prs/42')).body as PrBundle).capabilities.canComment).toBe(false)
  const refused = await anonymous.call('POST', '/api/prs/42/comments', { kind: 'issue', body: 'hi' })
  expect(refused).toMatchObject({ status: 401, body: { error: { code: 'GH_UNAUTHENTICATED' } } })
  expect(anonymous.posts).toEqual([])

  const { call } = signedInViewer()
  expect(((await call('GET', '/api/prs/42')).body as PrBundle).capabilities).toMatchObject({
    canComment: 'unknown',
    login: 'reviewer',
  })
})

it('posts an inline comment on the head and records it against its attention point', async () => {
  const { call, posts } = signedInViewer({ 'repos/acme/widgets/pulls/42/comments': GH_POSTED_INLINE })
  const answer = await call('POST', '/api/prs/42/comments', {
    kind: 'inline',
    path: 'src/app.ts',
    line: 2,
    side: 'new',
    body: 'Why b?',
    pointFingerprint: 'fp-1',
    headSha: HEAD_SHA,
    mergeBaseSha: BASE_SHA,
  })
  expect(answer.status).toBe(201)
  expect(posts).toEqual([
    {
      path: 'repos/acme/widgets/pulls/42/comments',
      body: { body: 'Why b?', commit_id: HEAD_SHA, path: 'src/app.ts', line: 2, side: 'RIGHT' },
    },
  ])
  const body = answer.body as { kind: string; comment: { id: number }; state: StateResponse['state'] }
  expect(body.kind).toBe('review')
  expect(body.comment.id).toBe(5001)
  expect(body.state.posted).toEqual([{ commentId: 5001, pointFingerprint: 'fp-1', at: now().toISOString() }])
})

it('names a file with an accent to GitHub by its real path', async () => {
  const { call, posts } = signedInViewer(
    { 'repos/acme/widgets/pulls/42/comments': GH_POSTED_INLINE },
    { diffs: { [`${BASE_SHA}...${HEAD_SHA}`]: SYNTHETIC_DIFF + ACCENTED_DIFF } }
  )
  const comment = { path: 'docs/relatório.md', line: 1, body: 'x' }
  const answer = await call('POST', '/api/prs/42/comments', { kind: 'inline', side: 'new', ...comment })
  expect(answer.status).toBe(201)
  expect(posts).toMatchObject([{ body: comment }])
})

it('refuses a comment on a line the diff does not show, or from a page drawn on another head', async () => {
  const { call, posts } = signedInViewer()
  const offDiff = await call('POST', '/api/prs/42/comments', {
    kind: 'inline',
    path: 'src/app.ts',
    line: 400,
    side: 'new',
    body: 'here?',
  })
  expect(offDiff).toMatchObject({ status: 422, body: { error: { code: 'COMMENT_LINE_NOT_IN_DIFF' } } })
  const moved = await call('POST', '/api/prs/42/comments', { kind: 'issue', body: 'hi', headSha: OLD_HEAD })
  expect(moved).toMatchObject({ status: 409, body: { error: { code: 'CANVAS_STALE' } } })
  expect(posts).toEqual([])
})

it('reads the pull request again before a write, and refuses one drawn before a push', async () => {
  const { call, posts, routes, calls } = signedInViewer({
    'repos/acme/widgets/pulls/42/comments': GH_POSTED_INLINE,
  })
  expect((await call('GET', '/api/prs/42')).status).toBe(200)
  // A commit lands after the page was drawn.
  const pushed = 'f'.repeat(40)
  routes['repos/acme/widgets/pulls/42'] = { ...GH_PULL, head: { ...GH_PULL.head, sha: pushed } }
  routes[`repos/acme/widgets/compare/main...${pushed}`] = { merge_base_commit: { sha: BASE_SHA } }
  const stale = await call('POST', '/api/prs/42/comments', {
    kind: 'inline',
    path: 'src/app.ts',
    line: 2,
    side: 'new',
    body: 'Why b?',
    headSha: HEAD_SHA,
    mergeBaseSha: BASE_SHA,
  })
  expect(stale).toMatchObject({ status: 409, body: { error: { code: 'CANVAS_STALE' } } })
  // Only the pull request is asked for again: the comments loaded with the page are not.
  expect(calls).toContain('fresh repos/acme/widgets/pulls/42')
  expect(calls).not.toContain('refresh')
  expect(calls.filter(c => c === 'repos/acme/widgets/issues/42/comments')).toHaveLength(1)
  expect(posts).toEqual([])
})

it('names the app permission when GitHub refuses the post', async () => {
  const { call } = signedInViewer({
    'repos/acme/widgets/issues/42/comments': new Error('HTTP 403: Resource not accessible by integration'),
  })
  const answer = await call('POST', '/api/prs/42/comments', { kind: 'issue', body: 'hi' })
  expect(answer).toMatchObject({
    status: 403,
    body: {
      error: {
        code: 'COMMENT_FORBIDDEN',
        hint: expect.stringContaining('Pull requests: read and write'),
      },
    },
  })
})

const REVIEW_ANSWER = {
  id: 7001,
  state: 'COMMENTED',
  html_url: 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001',
  submitted_at: '2026-11-23T12:00:00Z',
}

it("keeps the drafts as the reader's pending review on GitHub, and submits it with the verdict", async () => {
  const pending = fakePendingReview(HEAD_SHA)
  const { call, posts } = signedInViewer(
    { 'repos/acme/widgets/pulls/42/reviews/7001/events': REVIEW_ANSWER },
    {
      pending,
      routes: {
        'repos/acme/widgets/pulls/42/reviews/7001/comments': [{ ...GH_POSTED_INLINE, id: 5001 }],
      },
    }
  )
  await call('GET', '/api/prs/42')
  const draft = {
    path: 'src/app.ts',
    line: 2,
    side: 'new',
    body: 'Why b?',
    pointFingerprint: 'fp-1',
    headSha: HEAD_SHA,
    mergeBaseSha: BASE_SHA,
  }
  const added = (await call('POST', '/api/prs/42/pending', draft)).body as StateResponse
  expect(added.state.pending).toMatchObject([
    { id: 'PRRC_1', path: 'src/app.ts', line: 2, side: 'new', body: 'Why b?', pointFingerprint: 'fp-1' },
  ])
  // GitHub holds the draft; the browser keeps none of its text.
  expect(pending.github.threads[0]?.comments.nodes[0]).toMatchObject({ state: 'PENDING', body: 'Why b?' })
  const edited = (await call('PATCH', '/api/prs/42/pending/PRRC_1', { body: 'Why b, not c?' }))
    .body as StateResponse
  expect(edited.state.pending[0]?.body).toBe('Why b, not c?')
  expect((await call('PATCH', '/api/prs/42/pending/nope', { body: 'x' })).status).toBe(404)
  expect(await call('PATCH', '/api/prs/42/pending/PRRC_1', { body: 'x', inSummary: true })).toMatchObject({
    status: 501,
  })

  const summary = (await call('GET', '/api/prs/42/review/body')).body as {
    body: string
    pending: number
    unreviewed: string[]
  }
  // Signed as the viewer's: no local app wrote it.
  expect(summary.body.trimEnd().endsWith(VIEWER_REVIEW_BODY_FOOTER)).toBe(true)
  expect(summary.body).not.toContain('localhost')
  expect(summary.pending).toBe(1)
  expect(summary.unreviewed.length).toBeGreaterThan(0)

  const approve = await call('POST', '/api/prs/42/review', { event: 'APPROVE', headSha: HEAD_SHA })
  expect(approve).toMatchObject({ status: 409, body: { error: { code: 'SIGNOFF_INCOMPLETE' } } })

  const submitted = await call('POST', '/api/prs/42/review', { event: 'COMMENT', body: 'Looks fine.' })
  expect(submitted.status).toBe(201)
  // The pending review goes out as it is: GitHub already has its comments.
  expect(posts).toEqual([
    {
      path: 'repos/acme/widgets/pulls/42/reviews/7001/events',
      body: { event: 'COMMENT', body: 'Looks fine.' },
    },
  ])
  const answer = submitted.body as { state: StateResponse['state']; submitted: number; comments: unknown[] }
  expect(answer.submitted).toBe(1)
  expect(answer.comments).toHaveLength(1)
  expect(answer.state.pending).toEqual([])
  // The draft kept its id on GitHub, so its point reads as posted.
  expect(answer.state.posted).toMatchObject([{ commentId: 5001, pointFingerprint: 'fp-1' }])
  // The next review links it without a refresh.
  const next = (await call('GET', '/api/prs/42/review/body')).body as ReviewBodyResponse
  expect(next.body).toContain(`- ${GH_POSTED_INLINE.html_url}`)
})

it('puts a verdict on the head in a second review when the pending review began on an older commit', async () => {
  const pending = fakePendingReview(OLD_HEAD)
  const { call, posts } = signedInViewer(
    {
      'repos/acme/widgets/pulls/42/reviews/7001/events': REVIEW_ANSWER,
      'repos/acme/widgets/pulls/42/reviews': new Error('HTTP 502: Bad Gateway'),
    },
    { pending }
  )
  await call('GET', '/api/prs/42')
  await call('POST', '/api/prs/42/pending', { path: 'src/app.ts', line: 2, side: 'new', body: 'Why b?' })
  // A push after the review began: GitHub moved the draft, the review keeps its first commit.
  pending.github.headSha = HEAD_SHA
  await call('PUT', '/api/prs/42/reviewed', {
    marks: RUN_PATH_MARKS,
    reviewed: true,
    canvasSha: HEAD_SHA,
    canvasMergeBaseSha: BASE_SHA,
  })
  expect(((await call('GET', '/api/prs/42')).body as PrBundle).comments.pendingReview).toBe(true)
  const sent = await call('POST', '/api/prs/42/review', { event: 'REQUEST_CHANGES', body: 'Not yet.' })
  // The drafts went out as a comment, as GitHub held them; the verdict did not.
  expect(sent).toMatchObject({
    status: 201,
    body: {
      warnings: expect.arrayContaining([
        expect.stringMatching(/^Your comments are posted, but your verdict is not/),
      ]),
    },
  })
  expect(posts.map(p => p.body)).toEqual([
    { event: 'COMMENT', body: '' },
    { event: 'REQUEST_CHANGES', body: 'Not yet.', commit_id: HEAD_SHA },
  ])
  expect(pending.github.review).toBeNull()
  expect(((await call('GET', '/api/prs/42')).body as PrBundle).comments.pendingReview).toBe(false)
})

it('shows a draft GitHub keeps on an earlier commit as written on an earlier diff, and sends it as it is', async () => {
  const pending = fakePendingReview(HEAD_SHA)
  const { call, posts } = signedInViewer(
    { 'repos/acme/widgets/pulls/42/reviews/7001/events': REVIEW_ANSWER },
    { pending }
  )
  await call('GET', '/api/prs/42')
  await call('POST', '/api/prs/42/pending', { path: 'src/app.ts', line: 2, side: 'new', body: 'Why b?' })
  // A push changed the drafted line, and a draft on a whole file came from GitHub's own page.
  const thread = pending.github.threads[0]!
  Object.assign(thread, { line: null, startLine: null })
  Object.assign(thread.comments.nodes[0]!, { outdated: true, originalCommit: { oid: OLD_HEAD } })
  pending.github.threads.push({
    ...thread,
    id: 'PRRT_file',
    subjectType: 'FILE',
    comments: { nodes: [{ ...thread.comments.nodes[0]!, id: 'PRRC_file', databaseId: 6001 }] },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.state.pending).toMatchObject([{ line: 2, headSha: OLD_HEAD, mergeBaseSha: '' }])
  expect(bundle.warnings.join(' ')).toMatch(/1 of your pending comments is on a whole file/)
  expect(((await call('GET', '/api/prs/42/review/body')).body as { pending: number }).pending).toBe(2)
  // No refusal: GitHub posts it as an outdated comment.
  expect((await call('POST', '/api/prs/42/review', { event: 'COMMENT', body: 'ok' })).status).toBe(201)
  expect(posts).toHaveLength(1)
})

it('adds a reply to a thread as a draft of the review', async () => {
  const pending = fakePendingReview(HEAD_SHA)
  const { call } = signedInViewer({}, { pending })
  await call('POST', '/api/prs/42/pending', { path: 'src/app.ts', line: 2, side: 'new', body: 'Why b?' })
  const rootId = pending.github.threads[0]!.comments.nodes[0]!.databaseId
  const answer = (await call('POST', '/api/prs/42/pending', { inReplyTo: rootId, body: 'And c?' }))
    .body as StateResponse
  expect(answer.state.pending).toMatchObject([
    { body: 'Why b?' },
    { body: 'And c?', inReplyTo: rootId, path: 'src/app.ts', line: 2 },
  ])
  expect(await call('POST', '/api/prs/42/pending', { inReplyTo: 999, body: 'lost' })).toMatchObject({
    status: 404,
  })
})

it('discards the pending review, and says why GitHub refuses a single comment while it is open', async () => {
  const pending = fakePendingReview(HEAD_SHA)
  const { call } = signedInViewer(
    {
      'repos/acme/widgets/issues/42/comments': new Error(
        'HTTP 422: Validation Failed: user_id can only have one pending review per pull request'
      ),
    },
    { pending }
  )
  await call('POST', '/api/prs/42/pending', { path: 'src/app.ts', line: 2, side: 'new', body: 'a' })
  expect(await call('POST', '/api/prs/42/comments', { kind: 'issue', body: 'hi' })).toMatchObject({
    status: 422,
    body: { error: { hint: 'add this to your review, or finish or discard the review first' } },
  })
  expect(((await call('DELETE', '/api/prs/42/pending')).body as StateResponse).state.pending).toEqual([])
  expect(pending.github.review).toBeNull()
  expect(pending.github.calls).toContain('discard')
})

it('counts a deleted draft or discarded review gone while GitHub still reads it back', async () => {
  const pending = fakePendingReview(HEAD_SHA)
  const { call } = signedInViewer({}, { pending })
  const add = (line: number) =>
    call('POST', '/api/prs/42/pending', { path: 'src/app.ts', line, side: 'new', body: `on ${line}` })
  await add(2)
  await add(3)
  // Seen on the hosted viewer: the read right after a deletion still had what was deleted.
  const answer = pending.graphql
  pending.graphql = (query, vars) => (query.includes('delete') ? Promise.resolve({}) : answer(query, vars))
  const deleted = await call('DELETE', '/api/prs/42/pending/PRRC_1')
  expect((deleted.body as StateResponse).state.pending.map(p => p.line)).toEqual([3])
  const discarded = await call('DELETE', '/api/prs/42/pending')
  expect((discarded.body as StateResponse).state.pending).toEqual([])
})

it("refuses the author's own approval, and drafts from a reader who is not signed in", async () => {
  const { call } = signedInViewer({}, { routes: { user: { login: 'octocat' } } })
  const own = await call('POST', '/api/prs/42/review', { event: 'APPROVE' })
  expect(own).toMatchObject({ status: 403, body: { error: { code: 'SIGNOFF_BY_AUTHOR' } } })
  const anonymous = viewer({ comments: [canvasComment(manifest())] })
  const refused = await anonymous.call('POST', '/api/prs/42/pending', {
    path: 'src/app.ts',
    line: 2,
    side: 'new',
    body: 'a',
  })
  expect(refused).toMatchObject({ status: 401, body: { error: { code: 'GH_UNAUTHENTICATED' } } })
})

it('writes drafts one at a time, a pause apart, and reads GitHub again after a failed write', async () => {
  const pending = fakePendingReview(HEAD_SHA)
  const github = fakeGithub({ comments: [canvasComment(manifest())], signedIn: true, pending })
  github.routes['user'] = { login: 'reviewer' }
  const api = createViewerApi(target, { gh: github.gh, state: memoryState(), now, draftGap: 40 })
  const call = (method: string, path: string, body: unknown = null) =>
    api.handle(method, new URL(path, 'http://viewer.test'), body)
  const add = (body: string) =>
    call('POST', '/api/prs/42/pending', { path: 'src/app.ts', line: 2, side: 'new', body })
  const started = Date.now()
  await Promise.all([add('one'), add('two'), add('three')])
  expect(Date.now() - started).toBeGreaterThanOrEqual(80)
  expect(pending.github.calls.filter(c => c === 'add')).toHaveLength(3)

  // Someone deleted the draft on GitHub's own page: the page learns it from the refusal.
  pending.github.threads.splice(0, 1)
  const gone = await call('DELETE', '/api/prs/42/pending/PRRC_1')
  expect(gone).toMatchObject({ status: 404 })
})

it('warns when the pending review cannot be read, and still shows the pull request', async () => {
  const { call } = signedInViewer()
  const { gh } = fakeGithub({ comments: [canvasComment(manifest())], signedIn: true })
  const api = createViewerApi(target, {
    gh: {
      ...gh,
      api: (path, params) =>
        path === 'user' ? Promise.resolve({ login: 'reviewer' }) : gh.api(path, params),
      graphql: () => Promise.reject(new Error('HTTP 403: Resource not accessible by integration')),
    },
    state: memoryState(),
    now,
  })
  const bundle = (await api.handle('GET', new URL('/api/prs/42', 'http://viewer.test'), null))
    .body as PrBundle
  expect(bundle.status).toBe('ready')
  expect(bundle.state.pending).toEqual([])
  expect(bundle.warnings.join(' ')).toMatch(/pending review on GitHub could not be read/)
  expect((await call('GET', '/api/prs/42')).status).toBe(200)
})

it('skips a canvas comment it cannot read, and says why', async () => {
  const unreadable = { ...canvasComment(manifest(), 3010) }
  unreadable.body = unreadable.body.replace(/\n([A-Za-z0-9+/]{8})/, '\nAAAAAAAA')
  const { call } = viewer({ comments: [unreadable] })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('missing')
  expect(bundle.warnings).toEqual([
    'the canvas comment at https://github.com/acme/widgets/pull/42#issuecomment-3010 could not be read: this file is not a zip',
  ])
})

it('answers a body of the wrong shape with 400, and GitHub failures with their message', async () => {
  const { call } = signedInViewer({
    'repos/acme/widgets/issues/42/comments': new Error('HTTP 500: Server Error'),
    'repos/acme/widgets/pulls/42/comments': new Error('HTTP 401: Bad credentials'),
  })
  expect(await call('POST', '/api/prs/42/comments', { kind: 'nope' })).toMatchObject({
    status: 400,
    body: { error: { code: 'BAD_REQUEST' } },
  })
  expect(await call('POST', '/api/prs/42/comments', { kind: 'issue', body: 'hi' })).toMatchObject({
    status: 502,
    body: { error: { code: 'GITHUB_API_ERROR', message: 'HTTP 500: Server Error' } },
  })
  const inline = { kind: 'inline', path: 'src/app.ts', line: 2, side: 'new', body: 'b?' }
  expect(await call('POST', '/api/prs/42/comments', inline)).toMatchObject({
    status: 401,
    body: { error: { code: 'GH_UNAUTHENTICATED' } },
  })
})

it("reports a diff GitHub refuses to send, as one too large to generate, with GitHub's message", async () => {
  const tooSlow = 'HTTP 422: Sorry, this diff is taking too long to generate.'
  const { call } = viewer({
    comments: [canvasComment(manifest())],
    diffs: { [`${BASE_SHA}...${HEAD_SHA}`]: new Error(tooSlow) },
  })
  expect(await call('GET', '/api/prs/42')).toMatchObject({
    status: 502,
    body: { error: { code: 'GITHUB_API_ERROR', message: tooSlow } },
  })
})

it('refuses a review on an outdated canvas, which posting is off for on the page', async () => {
  const { call, posts } = signedInViewer(
    { 'repos/acme/widgets/pulls/42/reviews': { id: 7004, state: 'APPROVED', html_url: 'x' } },
    {
      comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
      diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3') },
      routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
    }
  )
  expect(((await call('GET', '/api/prs/42')).body as PrBundle).status).toBe('stale')
  for (const event of ['APPROVE', 'COMMENT']) {
    expect(await call('POST', '/api/prs/42/review', { event, body: 'ok' })).toMatchObject({
      status: 409,
      body: { error: { code: 'SIGNOFF_INCOMPLETE' } },
    })
  }
  expect((await call('GET', '/api/prs/42/review/body')).status).toBe(409)
  expect(posts).toEqual([])
})

it('skips a canvas comment exported for another pull request', async () => {
  const { call } = viewer({ comments: [canvasComment(manifest({ prNumber: 7 }), 3011)] })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('missing')
  expect(bundle.warnings).toContain(
    'the canvas comment at https://github.com/acme/widgets/pull/42#issuecomment-3011 is for #7; skipped'
  )
})

it('carries over a canvas of a commit the head was not built on, without counting commits', async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'diverged', ahead_by: 1 } },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('ready')
  expect(bundle.carriedOver).toEqual({ canvasHeadSha: OLD_HEAD, currentHeadSha: HEAD_SHA })
})

it('names the app permission when GitHub refuses the review', async () => {
  const { call } = signedInViewer({
    'repos/acme/widgets/pulls/42/reviews': new Error('HTTP 403: Resource not accessible by integration'),
  })
  await call('GET', '/api/prs/42')
  expect(await call('POST', '/api/prs/42/review', { event: 'COMMENT', body: 'ok' })).toMatchObject({
    status: 403,
    body: {
      error: { code: 'COMMENT_FORBIDDEN', hint: expect.stringContaining('Pull requests: read and write') },
    },
  })
})

it('records the chat proposal an inline comment came from, and signs a review with no body of its own', async () => {
  const { call, posts } = signedInViewer({
    'repos/acme/widgets/pulls/42/comments': GH_POSTED_INLINE,
    'repos/acme/widgets/pulls/42/reviews': { id: 7005, state: 'COMMENTED', html_url: 'x' },
  })
  await call('GET', '/api/prs/42')
  const inline = {
    kind: 'inline',
    path: 'src/app.ts',
    line: 2,
    side: 'new',
    body: 'b?',
    proposalFingerprint: 'pr-1',
  }
  const posted = (await call('POST', '/api/prs/42/comments', inline)).body as {
    state: StateResponse['state']
  }
  expect(posted.state.posted).toEqual([
    expect.objectContaining({ commentId: 5001, proposalFingerprint: 'pr-1' }),
  ])
  expect((await call('POST', '/api/prs/42/review', { event: 'COMMENT' })).status).toBe(201)
  const body = String((posts.at(-1)!.body as { body: string }).body)
  expect(body).toContain(VIEWER_REVIEW_BODY_FOOTER)
  // The comment is linked without a refresh.
  expect(body).toContain(`- ${GH_POSTED_INLINE.html_url}`)
})

it("marks the head's own canvas from another base outdated when the diff differs, naming both bases", async () => {
  const otherBase = '9'.repeat(40)
  const { call } = viewer({
    comments: [canvasComment(manifest({ mergeBaseSha: otherBase }))],
    diffs: { [`${otherBase}...${HEAD_SHA}`]: SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3') },
  })
  const bundle = (await call('GET', '/api/prs/42')).body as PrBundle
  expect(bundle.status).toBe('stale')
  expect(bundle.stale).toEqual({
    canvasHeadSha: HEAD_SHA,
    currentHeadSha: HEAD_SHA,
    relation: 'other-base',
    canvasMergeBaseSha: otherBase,
    currentMergeBaseSha: BASE_SHA,
  })
  expect(bundle.skillCommand).toContain('--force')
})

it("serves the head's patches beside an outdated canvas's own", async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3') },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  })
  const head = (await call('GET', `/api/prs/42/patches?headSha=${HEAD_SHA}`)).body as {
    patches: Record<string, string>
  }
  expect(Object.values(head.patches).join('\n')).toContain('const y = 2')
})

it('serves a file whole on either side of the diff on screen, for the rendered Markdown view', async () => {
  const { call } = viewer({ comments: [canvasComment(manifest())], files: MARKDOWN_BLOBS })
  expect((await call('GET', '/api/prs/42/file?path=docs/guide.md&side=new')).body).toEqual({
    path: 'docs/guide.md',
    side: 'new',
    headSha: HEAD_SHA,
    text: MARKDOWN_BLOBS[`${HEAD_SHA}:docs/guide.md`],
  })
  expect((await call('GET', '/api/prs/42/file?path=docs/guide.md&side=old')).body).toMatchObject({
    text: MARKDOWN_BLOBS[`${BASE_SHA}:docs/guide.md`],
  })
  expect((await call('GET', '/api/prs/42/file?path=docs/guide.md&side=both')).status).toBe(400)
})

it("serves an outdated canvas its own commit's file", async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    files: { ...MARKDOWN_BLOBS, [`${OLD_HEAD}:docs/guide.md`]: '# Older guide\n' },
  })
  const file = (headSha: string) => call('GET', `/api/prs/42/file?path=docs/guide.md&side=new${headSha}`)
  expect((await file(`&headSha=${OLD_HEAD}`)).body).toMatchObject({
    headSha: OLD_HEAD,
    text: '# Older guide\n',
  })
  expect((await file('')).body).toMatchObject({ headSha: HEAD_SHA })
})

it('says which file GitHub does not have, and refuses one over 1 MB', async () => {
  const { call } = viewer({
    comments: [canvasComment(manifest())],
    files: { [`${HEAD_SHA}:docs/big.md`]: 'x'.repeat(1024 * 1024 + 1) },
  })
  expect(await call('GET', '/api/prs/42/file?path=docs/gone.md&side=old')).toEqual({
    status: 404,
    body: {
      error: {
        code: 'NOT_FOUND',
        message: `GitHub does not have docs/gone.md at commit ${BASE_SHA.slice(0, 7)}`,
      },
    },
  })
  expect(await call('GET', '/api/prs/42/file?path=docs/big.md&side=new')).toMatchObject({
    status: 404,
    body: { error: { message: 'docs/big.md is over 1 MB, which is too large to render here' } },
  })
})

it('skips a canvas whose commit GitHub does not have, falling back to the next or no canvas', async () => {
  const gone = 'e'.repeat(40)
  const goneComment = {
    ...canvasComment(manifest({ headSha: gone }), 3012),
    created_at: '2026-11-19T00:00:00Z',
  }
  const expectedWarning =
    'the canvas comment at https://github.com/acme/widgets/pull/42#issuecomment-3012 is for a commit GitHub does not have; skipped'

  const alone = await viewer({ comments: [goneComment] }).call('GET', '/api/prs/42')
  expect(alone.status).toBe(200)
  expect(alone.body).toMatchObject({ status: 'missing', warnings: [expectedWarning] })

  const fallback = {
    ...canvasComment(manifest({ headSha: OLD_HEAD }), 3013),
    created_at: '2026-11-18T00:00:00Z',
  }
  const withNext = await viewer({
    comments: [goneComment, fallback],
    diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF },
    routes: { [`repos/acme/widgets/compare/${OLD_HEAD}...${HEAD_SHA}`]: { status: 'ahead', ahead_by: 1 } },
  }).call('GET', '/api/prs/42')
  expect(withNext.status).toBe(200)
  expect(withNext.body).toMatchObject({
    status: 'ready',
    canvas: { headSha: OLD_HEAD },
    warnings: [expectedWarning],
  })
})

it('keeps PR_NOT_FOUND for a 404 on the pull request itself, not on other GitHub reads', async () => {
  const other404 = viewer({
    comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
    diffs: {
      [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF,
      [`${BASE_SHA}...${HEAD_SHA}`]: new Error('HTTP 404: Not Found'),
    },
  })
  expect(await other404.call('GET', '/api/prs/42')).toMatchObject({
    status: 502,
    body: { error: { code: 'GITHUB_API_ERROR', message: 'HTTP 404: Not Found' } },
  })

  const { gh } = fakeGithub({})
  const prError = createViewerApi(target, {
    gh: { ...gh, api: () => Promise.reject(new Error('HTTP 500: Server Error')) },
    state: memoryState(),
    now,
  })
  expect(await prError.handle('GET', new URL('http://viewer.test/api/prs/42'), null)).toMatchObject({
    status: 502,
    body: { error: { code: 'GITHUB_API_ERROR', message: 'HTTP 500: Server Error' } },
  })
})

describe('self-review', () => {
  const VIEWER_URL = 'https://viewer.example/?pr=acme/widgets/42'
  /** GitHub's answer to the canvas comment's update. */
  const shared = canvasComment(manifest())
  const PAGE = { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }
  /** "Sum instead of product" on src/app.ts:4, and "other() returns x". */
  const [SUM = '', OTHER = ''] = publishedSyntheticArtifact().points.map(p => p.fingerprint)

  /** The author of acme/widgets#42, signed in, with the canvas comment they shared. */
  function authorViewer(writes: Record<string, unknown> = {}, extra: Parameters<typeof fakeGithub>[0] = {}) {
    return viewer({
      // Whoever posted the comment wrote its link: the author's revision links this viewer instead.
      comments: [canvasComment(manifest(), 3001, 'https://look-alike.example/?pr=acme/widgets/42')],
      signedIn: true,
      ...extra,
      routes: { user: { login: 'octocat' }, ...extra.routes },
      writes: { 'repos/acme/widgets/issues/comments/3001': shared, ...writes },
    })
  }

  /** The text and the canvas of a shared comment. */
  function sharedCanvas(post: { body: unknown } | undefined) {
    const text = (post?.body as { body?: string } | undefined)?.body ?? ''
    const embedded = readCanvasComment(text)
    if (embedded === null) throw new Error('no canvas in the shared comment')
    return { text, artifact: readCanvasZip(embedded.bytes).artifact }
  }

  it('lets the author resolve and reopen a point, sharing the canvas comment again with a link to this viewer', async () => {
    const { call, posts } = authorViewer()
    expect((await call('GET', '/api/prs/42')).body).toMatchObject({ selfReview: true, canvasComment: true })

    const settlement = { reason: 'Covered by run()', at: now().toISOString() }
    const resolved = await call('PUT', `/api/prs/42/points/${OTHER}/settled`, {
      settled: true,
      reason: settlement.reason,
      ...PAGE,
    })
    expect(resolved).toMatchObject({
      status: 200,
      body: { settled: { [OTHER]: settlement }, sharing: { status: 'shared', url: shared.html_url } },
    })
    expect(posts.map(p => p.path)).toEqual(['repos/acme/widgets/issues/comments/3001'])
    const first = sharedCanvas(posts[0])
    expect(first.artifact.settled).toEqual({ [OTHER]: settlement })
    expect(first.text).toContain(`[Open the canvas in the viewer](${VIEWER_URL})`)
    // A reload reads the revised canvas.
    expect(((await call('GET', '/api/prs/42')).body as PrBundle).artifact?.settled).toEqual({
      [OTHER]: settlement,
    })

    const reopened = await call('PUT', `/api/prs/42/points/${OTHER}/settled`, { settled: false, ...PAGE })
    expect(reopened).toMatchObject({ status: 200, body: { settled: {} } })
    expect(sharedCanvas(posts[1]).artifact.settled).toEqual({})
  })

  it('runs revisions one at a time, so the comment shared last holds both', async () => {
    const { call, posts } = authorViewer()
    await call('GET', '/api/prs/42')
    await Promise.all([
      call('PUT', `/api/prs/42/points/${SUM}/settled`, { settled: true, reason: 'Spec says sum', ...PAGE }),
      call('PUT', `/api/prs/42/points/${OTHER}/settled`, { settled: true, reason: 'Covered', ...PAGE }),
    ])
    expect(Object.keys(sharedCanvas(posts.at(-1)).artifact.settled ?? {}).toSorted()).toEqual(
      [SUM, OTHER].toSorted()
    )
  })

  /** The canvas comment as another tab or machine left it since: OTHER resolved. */
  function resolvedElsewhere(over: Partial<ReviewArtifact> = {}) {
    const at = '2026-11-19T11:00:00.000Z'
    const { manifest: m, artifact } = readCanvasZip(readCanvasComment(canvasComment(manifest()).body)!.bytes)
    const revised = { ...artifact, settled: { [OTHER]: { reason: 'Covered', at } }, revisedAt: at, ...over }
    const body = buildCanvasComment(zipCanvas(m, revised, 42), tallyCanvas(revised), 1_000_000)
    return { ...canvasComment(manifest()), body }
  }
  const COMMENTS = 'repos/acme/widgets/issues/42/comments'
  const settleSum = { settled: true, reason: 'Spec says sum', ...PAGE }

  it('keeps a resolution the canvas comment got after the page read it', async () => {
    const { call, calls, posts, routes } = authorViewer()
    await call('GET', '/api/prs/42')
    const before = calls.length
    routes[COMMENTS] = [resolvedElsewhere()]
    expect((await call('PUT', `/api/prs/42/points/${SUM}/settled`, settleSum)).status).toBe(200)
    // GitHub is asked again for the comments, and not for the rest of the pull request.
    expect(calls.slice(before)).toContain('refresh')
    expect(calls.slice(before)).not.toContain('repos/acme/widgets/pulls/42/reviews')
    expect(Object.keys(sharedCanvas(posts[0]).artifact.settled ?? {}).toSorted()).toEqual(
      [SUM, OTHER].toSorted()
    )
  })

  it('writes nothing over a newer canvas, or when the canvas comment cannot be read', async () => {
    const newer = authorViewer()
    await newer.call('GET', '/api/prs/42')
    newer.routes[COMMENTS] = [resolvedElsewhere({ generatedAt: '2026-11-19T10:30:00.000Z' })]
    expect(await newer.call('PUT', `/api/prs/42/points/${SUM}/settled`, settleSum)).toMatchObject({
      status: 409,
      body: { error: { code: 'CANVAS_STALE' } },
    })

    const unread = authorViewer()
    await unread.call('GET', '/api/prs/42')
    delete unread.routes[COMMENTS]
    expect((await unread.call('PUT', `/api/prs/42/points/${SUM}/settled`, settleSum)).status).not.toBe(200)
    expect([...newer.posts, ...unread.posts]).toEqual([])
  })

  it("posts the reason on the point's line when asked, and links it from the settlement", async () => {
    const posted = { ...GH_POSTED_INLINE, line: 4 }
    const { call, posts } = authorViewer({ 'repos/acme/widgets/pulls/42/comments': posted })
    const answer = await call('PUT', `/api/prs/42/points/${SUM}/settled`, {
      settled: true,
      reason: 'The spec says sum',
      comment: true,
      ...PAGE,
    })
    expect(answer.status).toBe(200)
    const body = answer.body as SettleResponse
    expect(body.settled[SUM]?.commentUrl).toBe(posted.html_url)
    expect(body.state.posted.map(p => p.commentId)).toEqual([5001])
    const text = (await call('GET', '/api/prs/42/review/body')).body as ReviewBodyResponse
    expect(text.body).toContain(`- ${posted.html_url}`)
    expect(posts[0]).toMatchObject({
      path: 'repos/acme/widgets/pulls/42/comments',
      body: { path: 'src/app.ts', line: 4, side: 'RIGHT', commit_id: HEAD_SHA },
    })
    expect((posts[0]?.body as { body?: string } | undefined)?.body).toMatch(
      /^\*\*Resolved by the author:\*\* Sum instead of product/
    )
  })

  it('links a reason whose canvas could not be shared', async () => {
    const { call } = authorViewer({
      'repos/acme/widgets/pulls/42/comments': { ...GH_POSTED_INLINE, line: 4 },
      'repos/acme/widgets/issues/comments/3001': new Error('HTTP 502: Bad Gateway'),
    })
    const settle = { ...settleSum, comment: true }
    expect((await call('PUT', `/api/prs/42/points/${SUM}/settled`, settle)).status).not.toBe(200)
    const text = (await call('GET', '/api/prs/42/review/body')).body as ReviewBodyResponse
    expect(text.body).toContain(`- ${GH_POSTED_INLINE.html_url}`)
  })

  it('links a comment posted while the canvas comment is being shared', async () => {
    let share = (_answer: unknown) => {}
    const { call, posts } = authorViewer({
      'repos/acme/widgets/pulls/42/comments': GH_POSTED_INLINE,
      'repos/acme/widgets/issues/comments/3001': new Promise(resolve => (share = resolve)),
    })
    const resolving = call('PUT', `/api/prs/42/points/${SUM}/settled`, settleSum)
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    const comment = { kind: 'inline', path: 'src/app.ts', line: 2, side: 'new', body: 'Why b?', ...PAGE }
    expect((await call('POST', '/api/prs/42/comments', comment)).status).toBe(201)
    share(shared)
    expect((await resolving).status).toBe(200)
    const text = (await call('GET', '/api/prs/42/review/body')).body as ReviewBodyResponse
    expect(text.body).toContain(`- ${GH_POSTED_INLINE.html_url}`)
  })

  it('refuses a reader who did not open the pull request, an outdated canvas, and a second tab', async () => {
    const settle = { settled: true, reason: 'x', ...PAGE }
    const reviewer = signedInViewer()
    expect(((await reviewer.call('GET', '/api/prs/42')).body as PrBundle).selfReview).toBe(false)
    expect(await reviewer.call('PUT', `/api/prs/42/points/${OTHER}/settled`, settle)).toMatchObject({
      status: 403,
      body: { error: { code: 'NOT_AUTHOR' } },
    })

    const outdated = authorViewer(
      {},
      {
        comments: [canvasComment(manifest({ headSha: OLD_HEAD }))],
        diffs: { [`${BASE_SHA}...${OLD_HEAD}`]: SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3') },
      }
    )
    expect(((await outdated.call('GET', '/api/prs/42')).body as PrBundle).selfReview).toBe(false)
    expect(await outdated.call('PUT', `/api/prs/42/points/${OTHER}/settled`, settle)).toMatchObject({
      status: 409,
      body: { error: { code: 'CANVAS_STALE' } },
    })

    const asked: string[] = []
    const secondTab = viewer(
      { comments: [canvasComment(manifest())], signedIn: true, routes: { user: { login: 'octocat' } } },
      canvasSha => {
        asked.push(canvasSha)
        return Promise.resolve(false)
      }
    )
    expect(((await secondTab.call('GET', '/api/prs/42')).body as PrBundle).selfReview).toBe(false)
    expect(asked).toEqual([HEAD_SHA])
    expect(await secondTab.call('PUT', `/api/prs/42/points/${OTHER}/settled`, settle)).toMatchObject({
      status: 409,
      body: { error: { code: 'RESOLVING_ELSEWHERE' } },
    })
    expect([...reviewer.posts, ...outdated.posts, ...secondTab.posts]).toEqual([])
  })
})

it('keeps the marks across canvases the reader never opened, and through a mark on the new one', async () => {
  const items = new Map<string, string>()
  const local = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  } as unknown as Storage
  const [APP, , APP_TEST] = RUN_PATH_MARKS as [string, string, string]
  /** A visit in this browser while the pull request's head is `sha`, whose diff is `diff`. */
  const visit = (sha: string, diff: string, diffs: Record<string, Error> = {}) => {
    const { gh, calls } = fakeGithub({
      comments: [canvasComment(manifest({ headSha: sha }))],
      diffs: { [`${BASE_SHA}...${sha}`]: diff, ...diffs },
      routes: {
        'repos/acme/widgets/pulls/42': { ...GH_PULL, head: { ...GH_PULL.head, sha } },
        [`repos/acme/widgets/compare/main...${sha}`]: { merge_base_commit: { sha: BASE_SHA } },
      },
    })
    const kept = browserState(local)
    const api = createViewerApi(target, {
      gh,
      state: createStateStore(kept, now),
      learn: artifact => kept.learn(artifact),
      now,
    })
    const call = (method: string, path: string, body: unknown = null) =>
      api.handle(method, new URL(path, 'http://viewer.test'), body)
    return {
      calls,
      call,
      open: async () => (await call('GET', '/api/prs/42')).body as PrBundle,
      mark: async (mark: string) => {
        const body = { marks: [mark], reviewed: true, canvasSha: sha, canvasMergeBaseSha: BASE_SHA }
        return ((await call('PUT', '/api/prs/42/reviewed', body)).body as StateResponse).state.reviewed
      },
    }
  }
  const first = visit(HEAD_SHA, SYNTHETIC_DIFF)
  await first.open()
  await first.mark(APP)
  await first.mark(APP_TEST)

  // The author pushed and generated canvases since; this browser sees only the last. While GitHub
  // refuses the diff the marks were made on, the page says so, and a mark does not replace them.
  const pushed = ['e'.repeat(40), SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')] as const
  const markedDiff = `${BASE_SHA}...${HEAD_SHA}`
  const limited = visit(...pushed, { [markedDiff]: new Error('HTTP 403: rate limit used up') })
  const refusal = { status: 502, body: { error: { message: 'HTTP 403: rate limit used up' } } }
  expect(await limited.call('GET', '/api/prs/42')).toMatchObject(refusal)
  const mark = { marks: [APP], reviewed: true, canvasSha: pushed[0], canvasMergeBaseSha: BASE_SHA }
  expect(await limited.call('PUT', '/api/prs/42/reviewed', mark)).toMatchObject(refusal)
  // When GitHub no longer has it, the page opens without them.
  const gone = visit(...pushed, { [markedDiff]: new Error('HTTP 404: Not Found') })
  expect((await gone.open()).state.reviewed).toEqual({})

  const later = visit(...pushed)
  const page = await later.open()
  expect(page.state.reviewed).toEqual({ [APP_TEST]: true })
  expect(page.marksCarriedFrom).toBe(HEAD_SHA)
  // Besides the head's diff, it asks for the one the marks were made on.
  expect(later.calls.filter(c => c.startsWith('diff '))).toHaveLength(2)

  // The first mark made here keeps the ones that followed, and waits on no request.
  const asked = later.calls.length
  expect(await later.mark(APP)).toEqual({ [APP]: true, [APP_TEST]: true })
  expect(later.calls.slice(asked)).toEqual([])
  expect((await later.open()).marksCarriedFrom).toBeUndefined()
})
