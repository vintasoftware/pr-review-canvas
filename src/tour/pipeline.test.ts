// @vitest-environment node
// The tour's steps end to end over the synthetic pull request: prepare writes the prompt and the
// context, build checks the model and writes the page, link remembers the artifact and comments,
// finish files the reader's plan, and the CLI prints what the skills read.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildCanvasComment } from '../canvas/comment.js'
import { type CliIo, reportFailure, UsageError } from '../commands.js'
import { TOUR_CAPS, TourContextSchema, type TourPlan } from '../contract/tour.js'
import { gitlabHost } from '../host/host.js'
import { DEFAULT_PROJECT_CONFIG, mergeProjectConfig } from '../project-config.js'
import { installRuntime, READER } from '../testing/artifact-runtime.js'
import { ghPost, makeTempDir, makeTestContext, type TestContext } from '../testing/fakes.js'
import {
  BASE_SHA,
  GH_ISSUE_COMMENTS,
  ghFor42,
  gitFor42,
  gitForLocal,
  HEAD_SHA,
  SYNTHETIC_DIFF,
} from '../testing/synthetic.js'
import { syntheticTour, syntheticTourModel, writeTourFiles } from '../testing/synthetic-tour.js'
import { buildTour, readTourContext, TourInvalidError } from './build.js'
import { runTour } from './commands.js'
import { finishTour, readPlanFile } from './finish.js'
import { linkTour, TOUR_COMMENT_MARKER, tourComment } from './link.js'
import { namedTourDir } from './named-dir.js'
import { type TOUR_DB_RULES, tourCapabilities, tourPageData } from './page.js'
import { guideHasRunRecipe, prepareTour } from './prepare.js'
import { renderTourPrompt } from './prompt.js'

let t: TestContext
afterEach(() => t?.cleanup())

const OPTS = { agent: 'claude', model: 'opus', harness: 'claude-code' as const, allowStale: false }
const URL = 'https://claude.ai/artifact/9Yf3Yu8gcqNS'

function capture(): { io: CliIo; out: string[]; err: string[]; last: () => Record<string, unknown> } {
  const out: string[] = []
  const err: string[] = []
  return {
    io: { stdout: l => out.push(l), stderr: l => err.push(l), json: true },
    out,
    err,
    last: () => JSON.parse(out.at(-1) ?? 'null') as Record<string, unknown>,
  }
}

async function prepared(extra: Parameters<typeof makeTestContext>[0] = {}) {
  t = await makeTestContext({ git: gitFor42(), gh: ghFor42(), ...extra })
  return prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: false, log: () => undefined })
}

/** PR 42's tour, written and built. */
async function built(extra: Parameters<typeof makeTestContext>[0] = {}) {
  const { tourDir, scenesDir } = await prepared(extra)
  await writeTourFiles(tourDir, scenesDir)
  return { tourDir, ...(await buildTour(t.ctx, tourDir, OPTS)) }
}

const plan = (over: Partial<TourPlan> = {}): TourPlan => ({
  repo: 'acme/widgets',
  number: 42,
  headSha: HEAD_SHA,
  mergeBaseSha: BASE_SHA,
  mode: 'reviewer',
  at: '2026-09-10T13:00:00.000Z',
  kept: 0,
  text: '# Review of PR #42 from its tour',
  changes: [
    { key: 'sum-over-product', path: 'src/app.ts', line: 4, comment: '**Change requested:** product' },
  ],
  ...over,
})

describe('tour prepare', () => {
  it('writes prompt.md, context.json, and an empty scenes dir, with the budget and the blast radius', async () => {
    const result = await prepared()
    const tourDir = t.ctx.tours.tourDir(HEAD_SHA)
    expect(result).toMatchObject({
      tourDir,
      headSha: HEAD_SHA,
      promptPath: path.join(tourDir, 'prompt.md'),
      contextPath: path.join(tourDir, 'context.json'),
      scenesDir: path.join(tourDir, 'scenes'),
      models: { claude: 'opus' },
      sharing: 'on',
      page: null,
      status: 'prepared',
      blastRadius: [],
      budget: { why: 1, whyMax: 4, decisions: 5, quiz: 5 },
      guide: null,
    })
    expect(result.sceneGuidePath).toMatch(/tour-kit\/scenes\.md$/)
    const context = TourContextSchema.parse(JSON.parse(await readFile(result.contextPath, 'utf8')))
    expect(context.stateRequired).toBe(false)
    expect(context.options).toEqual({
      microWorld: true,
      tryIt: false,
      finalQuiz: 'on',
      grill: true,
      dictation: true,
      ownChange: true,
    })
    const prompt = await readFile(result.promptPath, 'utf8')
    expect(prompt).not.toContain('{{')
    expect(prompt).toContain('at most **1 why landmark**')
    expect(prompt).toContain('never more than **4**')
    expect(prompt).toContain('```diff')
    expect(prompt).toContain('The project has no guide')
    expect(prompt).toContain('"landmarks"')
    expect(await readFile(path.join(tourDir, 'tour.log'), 'utf8')).toMatch(/ prepared /)
  })

  it('quotes what people said on the pull request, without the canvas and tour link comments', async () => {
    const zip = { name: 'canvas.zip', bytes: new Uint8Array([80, 75, 3, 4]), headSha: HEAD_SHA, prNumber: 42 }
    const tally = { reviewer: { decide: 1, check: 0, fyi: 0 }, authorOpen: 0, settled: 0 }
    const own = [buildCanvasComment(zip, tally, 65536), tourComment(syntheticTour(), URL)]
    const review = { ...GH_ISSUE_COMMENTS[0], id: 3001, submitted_at: '2026-09-09T09:00:00Z' }
    const { promptPath } = await prepared({
      gh: ghFor42({
        routes: {
          'repos/acme/widgets/issues/42/comments': {
            kind: 'json',
            body: [
              ...GH_ISSUE_COMMENTS,
              ...own.map((body, i) => ({ ...GH_ISSUE_COMMENTS[0], id: 2100 + i, body })),
            ],
          },
          'repos/acme/widgets/pulls/42/reviews': {
            kind: 'json',
            body: [{ ...review, state: 'COMMENTED', body: '## Naming\r\n\rKeep `sum`.' }],
          },
        },
      }),
    })
    const prompt = await readFile(promptPath, 'utf8')
    const said = prompt.slice(prompt.indexOf('### The conversation'), prompt.indexOf('## The guide'))
    expect(said).toContain(
      'ci-bot[bot]:\n\n> ## Naming\n> \n> Keep `sum`.\n\nci-bot[bot]:\n\n> Coverage 99%\n\n####'
    )
    expect(said).toContain(
      '#### `src/app.ts:4`, resolved\n\nreviewer:\n\n> Why not `a() * b()`?\n\noctocat:\n\n> Sum is what the spec says.'
    )
    expect(said).toContain('#### `src/app.ts:2`, outdated\n')
    expect(said).not.toContain('PR Review Canvas for commit')
    expect(said).not.toContain('PR Review Tour for commit')
  })

  it('says when there is no conversation: no comments yet, or no pull request', async () => {
    const none = { kind: 'json' as const, body: [] }
    const { promptPath } = await prepared({
      gh: ghFor42({
        routes: {
          'repos/acme/widgets/issues/42/comments': none,
          'repos/acme/widgets/pulls/42/comments': none,
        },
      }),
    })
    expect(await readFile(promptPath, 'utf8')).toContain('_No comments._')
    t = await makeTestContext({ git: gitForLocal(), gh: ghFor42() })
    const local = await prepareTour(
      t.ctx,
      { kind: 'local', source: 'uncommitted' },
      { force: false, log: () => undefined }
    )
    expect(await readFile(local.promptPath, 'utf8')).toContain('_No pull request, so no conversation._')
  })

  it('leaves the cover on reviewer for a change someone else wrote', async () => {
    const login = { canComment: true, tokenKind: 'classic' as const, login: 'reviewer' }
    const { tourDir } = await prepared({ capabilities: { get: async () => login } })
    expect((await readTourContext(tourDir)).options.ownChange).toBe(false)
  })

  it("runs a stranger's change only for a project that says so", async () => {
    const stranger = { canComment: true, tokenKind: 'classic' as const, login: 'reviewer' }
    const promptFor = async (tryIt: 'auto' | 'on', capabilities?: object) => {
      const config = { ...DEFAULT_PROJECT_CONFIG, tour: { ...DEFAULT_PROJECT_CONFIG.tour, tryIt } }
      t = await makeTestContext({
        git: gitFor42(),
        gh: ghFor42(),
        projectConfig: { config, warnings: [], source: null },
        repoRoot: await makeTempDir(),
        ...capabilities,
      })
      await mkdir(path.join(t.ctx.config.repoRoot, 'docs'), { recursive: true })
      await writeFile(
        path.join(t.ctx.config.repoRoot, 'docs', 'pr-tour.md'),
        '## Run the app\n```\npnpm start\n```\n'
      )
      const { promptPath } = await prepareTour(
        t.ctx,
        { kind: 'pr', number: 42 },
        { force: false, log: () => undefined }
      )
      const text = await readFile(promptPath, 'utf8')
      await t.cleanup()
      return {
        runs: text.includes("You may run this change's code"),
        recipe: text.includes('carries a `tryIt`'),
      }
    }
    const theirs = { capabilities: { get: async () => stranger } }
    expect(await promptFor('auto')).toEqual({ runs: true, recipe: true })
    expect(await promptFor('auto', theirs)).toEqual({ runs: false, recipe: false })
    expect(await promptFor('on', theirs)).toEqual({ runs: true, recipe: true })
  })

  it('raises the budget and requires a state landmark when the change touches a schema pattern', async () => {
    const config = { ...DEFAULT_PROJECT_CONFIG, highRisk: [{ pattern: 'src/app.ts', label: 'schema' }] }
    const result = await prepared({ projectConfig: { config, warnings: [], source: null } })
    expect(result.blastRadius).toEqual(['schema'])
    expect(result.budget).toEqual({ why: 2, whyMax: 4, decisions: 5, quiz: 5 })
    const prompt = await readFile(result.promptPath, 'utf8')
    expect(prompt).toContain('A state landmark is required')
  })

  it('reads the guide, turns try-it on when it has a run recipe, and says when a tour exists', async () => {
    t = await makeTestContext({ git: gitFor42(), gh: ghFor42() })
    t.ctx.config.repoRoot = t.dataDir
    await mkdir(path.join(t.dataDir, 'docs'), { recursive: true })
    await writeFile(
      path.join(t.dataDir, 'docs', 'pr-tour.md'),
      '# Guide\n\n## Run the app\n\n```bash\npnpm start\n```\n'
    )
    const first = await prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: false, log: () => undefined })
    expect(first.guide).toBe('docs/pr-tour.md')
    const context = TourContextSchema.parse(JSON.parse(await readFile(first.contextPath, 'utf8')))
    expect(context.options.tryIt).toBe(true)
    expect(await readFile(first.promptPath, 'utf8')).toContain('pnpm start')
    await writeTourFiles(first.tourDir, first.scenesDir)
    await buildTour(t.ctx, first.tourDir, OPTS)
    const again = await prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: false, log: () => undefined })
    expect(again.status).toBe('exists')
    // A forced run clears the model and the scenes, but not the published tour.
    const forced = await prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: true, log: () => undefined })
    expect(forced.status).toBe('prepared')
    expect(await t.ctx.tours.read(HEAD_SHA)).not.toBeNull()
    await expect(readFile(path.join(first.tourDir, 'tour-model.json'))).rejects.toThrow()
    // A project that turns try-it off keeps it off, whatever recipe the guide has.
    t.ctx.projectConfig = {
      config: { ...DEFAULT_PROJECT_CONFIG, tour: { ...DEFAULT_PROJECT_CONFIG.tour, tryIt: 'off' } },
      warnings: [],
      source: null,
    }
    const off = await prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: true, log: () => undefined })
    expect(TourContextSchema.parse(JSON.parse(await readFile(off.contextPath, 'utf8'))).options.tryIt).toBe(
      false
    )
  })

  it('names the local review it prepared', async () => {
    t = await makeTestContext({ git: gitForLocal(), gh: ghFor42() })
    const result = await prepareTour(
      t.ctx,
      { kind: 'local', source: 'uncommitted' },
      { force: false, log: () => undefined }
    )
    expect(result.local).toEqual({
      review: 'uncommitted',
      base: 'origin/main',
      headRef: 'feat/b',
      uncommitted: true,
    })
    expect(result.sharing).toBe('off')
    // Local work is its reader's own, so the cover starts them as the author.
    expect((await readTourContext(result.tourDir)).options.ownChange).toBe(true)
  })

  it('refuses where the project turned tours off, before it fetches anything', async () => {
    const tour = { ...DEFAULT_PROJECT_CONFIG.tour, enabled: false }
    const off = { config: { ...DEFAULT_PROJECT_CONFIG, tour }, warnings: [], source: null }
    await expect(prepared({ projectConfig: off })).rejects.toMatchObject({
      message: expect.stringContaining('stored on claude.ai'),
      hint: expect.stringContaining('tour.enabled: false'),
    })
  })

  it('knows a run recipe when a heading names running and a fence follows', () => {
    expect(guideHasRunRecipe('## Run the app\n```\npnpm start\n```')).toBe(true)
    expect(guideHasRunRecipe('## Start it\n\n```bash\nx\n```')).toBe(true)
    expect(guideHasRunRecipe('## Run the app\n\nno commands')).toBe(false)
    expect(guideHasRunRecipe(null)).toBe(false)
  })
})

describe('tour build', () => {
  it('stores the tour and writes the page: the shell, and tour.json with its icons drawn in', async () => {
    const result = await built()
    expect(result).toMatchObject({
      status: 'built',
      headSha: HEAD_SHA,
      title: 'Tour of PR 42',
      attempts: 1,
      page: null,
    })
    expect(result.files.map(f => f.as)).toEqual([
      'frame.js',
      'highlight.js',
      'index.html',
      'lang.js',
      'live.js',
      'markdown.js',
      'model.js',
      'prism.js',
      'scene-runtime.js',
      'scene.css',
      'syntax.css',
      'tour.css',
      'tour.js',
      'tour.json',
      'view.js',
    ])
    expect(result.files.every(f => f.changed)).toBe(true)
    // Only the grammars of the files the tour shows code of.
    const prism = await readFile(path.join(result.pageDir, 'prism.js'), 'utf8')
    expect(prism).toContain('languages.typescript')
    expect(prism).not.toContain('languages.ruby')
    expect(await readFile(path.join(result.pageDir, 'index.html'), 'utf8')).toContain(
      '<title>Tour of PR 42</title>'
    )
    const data = JSON.parse(await readFile(path.join(result.pageDir, 'tour.json'), 'utf8'))
    expect(data.key).toBe('42')
    expect(data.blobBase).toBe(`https://github.com/acme/widgets/blob/${HEAD_SHA}/`)
    expect(data.tour.landmarks[0].scene).toContain('<svg class="icon"')
    expect(data.tour.generator).toEqual({
      agent: 'claude',
      harness: 'claude-code',
      attempts: 1,
      model: 'opus',
    })
    expect(await t.ctx.tours.read(HEAD_SHA)).toMatchObject({ headSha: HEAD_SHA })
  })

  it('declares what the page uses, and leaves dictation out where the project does', async () => {
    const { capabilities } = await built()
    expect(Object.keys(capabilities)).toEqual(['db', 'user', 'comments', 'dictation'])
    await t.cleanup()
    const config = {
      ...DEFAULT_PROJECT_CONFIG,
      tour: { ...DEFAULT_PROJECT_CONFIG.tour, dictation: 'off' as const },
    }
    const silent = await built({ projectConfig: { config, warnings: [], source: null } })
    expect(silent.capabilities).not.toHaveProperty('dictation')
  })

  it('refuses an invalid model with one line per problem and exits 5 through the CLI', async () => {
    const { tourDir, scenesDir } = await prepared()
    const model = syntheticTourModel()
    model.decisions[0]!.anchor.path = 'src/nowhere.ts'
    await writeTourFiles(tourDir, scenesDir, model)
    const err = await buildTour(t.ctx, tourDir, OPTS).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TourInvalidError)
    expect(await t.ctx.tours.read(HEAD_SHA)).toBeNull()
    const { io, out } = capture()
    expect(reportFailure(io, err)).toBe(5)
    expect(out[0]).toMatch(/^ANCHOR_OUTSIDE_DIFF /)
    expect(JSON.parse(out[1] ?? '')).toMatchObject({ error: { code: 'MODEL_INVALID' } })
  })

  it('says the model is missing or not JSON, and that a dir was never prepared', async () => {
    const { tourDir } = await prepared()
    await expect(buildTour(t.ctx, tourDir, OPTS)).rejects.toThrow('tour-model.json does not exist')
    await writeFile(path.join(tourDir, 'tour-model.json'), '{ nope')
    const err = await buildTour(t.ctx, tourDir, OPTS).catch((e: unknown) => e)
    expect((err as TourInvalidError).report.errors[0]).toMatchObject({ code: 'SCHEMA', where: '(root)' })
    await expect(readTourContext(t.dataDir)).rejects.toThrow('has no context.json')
  })

  it('fills only the scenes a well-named landmark left out', async () => {
    const { tourDir, scenesDir } = await prepared()
    await writeTourFiles(tourDir, scenesDir)
    const file = path.join(tourDir, 'tour-model.json')
    const model = JSON.parse(await readFile(file, 'utf8'))
    model.landmarks[0].scene = '<div class="scene" data-technique="file">inline</div>'
    model.landmarks[3].id = '../../escape'
    await writeFile(file, JSON.stringify(model))
    const err = await buildTour(t.ctx, tourDir, OPTS).catch((e: unknown) => e)
    // The slug is refused by the schema, and no file outside the scenes was read for it.
    expect((err as TourInvalidError).report.errors.map(e => e.where)).toEqual(['landmarks.3.id'])
    await writeFile(file, JSON.stringify({ landmarks: 'none' }))
    await expect(buildTour(t.ctx, tourDir, OPTS)).rejects.toThrow(TourInvalidError)
  })

  it('refuses a tour dir from another data dir, and a head that moved unless told to go on', async () => {
    const { tourDir, scenesDir } = await prepared()
    await writeTourFiles(tourDir, scenesDir)
    const elsewhere = path.join(t.dataDir, 'copy')
    await mkdir(elsewhere, { recursive: true })
    await writeFile(path.join(elsewhere, 'context.json'), await readFile(path.join(tourDir, 'context.json')))
    await expect(buildTour(t.ctx, elsewhere, OPTS)).rejects.toMatchObject({ code: 'CANVAS_ELSEWHERE' })
    await t.cleanup()
    const git = gitFor42()
    t = await makeTestContext({ git, gh: ghFor42() })
    const refs = await prepareTour(
      t.ctx,
      { kind: 'refs', base: 'main', head: 'feat/b' },
      { force: false, log: () => undefined }
    )
    // Two refs may hold anyone's commits, so naming them makes nobody their author.
    const context = await readTourContext(refs.tourDir)
    expect(context.options.ownChange).toBe(false)
    expect(tourPageData(t.ctx.config.host, context, syntheticTour(), null).key).toBe(
      '--base main --head feat/b'
    )
    await writeTourFiles(refs.tourDir, refs.scenesDir)
    git.options.refs!['feat/b'] = 'c'.repeat(40)
    await expect(buildTour(t.ctx, refs.tourDir, OPTS)).rejects.toMatchObject({ code: 'CANVAS_STALE' })
    expect(await t.ctx.tours.read(HEAD_SHA)).toBeNull()
    expect((await buildTour(t.ctx, refs.tourDir, { ...OPTS, allowStale: true })).status).toBe('built')
  })

  it('builds in the folder it was given, though the data dir was moved since', async () => {
    const { tourDir, scenesDir } = await prepared()
    await writeTourFiles(tourDir, scenesDir)
    const file = path.join(tourDir, 'context.json')
    const context = JSON.parse(await readFile(file, 'utf8'))
    context.tourDir = path.join(t.dataDir, 'where-it-was')
    await writeFile(file, JSON.stringify(context))
    const result = await buildTour(t.ctx, tourDir, OPTS)
    expect(result.pageDir).toBe(path.join(tourDir, 'page'))
  })

  it('names what changed since the artifact was published, and the artifact to update', async () => {
    const { tourDir } = await built()
    await linkTour(t.ctx, tourDir, { url: URL, shared: false })
    const again = await buildTour(t.ctx, tourDir, { agent: 'codex', harness: 'codex', allowStale: false })
    expect(again.page).toEqual({ url: URL, headSha: HEAD_SHA })
    expect(again.files.filter(f => f.changed).map(f => f.as)).toEqual(['tour.json'])
  })

  it('builds a tour of uncommitted work, keeps its commit, and links to no forge', async () => {
    t = await makeTestContext({ git: gitForLocal(), gh: ghFor42() })
    const local = await prepareTour(
      t.ctx,
      { kind: 'local', source: 'uncommitted' },
      { force: false, log: () => undefined }
    )
    await writeTourFiles(local.tourDir, local.scenesDir)
    const result = await buildTour(t.ctx, local.tourDir, OPTS)
    expect(result.title).toBe('Tour of feat/b')
    const data = JSON.parse(await readFile(path.join(result.pageDir, 'tour.json'), 'utf8'))
    expect(data).toMatchObject({ key: 'uncommitted', blobBase: null, options: { ownChange: true } })
    expect((await t.ctx.tours.readIndex()).tours[local.headSha]).toMatchObject({ review: 'branch:feat/b' })
    expect(await linkTour(t.ctx, local.tourDir, { url: URL, shared: true })).toMatchObject({
      comment: { status: 'local' },
      askToShare: false,
    })
  })

  it('opens a file of a GitLab merge request where GitLab keeps it', async () => {
    const { tourDir } = await built()
    const tour = await t.ctx.tours.read(HEAD_SHA)
    const data = tourPageData(gitlabHost('gitlab.example.com'), await readTourContext(tourDir), tour!, null)
    expect(data.blobBase).toBe(`https://gitlab.example.com/acme/widgets/-/blob/${HEAD_SHA}/`)
  })
})

describe('the link to the canvas', () => {
  const LOCAL = 'http://localhost:3010/r/acme/widgets/review/42'
  /** Where the page links the canvas with these settings. */
  const linked = async (canvasLink: string, viewerLink: string | false = false) => {
    const { config } = mergeProjectConfig({ tour: { canvasLink }, sharing: { viewerLink } })
    const { pageDir } = await built({ projectConfig: { config, warnings: [], source: null } })
    const { canvas } = JSON.parse(await readFile(path.join(pageDir, 'tour.json'), 'utf8'))
    await t.cleanup()
    return canvas
  }

  it('goes to the review app on this machine, a viewer, or nowhere, as the project says', async () => {
    expect(await linked('local')).toBe(LOCAL)
    expect(await linked('viewer', 'https://viewer.example/')).toBe(
      'https://viewer.example/?pr=acme/widgets/42'
    )
    expect(await linked('https://other.example')).toBe('https://other.example/?pr=acme/widgets/42')
    // No viewer to link: the review app opens it all the same.
    expect(await linked('viewer')).toBe(LOCAL)
    expect(await linked('off')).toBeNull()
  })

  it('takes no address that is not a viewer’s', () => {
    expect(() => mergeProjectConfig({ tour: { canvasLink: 'javascript:alert(1)' } })).toThrow('canvasLink')
  })
})

describe('the rules of the database', () => {
  const ANA = `data/users/${READER}`
  /** Who may write where, asked of the stand-in for claude.ai with the rules `build` prints. */
  async function writes(reader: { isOwner?: boolean; readOnly?: boolean }) {
    const { db } = tourCapabilities(true) as { db: { rules: typeof TOUR_DB_RULES } }
    const page = {} as {
      claude: { use(name: string): Promise<{ doc(at: string): { set(data: object): Promise<void> } }> }
    }
    vi.stubGlobal('window', page)
    installRuntime({
      rules: db.rules,
      runtime: true,
      isOwner: false,
      canSend: 'available',
      docs: {},
      readOnly: false,
      slowMs: 0,
      uid: READER,
      ...reader,
    })
    vi.unstubAllGlobals()
    const store = await page.claude.use('db')
    const allowed: string[] = []
    for (const at of [
      `${ANA}/state`,
      'data/users/u_bo/state',
      `record/${READER}`,
      'record/u_bo',
      'live/tour',
    ]) {
      await store
        .doc(at)
        .set({})
        .then(
          () => allowed.push(at),
          () => undefined
        )
    }
    return allowed
  }

  it("give each reader their own part and their own sign-off, and the tour's document to its owner", async () => {
    expect(await writes({})).toEqual([`${ANA}/state`, `record/${READER}`])
    expect(await writes({ isOwner: true })).toEqual([`${ANA}/state`, `record/${READER}`, 'live/tour'])
    expect(await writes({ readOnly: true })).toEqual([])
  })
})

describe('tour link', () => {
  let posts: Array<{ body: string }> = []
  beforeEach(() => {
    posts = []
  })
  /** The forge takes the comment and answers with it. */
  const taking = () => ({
    gh: ghFor42({
      postRoutes: {
        'repos/acme/widgets/issues/42/comments': ghPost(body => {
          posts.push(body as { body: string })
          return { ...GH_ISSUE_COMMENTS[0], id: 7001, ...(body as object) }
        }),
      },
    }),
  })

  it('remembers the artifact without the key a copied link carries, and writes the tour document', async () => {
    const { tourDir } = await built()
    const linked = await linkTour(t.ctx, tourDir, { url: `${URL}?sk=secret#plan`, shared: false })
    expect(linked).toMatchObject({
      url: URL,
      comment: { status: 'private' },
      tourDoc: { path: 'live/tour' },
      askToShare: true,
    })
    expect(JSON.parse(await readFile(linked.tourDoc.file, 'utf8'))).toEqual({
      url: URL,
      repo: 'acme/widgets',
      number: 42,
      title: 'feat: add b',
      headSha: HEAD_SHA,
      mergeBaseSha: BASE_SHA,
      prHead: HEAD_SHA,
    })
    expect(posts).toEqual([])
    const next = await prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: false, log: () => undefined })
    expect(next).toMatchObject({ status: 'exists', page: { url: URL, headSha: HEAD_SHA } })
  })

  it('posts one comment once others can open the tour, and none when the project says so', async () => {
    const { tourDir } = await built(taking())
    const linked = await linkTour(t.ctx, tourDir, { url: URL, shared: true })
    expect(linked).toMatchObject({ comment: { status: 'posted' }, askToShare: false })
    expect(posts).toHaveLength(1)
    expect(posts[0]?.body).toContain(URL)
    t.ctx.projectConfig = {
      config: {
        ...DEFAULT_PROJECT_CONFIG,
        tour: { ...DEFAULT_PROJECT_CONFIG.tour, share: 'off', shareWithOrganization: false },
      },
      warnings: [],
      source: null,
    }
    expect(await linkTour(t.ctx, tourDir, { url: URL, shared: true })).toMatchObject({
      comment: { status: 'off' },
    })
    expect(await linkTour(t.ctx, tourDir, { url: URL, shared: false })).toMatchObject({ askToShare: false })
    expect(posts).toHaveLength(1)
  })

  it('refuses an address that is no artifact, and a tour that was never built', async () => {
    const { tourDir } = await prepared()
    await expect(
      linkTour(t.ctx, tourDir, { url: 'https://evil.example/artifact/x', shared: false })
    ).rejects.toThrow("is not an artifact's address")
    await expect(linkTour(t.ctx, tourDir, { url: URL, shared: false })).rejects.toThrow('has no tour.json')
  })

  it('says what the tour has, and holds none of it', () => {
    const body = tourComment(syntheticTour(), URL)
    expect(body).toContain(`[Take the tour](${URL}): 4 landmarks, 1 decision, 1 question. It touches schema.`)
    expect(body.endsWith(TOUR_COMMENT_MARKER)).toBe(true)
    expect(body).not.toContain('Sum over product')
    expect(tourComment(syntheticTour({ blastRadius: [] }), URL)).not.toContain('touches')
  })
})

describe('tour finish', () => {
  it("files a reviewer's plan and queues each change once in their pending review", async () => {
    await built()
    const result = await finishTour(t.ctx, plan())
    expect(result).toMatchObject({ status: 'filed', mode: 'reviewer', changes: 1, queued: 1, edited: 0 })
    expect(await readFile(result.planPath, 'utf8')).toBe('# Review of PR #42 from its tour\n')
    expect((await finishTour(t.ctx, plan())).queued).toBe(1)
    const { pending } = await t.ctx.state.read(42)
    expect(pending).toMatchObject([
      { path: 'src/app.ts', line: 4, side: 'new', body: '**Change requested:** product', headSha: HEAD_SHA },
    ])
  })

  it('makes the drafts what the plan confirmed last says, and leaves the reader their own', async () => {
    await built()
    const drafts = async () => (await t.ctx.state.read(42)).pending.map(p => p.body)
    const diff = { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }
    const line = { path: 'src/app.ts', line: 4, side: 'new' as const }
    await t.ctx.state.addPending(42, { ...line, body: 'typed in the review app', ...diff }, diff)
    const [change] = plan().changes
    const asking = (comment: string) => plan({ changes: [{ ...change!, comment }] })
    await finishTour(t.ctx, asking('first'))
    await finishTour(t.ctx, asking('reworded'))
    expect(await drafts()).toEqual(['typed in the review app', 'reworded'])
    // The answer is now to keep it: the request is withdrawn.
    expect(await finishTour(t.ctx, plan({ changes: [] }))).toMatchObject({ queued: 0, edited: 0 })
    expect(await drafts()).toEqual(['typed in the review app'])
    // One they already sent is on the pull request: only new words ask for it again.
    await finishTour(t.ctx, asking('sent'))
    const send = async () => {
      const { pending } = await t.ctx.state.read(42)
      const sending = pending.filter(p => p.tour !== undefined)
      await t.ctx.state.completePending(42, sending, [])
    }
    await send()
    expect(await finishTour(t.ctx, asking('sent'))).toMatchObject({ queued: 0, edited: 0 })
    expect(await drafts()).toEqual(['typed in the review app'])
    // Sending it in their own words changes nothing of that: the plan's words are what is compared.
    const rewording = async (body: string) => {
      const draft = (await t.ctx.state.read(42)).pending.at(-1)!
      await t.ctx.state.editPending(42, draft.id, { body })
    }
    await finishTour(t.ctx, asking('second thought'))
    await rewording('second thought, nicely put')
    await send()
    expect(await finishTour(t.ctx, asking('second thought'))).toMatchObject({ queued: 0 })
    expect(await finishTour(t.ctx, asking('something else'))).toMatchObject({ queued: 1 })
    // A draft the reader reworded by hand is theirs, whatever the next plan says.
    await finishTour(t.ctx, asking('third'))
    await rewording('by hand')
    expect(await finishTour(t.ctx, asking('fourth'))).toMatchObject({ queued: 0, edited: 1 })
    expect(await drafts()).toEqual(['typed in the review app', 'by hand'])
  })

  it('queues nothing for the author, for local work, or on a pull request that moved', async () => {
    await built()
    expect(await finishTour(t.ctx, plan({ mode: 'author' }))).toMatchObject({ mode: 'author', queued: 0 })
    expect(await finishTour(t.ctx, plan({ number: null }))).toMatchObject({ queued: 0 })
    const moved = await finishTour(t.ctx, plan({ headSha: 'd'.repeat(40) }))
    expect(moved).toMatchObject({ queued: 0, outdated: true })
    expect((await t.ctx.state.read(42)).pending).toEqual([])
  })

  it('refuses a plan for another repository', async () => {
    await built()
    await expect(finishTour(t.ctx, plan({ repo: 'evil/widgets' }))).rejects.toMatchObject({
      code: 'CANVAS_REPO_MISMATCH',
    })
  })

  it('reads the document alone or as the artifact tools save it, and refuses anything else', async () => {
    await built()
    const file = path.join(t.dataDir, 'plan-doc.txt')
    await writeFile(file, JSON.stringify(plan()))
    expect(await readPlanFile(file)).toEqual(plan())
    await writeFile(file, `${JSON.stringify({ notice: 'data', id: 'plan', data: plan(), version: 3 })}\n`)
    expect(await readPlanFile(file)).toEqual(plan())
    await writeFile(file, JSON.stringify(plan({ headSha: '../../etc' })))
    await expect(readPlanFile(file)).rejects.toThrow("is not a tour's plan: headSha")
    await writeFile(file, 'not json')
    await expect(readPlanFile(file)).rejects.toThrow('is not one JSON document')
    await expect(readPlanFile(path.join(t.dataDir, 'absent'))).rejects.toThrow('does not exist')
  })
})

describe('the tour CLI', () => {
  it('runs each step and prints what the skills read', async () => {
    t = await makeTestContext({ git: gitFor42(), gh: ghFor42() })
    const { io, out, err, last } = capture()
    const run = (...argv: string[]) => runTour(t.ctx, argv, io)
    expect(await run('status', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ status: 'missing', headSha: null, page: null, postWhenShared: true })
    expect(await run('plan', '--pr', '42')).toBe(0)
    expect(last()).toEqual({ status: 'unfinished', page: null })
    // The author took the tour a teammate built, and filed the plan here: it is found here.
    const doc = path.join(t.dataDir, 'their-tour.json')
    await writeFile(doc, JSON.stringify(plan({ mode: 'author', text: '# Theirs' })))
    expect(await run('finish', doc)).toBe(0)
    expect(await run('plan', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ status: 'finished', headSha: HEAD_SHA, outdated: false, changes: 1 })
    expect(await readFile(String(last()['planPath']), 'utf8')).toBe('# Theirs\n')
    await writeFile(doc, JSON.stringify(plan()))
    expect(await run('finish', doc)).toBe(0)

    expect(await run('prepare', '--pr', '42')).toBe(0)
    expect(err).toContain('prompt')
    const { tourDir, scenesDir } = last() as { tourDir: string; scenesDir: string }
    const model = path.join(tourDir, 'tour-model.json')
    await writeTourFiles(tourDir, scenesDir)
    expect(await run('validate', model, '--tour', tourDir, '--human')).toBe(0)
    expect(out.at(-1)).toBe(
      'ok: tour-model.json passes: 1 why landmarks (budget 1, ceiling 4), 1 decisions (budget 2), 1 questions (budget 3)'
    )
    expect(await run('validate', model, '--tour', tourDir)).toBe(0)
    expect(last()).toEqual({ ok: true, errors: [] })
    expect(await run('build', tourDir, '--agent', 'claude', '--harness', 'claude-code')).toBe(0)
    expect(await run('link', tourDir, '--url', URL)).toBe(0)
    expect(await run('status', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ status: 'ready', headSha: HEAD_SHA, tourDir, page: { url: URL } })

    expect(await run('plan', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ status: 'unfinished', page: { url: URL } })
    const file = path.join(t.dataDir, 'doc.json')
    await writeFile(file, JSON.stringify(plan({ mode: 'author', kept: 2, text: '# Re-implement' })))
    expect(await run('finish', file)).toBe(0)
    expect(await run('plan', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ status: 'finished', outdated: false, changes: 1, kept: 2 })
    expect(await readFile(String(last()['planPath']), 'utf8')).toBe('# Re-implement\n')
    // Two refs are a review of their own, which names the refs again. The diff is the same one here.
    expect(await run('status', '--base', 'main', '--head', 'feat/b')).toBe(0)
    expect(last()).toMatchObject({ status: 'ready', postWhenShared: false })

    const hunk = (await readTourContext(tourDir)).files[0]!.hunks[0]!
    expect(await run('hunk', tourDir, hunk.id)).toBe(0)
    expect(last()['diff']).toMatch(/^@@ /)
    expect(await run('hunk', tourDir, hunk.id, '--from', '2', '--to', '2')).toBe(0)
    expect(await run('gallery')).toBe(0)
    expect(last()).toMatchObject({ status: 'listed' })
    expect(await run('gallery', 'no-such-scene', '--out', t.dataDir)).toBe(5)

    // A tour written again asks its decisions again, so the plan of the one before it is over.
    expect(await run('prepare', '--pr', '42', '--force')).toBe(0)
    expect(await run('plan', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ status: 'unfinished' })
    // A project whose tours not everyone may read posts nothing by itself.
    const tour = { ...DEFAULT_PROJECT_CONFIG.tour, shareWithOrganization: false }
    t.ctx.projectConfig = { config: { ...DEFAULT_PROJECT_CONFIG, tour }, warnings: [], source: null }
    expect(await run('status', '--pr', '42')).toBe(0)
    expect(last()).toMatchObject({ postWhenShared: false })
  })

  it('prints each problem of an invalid model, as lines or as JSON', async () => {
    const { tourDir, scenesDir } = await prepared()
    const model = syntheticTourModel()
    model.landmarks[1]!.title = 'x'.repeat(TOUR_CAPS.landmarkTitle + 1)
    await writeTourFiles(tourDir, scenesDir, model)
    const { io, out, last } = capture()
    const argv = ['validate', path.join(tourDir, 'tour-model.json'), '--tour', tourDir]
    expect(await runTour(t.ctx, [...argv, '--human'], io)).toBe(5)
    expect(out).toEqual([expect.stringMatching(/^TEXT_TOO_LONG landmarks\.1\.title/)])
    expect(await runTour(t.ctx, argv, io)).toBe(5)
    expect(last()).toMatchObject({ ok: false, errors: [{ code: 'TEXT_TOO_LONG' }] })
  })

  it('names the state landmark apart from the budget', async () => {
    const { tourDir, scenesDir } = await prepared()
    const model = syntheticTourModel()
    model.landmarks[2]!.state = true
    await writeTourFiles(tourDir, scenesDir, model)
    const { io, out } = capture()
    await runTour(
      t.ctx,
      ['validate', path.join(tourDir, 'tour-model.json'), '--tour', tourDir, '--human'],
      io
    )
    expect(out.at(-1)).toContain('0 why landmarks (budget 1, ceiling 4) and the state landmark')
  })

  it('previews through the CLI, and says so on a machine with no browser', async () => {
    const { tourDir, scenesDir } = await prepared()
    await writeTourFiles(tourDir, scenesDir)
    vi.stubEnv('PATH', '')
    vi.stubEnv('PR_REVIEW_BROWSER', '')
    try {
      const { io, last } = capture()
      expect(await runTour(t.ctx, ['preview', tourDir], io)).toBe(0)
      expect(last()['status']).toMatch(/^(no-browser|previewed)$/)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it.each([
    [[], 'tour takes a step'],
    [['constructor'], 'tour takes a step'],
    [['prepare'], 'prepare needs a target'],
    [['validate', 'x'], 'usage: pr-review tour validate'],
    [['validate', '--tour', 'x'], 'usage: pr-review tour validate'],
    [['preview'], 'usage: pr-review tour preview'],
    [['preview', 'x', '--landmark', 'a', '--picture', 'a'], 'usage: pr-review tour preview'],
    [['build', 'x', '--agent', 'claude', '--harness', 'vim'], 'usage: pr-review tour build'],
    [['build', 'x', '--harness', 'other'], 'usage: pr-review tour build'],
    [['link', 'x'], 'usage: pr-review tour link'],
    [['finish'], 'usage: pr-review tour finish'],
    [['hunk', 'x'], 'usage: pr-review tour hunk'],
    [['hunk', 'x', 'h', '--from', '2'], 'usage: pr-review tour hunk'],
    [['hunk', 'x', 'h', '--from', '0', '--to', '2'], 'usage: pr-review tour hunk'],
  ])('refuses %j', async (argv, message) => {
    t = await makeTestContext({ git: gitFor42(), gh: ghFor42() })
    await expect(runTour(t.ctx, argv, capture().io)).rejects.toThrow(message)
  })

  it('names an unknown hunk or landmark as a usage error, and rethrows invalid models', async () => {
    const { tourDir, scenesDir } = await prepared()
    const badHunk = await runTour(t.ctx, ['hunk', tourDir, 'nope'], capture().io).catch((e: unknown) => e)
    expect(badHunk).toBeInstanceOf(UsageError)
    const hunkOut = capture()
    expect(reportFailure(hunkOut.io, badHunk)).toBe(2)
    expect(JSON.parse(hunkOut.out[0] ?? '')).toMatchObject({
      error: { code: 'BAD_REQUEST', message: expect.stringContaining('no hunk nope') },
    })

    await writeFile(path.join(tourDir, 'tour-model.json'), '{ nope')
    const badModel = await runTour(t.ctx, ['preview', tourDir], capture().io).catch((e: unknown) => e)
    expect(badModel).toBeInstanceOf(TourInvalidError)
    const modelOut = capture()
    expect(reportFailure(modelOut.io, badModel)).toBe(5)
    expect(JSON.parse(modelOut.out.at(-1) ?? '')).toMatchObject({ error: { code: 'MODEL_INVALID' } })

    await writeTourFiles(tourDir, scenesDir)
    const badLandmark = await runTour(t.ctx, ['preview', tourDir, '--landmark', 'nope'], capture().io).catch(
      (e: unknown) => e
    )
    expect(badLandmark).toBeInstanceOf(UsageError)
    const landmarkOut = capture()
    expect(reportFailure(landmarkOut.io, badLandmark)).toBe(2)
    expect(JSON.parse(landmarkOut.out[0] ?? '')).toMatchObject({
      error: { code: 'BAD_REQUEST', message: expect.stringContaining('no landmark "nope"') },
    })
  })

  it('reads the tour dir a command line names, so the data dir can follow it', () => {
    expect(namedTourDir(['build', '/d', '--agent', 'claude'])).toBe('/d')
    expect(namedTourDir(['link', '/d', '--url', 'u'])).toBe('/d')
    expect(namedTourDir(['preview', '/d', '--landmark', 'x'])).toBe('/d')
    expect(namedTourDir(['preview', '--picture', 'x', '/d'])).toBe('/d')
    expect(namedTourDir(['validate', 'm.json', '--tour', '/d'])).toBe('/d')
    expect(namedTourDir(['validate', 'm.json'])).toBeUndefined()
    expect(namedTourDir(['prepare', '--pr', '1'])).toBeUndefined()
  })
})

describe('the tour prompt', () => {
  it('fills every token and refuses one it does not know', async () => {
    const result = await prepared()
    const context = TourContextSchema.parse(JSON.parse(await readFile(result.contextPath, 'utf8')))
    const patches = (await t.ctx.derived.ensure({ headSha: HEAD_SHA, mergeBaseSha: context.mergeBaseSha }))
      .patches
    const text = renderTourPrompt(
      context,
      patches,
      '{{META}}|{{GUIDE}}|{{MICRO_WORLD}}|{{TRY_IT}}|{{CATEGORIES}}',
      { sceneGuidePath: '/g.md', guidePath: 'docs/pr-tour.md', comments: null }
    )
    expect(text).toContain('Pull request: #42')
    expect(text).toContain('Try-it recipes are off')
    expect(text).toContain('`pokayoke`')
    expect(() =>
      renderTourPrompt(context, patches, '{{NOPE}}', {
        sceneGuidePath: '/g.md',
        guidePath: 'docs/pr-tour.md',
        comments: null,
      })
    ).toThrow('unknown token {{NOPE}}')
    const long = renderTourPrompt(context, { ...patches, big: 'x\n'.repeat(2000) }, '{{DIFFS}}', {
      sceneGuidePath: '/g.md',
      guidePath: 'docs/pr-tour.md',
      comments: null,
    })
    expect(long).toContain('not inlined')
  })
})

describe('a tour that updates an earlier one', () => {
  const OLD = 'e'.repeat(40)
  let oldGit = gitFor42()

  /** PR 42 whose head has an ancestor commit, of the same diff, with a tour the author took. */
  async function withOldTour(incremental = true) {
    const git = gitFor42()
    Object.assign(git.options.refs ?? {}, { old: OLD })
    Object.assign(git.options.diffs ?? {}, { [`${BASE_SHA}..${OLD}`]: SYNTHETIC_DIFF })
    git.options.ancestors = { ...git.options.ancestors, [`${OLD}..${HEAD_SHA}`]: true }
    t = await makeTestContext({ git, gh: ghFor42() })
    oldGit = git
    t.ctx.projectConfig = {
      config: { ...DEFAULT_PROJECT_CONFIG, tour: { ...DEFAULT_PROJECT_CONFIG.tour, incremental } },
      warnings: [],
      source: null,
    }
    await t.ctx.tours.write(syntheticTour({ headSha: OLD, generatedAt: '2026-09-09T12:00:00.000Z' }), '42')
  }

  const prepare = (force = false) =>
    prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force, log: () => undefined })

  it('copies the earlier tour and its pictures, says how the files relate, and tells the agent what carries', async () => {
    await withOldTour()
    // The respect landmark was drawn as a micro-world alone.
    const micro = '<div class="scene" data-technique="checks">try it</div>'
    const old = await t.ctx.tours.read(OLD)
    const landmarks = old!.landmarks.map(({ scene, ...l }) =>
      l.id === 'respect' ? { ...l, micro } : { ...l, scene }
    )
    await t.ctx.tours.write({ ...old!, landmarks }, '42')
    const result = await prepare()
    const basisDir = path.join(result.tourDir, 'basis')
    expect(result.basis).toEqual({
      tourSha: OLD,
      modelPath: path.join(basisDir, 'tour-model.json'),
      scenesDir: path.join(basisDir, 'scenes'),
    })
    const model = JSON.parse(await readFile(result.basis!.modelPath, 'utf8'))
    expect(model.landmarks.map((l: { id: string }) => l.id)).toEqual(
      syntheticTourModel().landmarks.map(l => l.id)
    )
    expect(model.landmarks.every((l: object) => !('scene' in l) && !('micro' in l))).toBe(true)
    expect((await readdir(result.basis!.scenesDir)).sort()).toEqual([
      'before.scene.html',
      'respect.micro.html',
      'sum.scene.html',
      'world.scene.html',
    ])
    expect(await readFile(path.join(result.basis!.scenesDir, 'respect.micro.html'), 'utf8')).toBe(micro)
    const context = TourContextSchema.parse(JSON.parse(await readFile(result.contextPath, 'utf8')))
    // The head's diff is the old commit's, so every file carries.
    expect(context.basis?.files).toMatchObject({ changed: [], added: [], removed: [] })
    expect(context.basis?.files.unchanged).toEqual(context.files.map(f => f.path).sort())
    const prompt = await readFile(result.promptPath, 'utf8')
    expect(prompt).toContain('## The earlier tour')
    expect(prompt).toContain(`An earlier version of this change, \`${OLD}\``)
    expect(prompt).toContain('; changed: none; new: none. These are gone from the diff: none.')
  })

  it('starts blank with --force, with tour.incremental off, and with a tour this clone cannot read', async () => {
    await withOldTour()
    const forced = await prepare(true)
    expect(forced.basis).toBeUndefined()
    expect(await readFile(forced.promptPath, 'utf8')).not.toContain('## The earlier tour')
    await t.cleanup()
    await withOldTour(false)
    expect((await prepare()).basis).toBeUndefined()
    // One the index names but whose file is gone, or whose commit this clone no longer has.
    await t.cleanup()
    await withOldTour()
    await rm(path.join(t.ctx.tours.tourDir(OLD), 'tour.json'))
    expect((await prepare()).basis).toBeUndefined()
    await t.cleanup()
    await withOldTour()
    delete oldGit.options.refs?.['old']
    expect((await prepare()).basis).toBeUndefined()
  })

  it('starts from the earlier tour though its commit was amended or rebased away', async () => {
    await withOldTour()
    delete oldGit.options.ancestors?.[`${OLD}..${HEAD_SHA}`]
    expect((await prepare()).basis?.tourSha).toBe(OLD)
  })

  it('writes a new tour for the same commit against another base', async () => {
    await withOldTour()
    const { tourDir, scenesDir } = await prepare()
    await writeTourFiles(tourDir, scenesDir)
    await buildTour(t.ctx, tourDir, OPTS)
    expect((await prepare()).status).toBe('exists')
    oldGit.options.diffs![`${OLD}..${HEAD_SHA}`] = SYNTHETIC_DIFF
    const tour = await t.ctx.tours.read(HEAD_SHA)
    await t.ctx.tours.write({ ...tour!, mergeBaseSha: OLD }, '42')
    expect((await prepare()).status).toBe('prepared')
  })

  /** A tour of PR 42's branch, made before the pull request, at `headSha`. */
  async function withBranchTour(headSha: string) {
    await withOldTour()
    await t.cleanup()
    t = await makeTestContext({ git: oldGit, gh: ghFor42() })
    const { headRef } = syntheticTour().pr
    oldGit.options.refs![`refs/heads/${headRef}`] = HEAD_SHA
    const page = { url: URL, headSha, files: {} }
    const pr = { ...syntheticTour().pr, number: null, headSha }
    await t.ctx.tours.write(syntheticTour({ headSha, pr }), `branch:${headRef}`)
    await t.ctx.tours.setPage(`branch:${headRef}`, page)
    return page
  }

  it("takes over the artifact of the pull request's branch, on the same commit or a later one", async () => {
    for (const sha of [HEAD_SHA, OLD]) {
      const page = await withBranchTour(sha)
      const result = await prepare()
      expect(result).toMatchObject({ status: 'prepared', page, basis: { tourSha: sha } })
      await writeTourFiles(result.tourDir, result.scenesDir)
      const next = { title: 'Tour of PR 42', page: { url: URL } }
      expect(await buildTour(t.ctx, result.tourDir, OPTS)).toMatchObject(next)
      // Built and not published yet, it is still that artifact.
      expect(await buildTour(t.ctx, result.tourDir, OPTS)).toMatchObject(next)
      const linked = await linkTour(t.ctx, result.tourDir, { url: URL, shared: false })
      expect(linked.askToShare).toBe(true)
      expect(Object.keys((await t.ctx.tours.readIndex()).pages)).toEqual(['42'])
      expect((await prepare()).status).toBe('exists')
      await t.cleanup()
    }
  })

  it('leaves alone the artifact of a branch that only has the same name, as a fork may give its own', async () => {
    // The fork built on the user's branch, so its commit has theirs behind it, and theirs has not its own.
    await withBranchTour(OLD)
    oldGit.options.refs![`refs/heads/${syntheticTour().pr.headRef}`] = OLD
    const result = await prepare()
    expect(result.page).toBeNull()
    expect(result.basis).toBeUndefined()
  })
})
