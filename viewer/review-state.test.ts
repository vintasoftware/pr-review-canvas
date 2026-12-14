import { emptyState } from '../src/contract/state.js'
import { browserState, hashedReviewedId, sha256 } from './review-state.js'

/** A Storage over a map, whose writes can be made to fail as a full or blocked storage's do. */
function fakeStorage(opts: { failWrites?: boolean } = {}) {
  const items = new Map<string, string>()
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (opts.failWrites === true) throw new Error('QuotaExceededError')
      items.set(key, value)
    },
  } as unknown as Storage
  return { storage, items }
}

const draft = {
  id: 'p1',
  path: 'src/app.ts',
  line: 2,
  side: 'new' as const,
  body: 'Why b?',
  headSha: 'a'.repeat(40),
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
}
const state = {
  ...emptyState('2026-11-24T00:00:00.000Z'),
  reviewed: { 'layer:run-path': true as const, 'layer:run-path/file:src_app_ts': true as const },
  dismissed: { 'fp-1': { at: '2026-11-24T00:00:00.000Z' } },
  pending: [draft],
}
const KEY = 'github/acme/widgets/42@reviewer'
const OLD = 'c'.repeat(40)
const NEXT = 'd'.repeat(40)
const BASE = 'b'.repeat(40)
const canvas = {
  pr: { headSha: OLD, mergeBaseSha: BASE },
  layers: [{ key: 'run-path', files: [{ path: 'src/app.ts' }] }],
}

it('keeps the marks for a later visit and no comment text at all', async () => {
  const local = fakeStorage()
  await browserState(local.storage).write(KEY, state)
  // The drafts are GitHub's pending review: the browser keeps none of their text.
  expect(JSON.stringify([...local.items])).not.toContain('Why b?')
  const reader = browserState(local.storage)
  await reader.learn(canvas)
  expect(await reader.read(KEY)).toEqual({ ...state, pending: [] })
})

it('keeps which point each draft came from, by opaque ids only', async () => {
  const local = fakeStorage()
  await browserState(local.storage).setLinks(KEY, { PRRC_1: 'fp-1' })
  expect(await browserState(local.storage).links(KEY)).toEqual({ PRRC_1: 'fp-1' })
  expect(await browserState(local.storage).links('other')).toEqual({})
  expect(JSON.stringify([...local.items])).not.toContain('acme')
  const refusing = browserState(fakeStorage({ failWrites: true }).storage)
  await refusing.setLinks(KEY, { PRRC_1: 'fp-1' })
  expect(await refusing.links(KEY)).toEqual({ PRRC_1: 'fp-1' })
})

it('names no repository, pull request, reader, layer, or file in localStorage', async () => {
  const local = fakeStorage()
  await browserState(local.storage).write(KEY, state)
  const written = JSON.stringify([...local.items])
  for (const name of ['acme', 'widgets', '/42', 'reviewer', 'run-path', 'src_app_ts', 'src/app.ts']) {
    expect(written).not.toContain(name)
  }
  // Commit SHAs, fingerprints, and comment ids are opaque already, and stay as they are.
  expect(written).toContain('fp-1')
})

it('reads a mark on a canvas it has not learned as its hash, and keeps it so', async () => {
  const local = fakeStorage()
  const kept = browserState(local.storage)
  await kept.write(KEY, state)
  const hashed = await hashedReviewedId('layer:run-path')
  expect(hashed).toMatch(/^layer:[0-9a-f]{64}$/)
  expect(await hashedReviewedId(hashed)).toBe(hashed)
  const read = await kept.read(KEY)
  expect(Object.keys(read!.reviewed)).toContain(hashed)
  await kept.write(KEY, read!)
  await kept.learn(canvas)
  expect((await kept.read(KEY))!.reviewed).toEqual(state.reviewed)
})

it('reads back only a state that matches the schema', async () => {
  const local = fakeStorage()
  const kept = browserState(local.storage)
  local.items.set(`pr-review-viewer:state:${await sha256('broken')}`, '{"reviewed": 3}')
  expect(await kept.read('broken')).toBeNull()
  expect(await kept.read('absent')).toBeNull()
})

it('keeps the state in memory for this page when the browser refuses to store it', async () => {
  const refusing = browserState(fakeStorage({ failWrites: true }).storage)
  await refusing.write('k', state)
  expect(await refusing.read('k')).toEqual({ ...state, pending: [] })
  const none = browserState(null)
  await none.write('k', state)
  expect(await none.read('k')).toEqual({ ...state, pending: [] })
})

it('keeps the canvas the marks were made on, and the line of canvases, hashed', async () => {
  const local = fakeStorage()
  const first = browserState(local.storage)
  const marked = { ...canvas, layers: [...canvas.layers, { key: 'gone', files: [{ path: 'src/gone.ts' }] }] }
  await first.learn(marked)
  await first.write(KEY, { ...state, reviewedCanvasSha: OLD, reviewedMergeBaseSha: BASE })

  // A later visit, on a canvas generated from that one.
  const later = browserState(local.storage)
  await later.learn({ ...canvas, pr: { headSha: NEXT, mergeBaseSha: BASE }, basisCanvasSha: OLD })
  const carry = later.carry(KEY)
  expect(await carry.basisOf(NEXT)).toBe(OLD)
  expect(await carry.basisOf(OLD)).toBeUndefined()
  // Names this canvas no longer has read back as their hashes.
  expect(await carry.markedCanvas(OLD)).toEqual({
    artifact: {
      layers: [
        { key: 'run-path', files: [{ path: 'src/app.ts' }] },
        { key: await sha256('gone'), files: [{ path: await sha256('src/gone.ts') }] },
      ],
    },
    manifest: { headSha: OLD, mergeBaseSha: BASE },
  })
  expect(await carry.markedCanvas(NEXT)).toBeNull()
  // A later write that leaves the marks where they were keeps that canvas with them.
  await later.write(KEY, { ...state, reviewedCanvasSha: OLD, reviewedMergeBaseSha: BASE, dismissed: {} })
  expect(await browserState(local.storage).carry(KEY).markedCanvas(OLD)).not.toBeNull()

  const written = JSON.stringify([...local.items])
  for (const name of ['acme', 'widgets', 'reviewer', 'run-path', 'gone', 'src/app.ts', 'src/gone.ts']) {
    expect(written).not.toContain(name)
  }
})
