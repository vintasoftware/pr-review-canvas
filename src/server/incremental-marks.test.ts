// @vitest-environment node
// A reviewer comes back to a pull request whose author pushed and generated canvases meanwhile. Their
// marks are on the new canvas for the code that did not change, however many canvases their machine
// missed, the page says where they came from, and the first mark on the new canvas keeps them.
import type { PrBundle, StateResponse } from '../contract/api.js'
import { canvasOf, cardMarks, reviewedCards, SPLIT, TOUCHED_APP } from '../testing/carry-marks-cases.js'
import {
  type FakeGit,
  ghHandler,
  ghJson,
  makeTestContext,
  moveFakeHead,
  TEST_REPO,
  type TestContext,
} from '../testing/fakes.js'
import { BASE_SHA, GH_PULL, ghFor42, gitFor42, SYNTHETIC_DIFF } from '../testing/synthetic.js'
import { withMarks } from '../../static/js/progress.js'
import { createApp } from './app.js'

const HEADERS = {
  host: 'localhost:3010',
  origin: 'http://localhost:3010',
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
}
const TOUCHED_NEW = SYNTHETIC_DIFF.replace('+export const fresh = true', '+export const fresh = 2')

const APP = 'run-path src/app.ts'
const APP_TEST = 'run-path src/app.test.ts'
const NEW_NAME = 'run-path src/new-name.ts'
/** A canvas that shows both chunks of src/app.ts in its first layer. */
const WHOLE_APP = { ...SPLIT, 'run-path': { ...SPLIT['run-path'], 'src/app.ts': [1, 2] } }

let t: TestContext
let git: FakeGit
let head: string
let pushes: number
afterEach(() => t.cleanup())

beforeEach(async () => {
  pushes = 0
  git = gitFor42()
  t = await makeTestContext({
    git,
    gh: ghFor42({
      routes: {
        'repos/acme/widgets/pulls/42': ghHandler(() => ({
          ...GH_PULL,
          head: { ...GH_PULL.head, sha: head },
        })),
        'repos/acme/widgets/issues/42/comments': ghJson([]),
      },
    }),
  })
})

/** The author pushes a commit that makes the pull request's diff `diff`. */
function push(diff: string): string {
  head = String(++pushes).repeat(40)
  moveFakeHead(git, { headSha: head, mergeBaseSha: BASE_SHA, diff })
  return head
}

/** The author's canvas of the head reaches this machine: generated from `basis`, or from a blank page. */
async function canvasArrives(basis?: string, split: Parameters<typeof canvasOf>[1] = SPLIT): Promise<void> {
  const artifact = canvasOf(head, split)
  await t.ctx.canvases.write(
    head,
    basis === undefined ? artifact : { ...artifact, basisCanvasSha: basis },
    {
      formatVersion: 1,
      tool: { name: 'pr-review', version: '0.5.0' },
      repo: TEST_REPO,
      prNumber: 42,
      headSha: head,
      mergeBaseSha: BASE_SHA,
      baseRef: 'main',
      headRef: 'feat/b',
      generatedAt: artifact.generatedAt,
      generator: artifact.generator,
    },
    42
  )
}

/** The page of the head's canvas, with the cards it shows as reviewed. */
async function open(): Promise<PrBundle & { cards: string[] }> {
  const res = await createApp(t.ctx).request('/api/prs/42', { headers: HEADERS })
  const page = (await res.json()) as PrBundle
  expect(page.canvas?.headSha).toBe(head)
  return { ...page, cards: reviewedCards(page.artifact!, page.state) }
}

async function mark(card: string, split: Parameters<typeof canvasOf>[1] = SPLIT): Promise<StateResponse> {
  const res = await createApp(t.ctx).request('/api/prs/42/reviewed', {
    method: 'PUT',
    headers: HEADERS,
    body: JSON.stringify({
      marks: cardMarks(split, card),
      reviewed: true,
      headSha: head,
      mergeBaseSha: BASE_SHA,
      canvasSha: head,
    }),
  })
  expect(res.status).toBe(200)
  return (await res.json()) as StateResponse
}

/** The first canvas, opened and marked. */
async function reviewed(...cards: string[]): Promise<string> {
  const first = push(SYNTHETIC_DIFF)
  await canvasArrives()
  await open()
  for (const card of cards) await mark(card)
  return first
}

it('shows the marks of the files a push left untouched, and names the canvas they came from', async () => {
  const first = await reviewed(APP, APP_TEST)
  push(TOUCHED_APP)
  await canvasArrives(first)
  const page = await open()
  expect(page.status).toBe('ready')
  expect(page.cards).toEqual([APP_TEST])
  expect(page.marksCarriedFrom).toBe(first)
})

it('keeps the marks across canvases this machine never had, twice in a row', async () => {
  const first = await reviewed(APP, APP_TEST)
  const missed = push(TOUCHED_NEW)
  push(TOUCHED_APP)
  await canvasArrives(missed)
  const third = await open()
  expect(third.cards).toEqual([APP_TEST])
  expect(third.marksCarriedFrom).toBe(first)

  // Nothing was marked on the third, so its marks are still the first one's.
  const missedToo = push(TOUCHED_NEW)
  push(TOUCHED_NEW)
  await canvasArrives(missedToo)
  const fifth = await open()
  // The head changed src/app.ts back to what was read.
  expect(fifth.cards).toEqual([APP, APP_TEST])
  expect(fifth.marksCarriedFrom).toBe(first)
})

it('keeps the carried marks when the reviewer marks something on the new canvas', async () => {
  await reviewed(APP, APP_TEST)
  const missed = push(TOUCHED_NEW)
  const third = push(TOUCHED_APP)
  await canvasArrives(missed)
  await open()
  const { state } = await mark(APP)
  expect(state.reviewed).toEqual(withMarks({}, cardMarks(SPLIT, APP, APP_TEST), true))
  expect(state.reviewedCanvasSha).toBe(third)
  // They are the new canvas's own marks now, so the page names no other, and the next skip starts there.
  const page = await open()
  expect(page.state.reviewed).toEqual(state.reviewed)
  expect(page.marksCarriedFrom).toBeUndefined()
  const missedToo = push(TOUCHED_NEW)
  push(TOUCHED_APP)
  await canvasArrives(missedToo)
  const fifth = await open()
  expect(fifth.state.reviewed).toEqual(state.reviewed)
  expect(fifth.marksCarriedFrom).toBe(third)
})

it('counts a marked layer in the sign-off, so approval is not asked twice', async () => {
  await reviewed('run-path')
  const missed = push(TOUCHED_NEW)
  push(TOUCHED_NEW)
  await canvasArrives(missed)
  expect((await open()).cards).toEqual(['run-path', APP, NEW_NAME, APP_TEST])
  const res = await createApp(t.ctx).request('/api/prs/42/review/body', { headers: HEADERS })
  const { body, unreviewed } = (await res.json()) as { body: string; unreviewed: unknown[] }
  expect(body).toContain('Reviewed 1 of 1 layer')
  expect(unreviewed).toEqual([])
})

it('keeps the marks when the canvas is generated again from a blank page, under other layer names', async () => {
  const first = await reviewed(APP_TEST)
  push(TOUCHED_NEW)
  await canvasArrives(first)
  expect((await open()).cards).toEqual([APP_TEST])
  await canvasArrives(undefined, { renamed: SPLIT['run-path'], other: SPLIT.other })
  expect((await open()).cards).toEqual(['renamed src/app.test.ts'])
})

it('never shows a chunk as reviewed that a later canvas moved into a marked layer', async () => {
  const first = await reviewed('run-path')
  push(TOUCHED_NEW)
  await canvasArrives(first, WHOLE_APP)
  expect((await open()).cards).toEqual([NEW_NAME, APP_TEST])
})

it("never shows it on the same commit's canvas generated again either (#241)", async () => {
  await reviewed('run-path')
  expect((await open()).cards).toEqual(['run-path', APP, NEW_NAME, APP_TEST])
  await canvasArrives(undefined, WHOLE_APP)
  expect((await open()).cards).toEqual([NEW_NAME, APP_TEST])
  // Generated once more as it was first, the cards show only what was read.
  await canvasArrives()
  expect((await open()).cards).toEqual(['run-path', APP, NEW_NAME, APP_TEST])
})

it('keeps the mark off a file that joins the layer under a path with the same key', async () => {
  const added = (file: string) =>
    [
      `diff --git a/${file} b/${file}`,
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      `+++ b/${file}`,
      '@@ -0,0 +1 @@',
      '+export const twin = 1',
      '',
    ].join('\n')
  const [dash, underscore] = ['src/a-b.ts', 'src/a_b.ts'] as const
  push(added(dash))
  const alone = { twins: { [dash]: [1] } }
  await canvasArrives(undefined, alone)
  await open()
  await mark('twins', alone)
  push(added(dash) + added(underscore))
  await canvasArrives(undefined, { twins: { [dash]: [1], [underscore]: [1] } })
  expect((await open()).cards).toEqual([`twins ${dash}`])
})
