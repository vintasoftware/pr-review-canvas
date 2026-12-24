// @vitest-environment node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { makeTempDir } from '../testing/fakes.js'
import { BASE_SHA, HEAD_SHA } from '../testing/synthetic.js'
import { syntheticTour } from '../testing/synthetic-tour.js'
import { createTourStore, tourReviewOf } from './tour-store.js'

const OTHER_SHA = 'c'.repeat(40)
const NEXT_SHA = 'f'.repeat(40)
const at = (headSha: string, mergeBaseSha = BASE_SHA) => ({ headSha, mergeBaseSha })
const BRANCH = 'branch:feat/b'

let dir: string
beforeEach(async () => {
  dir = await makeTempDir()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('createTourStore', () => {
  it('writes tour.json under tours/<sha>, indexes it, and reads it back', async () => {
    const store = createTourStore(dir)
    const tour = syntheticTour()
    expect(await store.read(HEAD_SHA)).toBeNull()
    await store.write(tour, '42')
    expect(store.scenesDir(HEAD_SHA)).toBe(path.join(dir, 'tours', HEAD_SHA, 'scenes'))
    expect(await store.read(HEAD_SHA)).toEqual(tour)
    expect(JSON.parse(await readFile(path.join(dir, 'tours', 'index.json'), 'utf8'))).toEqual({
      tours: { [HEAD_SHA]: { review: '42', mergeBaseSha: BASE_SHA, at: tour.generatedAt } },
      pages: {},
      plans: {},
    })
    expect(() => store.tourDir('nope')).toThrow('not a commit sha')
  })

  it('takes a tour of another shape as none', async () => {
    await mkdir(path.join(dir, 'tours', HEAD_SHA), { recursive: true })
    await writeFile(path.join(dir, 'tours', HEAD_SHA, 'tour.json'), '{"landmarks": []}')
    expect(await createTourStore(dir).read(HEAD_SHA)).toBeNull()
  })

  it('takes tours indexed in another shape as none, and keeps the artifacts it knows', async () => {
    const page = { url: 'https://claude.ai/artifact/abc', headSha: HEAD_SHA, files: {} }
    const old = { [HEAD_SHA]: { prNumber: 42, generatedAt: '2026-09-10T12:00:00.000Z', source: 'local' } }
    await mkdir(path.join(dir, 'tours'))
    await writeFile(
      path.join(dir, 'tours', 'index.json'),
      JSON.stringify({ tours: old, plans: old, pages: { 42: page } })
    )
    const store = createTourStore(dir)
    expect(await store.find('42', at(HEAD_SHA))).toBeNull()
    expect(await store.findPlan('42', at(HEAD_SHA))).toBeNull()
    expect(await store.page('42')).toEqual(page)
    await store.write(syntheticTour(), '42')
    expect(await store.find('42', at(HEAD_SHA))).toMatchObject({ headSha: HEAD_SHA })
  })

  it("finds the tour of this very diff, else the review's newest one", async () => {
    const store = createTourStore(dir)
    await store.write(syntheticTour(), '42')
    await store.write(syntheticTour({ headSha: OTHER_SHA, generatedAt: '2026-09-11T12:00:00.000Z' }), '42')
    expect(await store.find('42', at(HEAD_SHA))).toEqual({ headSha: HEAD_SHA, review: '42', current: true })
    expect(await store.find('42', at(NEXT_SHA))).toEqual({ headSha: OTHER_SHA, review: '42', current: false })
    // The same commit against another base is another diff.
    expect(await store.find('42', at(HEAD_SHA, NEXT_SHA))).toMatchObject({ current: false })
    expect(await store.find('7', at(NEXT_SHA))).toBeNull()
  })

  it('keeps each branch to its own tour and plan, and a pull request to its own', async () => {
    const store = createTourStore(dir)
    await store.write(syntheticTour(), BRANCH)
    await store.recordPlan({ ...at(HEAD_SHA), number: null, at: '2026-09-10T12:00:00.000Z' })
    expect(await store.find(BRANCH, at(NEXT_SHA))).toMatchObject({ headSha: HEAD_SHA, current: false })
    expect(await store.findPlan(BRANCH, at(NEXT_SHA))).toMatchObject({ headSha: HEAD_SHA, current: false })
    expect(await store.find('branch:other', at(NEXT_SHA))).toBeNull()
    expect(await store.findPlan('branch:other', at(NEXT_SHA))).toBeNull()
    expect(await store.find('42', at(HEAD_SHA))).toBeNull()
    // Once the pull request has the tour of this diff, it is the branch's too.
    await store.write(syntheticTour(), '42')
    expect(await store.find(BRANCH, at(HEAD_SHA))).toEqual({ headSha: HEAD_SHA, review: '42', current: true })
  })

  it('finds the plan filed for a review, with or without its tour, and after the change moved on', async () => {
    const store = createTourStore(dir)
    const plan = { number: 42, at: '2026-09-10T12:00:00.000Z' }
    expect(await store.findPlan('42', at(HEAD_SHA))).toBeNull()
    await store.recordPlan({ ...at(HEAD_SHA), ...plan })
    expect(await store.findPlan('42', at(HEAD_SHA))).toMatchObject({ headSha: HEAD_SHA, current: true })
    expect(await store.findPlan('42', at(OTHER_SHA))).toMatchObject({ headSha: HEAD_SHA, current: false })
    expect(await store.findPlan('7', at(OTHER_SHA))).toBeNull()
    // The next commit's tour opens the decisions again, so the plan before it is over.
    await store.write(syntheticTour({ headSha: NEXT_SHA }), '42')
    expect(await store.findPlan('42', at(NEXT_SHA))).toBeNull()
    await store.recordPlan({ ...at(NEXT_SHA), ...plan })
    expect(await store.findPlan('42', at(NEXT_SHA))).toMatchObject({ headSha: NEXT_SHA, current: true })
    // Local work whose tour another clone made is found by its diff.
    await store.recordPlan({ ...at(OTHER_SHA), ...plan, number: null })
    expect(await store.findPlan(BRANCH, at(OTHER_SHA))).toMatchObject({ headSha: OTHER_SHA, current: true })
  })

  it('gives an artifact to one review, which can hand it to another', async () => {
    const store = createTourStore(dir)
    const page = { url: 'https://claude.ai/artifact/abc', headSha: HEAD_SHA, files: { 'tour.json': 'x' } }
    expect(await store.page(BRANCH)).toBeNull()
    await store.setPage(BRANCH, page)
    expect(await store.page(BRANCH)).toEqual(page)
    expect(await store.page('42')).toBeNull()
    await store.setPage('42', page)
    expect(await store.page('42')).toEqual(page)
    expect(await store.page(BRANCH)).toBeNull()
  })
})

describe('the review a tour belongs to', () => {
  it('is a pull request, a branch committed or not, or two commits', () => {
    const pr = { headRef: 'feat/b', headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }
    const local = (source: 'branch' | 'uncommitted') => ({
      kind: 'local' as const,
      source,
      base: 'origin/main',
    })
    expect(tourReviewOf({ kind: 'pr', number: 42 }, pr)).toBe('42')
    expect(tourReviewOf(local('branch'), pr)).toBe(BRANCH)
    expect(tourReviewOf(local('uncommitted'), pr)).toBe(BRANCH)
    const refs = `${BASE_SHA}..${HEAD_SHA}`
    expect(tourReviewOf({ kind: 'refs', base: 'a', head: 'b' }, pr)).toBe(refs)
    // Every commit checked out by itself has the same name, so the name says nothing.
    expect(tourReviewOf(local('branch'), { ...pr, headRef: 'HEAD' })).toBe(refs)
  })
})
