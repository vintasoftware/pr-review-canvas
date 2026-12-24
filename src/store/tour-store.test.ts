// @vitest-environment node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { makeTempDir } from '../testing/fakes.js'
import { HEAD_SHA } from '../testing/synthetic.js'
import { syntheticTour } from '../testing/synthetic-tour.js'
import { createTourStore, tourPageKey } from './tour-store.js'

const OTHER_SHA = 'c'.repeat(40)
const NEXT_SHA = 'f'.repeat(40)
const local = (over = {}) => syntheticTour({ pr: { ...syntheticTour().pr, number: null }, ...over })

let dir: string
beforeEach(async () => {
  dir = await makeTempDir()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('createTourStore', () => {
  it('writes tour.json under tours/<sha>, indexes it, and reads it back', async () => {
    const store = createTourStore(dir, null)
    const tour = syntheticTour()
    expect(await store.exists(HEAD_SHA)).toBe(false)
    await store.write(HEAD_SHA, tour)
    expect(await store.exists(HEAD_SHA)).toBe(true)
    expect(store.scenesDir(HEAD_SHA)).toBe(path.join(dir, 'tours', HEAD_SHA, 'scenes'))
    expect(await store.read(HEAD_SHA)).toEqual(tour)
    expect(JSON.parse(await readFile(path.join(dir, 'tours', 'index.json'), 'utf8'))).toEqual({
      tours: { [HEAD_SHA]: { prNumber: 42, generatedAt: tour.generatedAt, source: 'local' } },
      pages: {},
      plans: {},
    })
    expect(() => store.tourDir('nope')).toThrow('not a commit sha')
  })

  it('takes a tour of another shape as none', async () => {
    await mkdir(path.join(dir, 'tours', HEAD_SHA), { recursive: true })
    await writeFile(path.join(dir, 'tours', HEAD_SHA, 'tour.json'), '{"landmarks": []}')
    expect(await createTourStore(dir, null).read(HEAD_SHA)).toBeNull()
  })

  it('takes an index of another shape as empty, so a new tour can be written over it', async () => {
    await mkdir(path.join(dir, 'tours'))
    await writeFile(path.join(dir, 'tours', 'index.json'), JSON.stringify({ tours: {} }))
    const store = createTourStore(dir, null)
    expect(await store.findFor(42, HEAD_SHA)).toBeNull()
    await store.write(HEAD_SHA, syntheticTour())
    expect(await store.findFor(42, HEAD_SHA)).toBe(HEAD_SHA)
  })

  it("finds the head's tour, else the newest one of the same review", async () => {
    const store = createTourStore(dir, null)
    expect(await store.findFor(42, HEAD_SHA)).toBeNull()
    await store.write(HEAD_SHA, syntheticTour())
    await store.write(
      OTHER_SHA,
      syntheticTour({ headSha: OTHER_SHA, generatedAt: '2026-09-11T12:00:00.000Z' })
    )
    expect(await store.findFor(42, HEAD_SHA)).toBe(HEAD_SHA)
    expect(await store.findFor(42, 'd'.repeat(40))).toBe(OTHER_SHA)
    expect(await store.findFor(7, 'd'.repeat(40))).toBeNull()
  })

  it('keeps local tours to the checkout that made them, and uncommitted work off the branch', async () => {
    const main = createTourStore(dir, null)
    const linked = createTourStore(dir, 'feat')
    await linked.write(HEAD_SHA, local())
    expect(await linked.findFor('branch', OTHER_SHA)).toBe(HEAD_SHA)
    expect(await main.findFor('branch', OTHER_SHA)).toBeNull()
    await main.write(OTHER_SHA, local({ headSha: OTHER_SHA }), { worktree: true })
    expect(await main.findFor('uncommitted', HEAD_SHA.replace('a', 'd'))).toBe(OTHER_SHA)
    expect(await main.findFor('branch', 'd'.repeat(40))).toBeNull()
  })

  it('finds the plan filed for a review, with or without its tour, and after the change moved on', async () => {
    const store = createTourStore(dir, null)
    expect(await store.findPlan(42, HEAD_SHA)).toBeNull()
    await store.recordPlan(HEAD_SHA, 42, '2026-09-10T12:00:00.000Z')
    expect(await store.findPlan(42, HEAD_SHA)).toBe(HEAD_SHA)
    expect(await store.findPlan(42, OTHER_SHA)).toBe(HEAD_SHA)
    expect(await store.findPlan(7, OTHER_SHA)).toBeNull()
    // The next commit's tour opens the decisions again, so the plan before it is over.
    await store.write(NEXT_SHA, syntheticTour({ headSha: NEXT_SHA }))
    expect(await store.findPlan(42, NEXT_SHA)).toBeNull()
    await store.recordPlan(NEXT_SHA, 42, '2026-09-11T12:00:00.000Z')
    expect(await store.findPlan(42, NEXT_SHA)).toBe(NEXT_SHA)
    // The plan of uncommitted work is not the branch's.
    await store.write(OTHER_SHA, local({ headSha: OTHER_SHA }), { worktree: true })
    await store.recordPlan(OTHER_SHA, null, '2026-09-10T12:00:00.000Z')
    expect(await store.findPlan('uncommitted', 'd'.repeat(40))).toBe(OTHER_SHA)
    expect(await store.findPlan('branch', 'd'.repeat(40))).toBeNull()
  })

  it("remembers a review's artifact, and finds a branch's by its commit once a pull request opens", async () => {
    const store = createTourStore(dir, null)
    const page = { url: 'https://claude.ai/artifact/abc', headSha: HEAD_SHA, files: { 'tour.json': 'x' } }
    expect(await store.page('branch:feat/b', HEAD_SHA)).toBeNull()
    await store.setPage('branch:feat/b', page)
    expect(await store.page('branch:feat/b', OTHER_SHA)).toEqual(page)
    expect(await store.page('42', HEAD_SHA)).toEqual(page)
    expect(await store.page('42', OTHER_SHA)).toBeNull()
  })
})

describe('naming an artifact', () => {
  it('gives a pull request one for its life, and local work one per branch', () => {
    const pr = { headRef: 'feat/b', headSha: HEAD_SHA }
    expect(tourPageKey({ kind: 'pr', number: 42 }, pr)).toBe('42')
    expect(tourPageKey({ kind: 'local', source: 'branch', base: 'origin/main' }, pr)).toBe('branch:feat/b')
    expect(tourPageKey({ kind: 'refs', base: 'a', head: 'b' }, pr)).toBe(`refs:${HEAD_SHA}`)
  })
})
