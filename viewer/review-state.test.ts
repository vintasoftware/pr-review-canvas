import { emptyState } from '../src/contract/state.js'
import { RUN_PATH_MARKS, syntheticArtifact } from '../src/testing/synthetic.js'
import { withMarks } from '../static/js/progress.js'
import { browserState, sha256 } from './review-state.js'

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
  reviewed: withMarks({}, RUN_PATH_MARKS, true),
  dismissed: { 'fp-1': { at: '2026-11-24T00:00:00.000Z' } },
  pending: [draft],
}
const KEY = 'github/acme/widgets/42@reviewer'

it('keeps the marks for a later visit and no comment text at all', async () => {
  const local = fakeStorage()
  await browserState(local.storage).write(KEY, state)
  // The drafts are GitHub's pending review: the browser keeps none of their text.
  expect(JSON.stringify([...local.items])).not.toContain('Why b?')
  const reader = browserState(local.storage)
  await reader.learn(syntheticArtifact())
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
  const read = await kept.read(KEY)
  expect(Object.keys(read!.reviewed)).toEqual(await Promise.all(RUN_PATH_MARKS.map(sha256)))
  await kept.write(KEY, read!)
  await kept.learn(syntheticArtifact())
  expect((await kept.read(KEY))!.reviewed).toEqual(state.reviewed)
})

it('opens what an older viewer kept, without its marks', async () => {
  const local = fakeStorage()
  const older = {
    ...state,
    // Each name of a layer and a file as its hash, and the canvas they were on.
    reviewed: { [`layer:${await sha256('run-path')}/file:${await sha256('src_app_ts')}`]: true },
    marked: { sha: 'c'.repeat(40), mergeBaseSha: 'b'.repeat(40), layers: {} },
  }
  local.items.set(`pr-review-viewer:state:${await sha256(KEY)}`, JSON.stringify(older))
  const kept = browserState(local.storage)
  await kept.learn(syntheticArtifact())
  const read = await kept.read(KEY)
  expect(read!.dismissed).toEqual(state.dismissed)
  expect(RUN_PATH_MARKS.filter(mark => read!.reviewed[mark] === true)).toEqual([])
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
