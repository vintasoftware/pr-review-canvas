import { emptyState } from '../src/contract/state.js'
import { browserState } from './review-state.js'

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
  reviewed: { 'layer:a': true as const },
  pending: [draft],
}
const KEY = 'github/acme/widgets/42'

it('keeps the marks for a later visit and the written comments for this tab only', async () => {
  const local = fakeStorage()
  const session = fakeStorage()
  await browserState(local.storage, session.storage).write(KEY, state)
  // What outlives the tab holds no comment text.
  expect(local.items.get(`pr-review-viewer:state:${KEY}`)).not.toContain('Why b?')
  expect(await browserState(local.storage, session.storage).read(KEY)).toEqual(state)
  // Another tab, or this one opened again: the marks, and no drafts.
  expect(await browserState(local.storage, fakeStorage().storage).read(KEY)).toEqual({
    ...state,
    pending: [],
  })
})

it('reads back only a state that matches the schema', async () => {
  const local = fakeStorage()
  const kept = browserState(local.storage, fakeStorage().storage)
  local.items.set('pr-review-viewer:state:broken', '{"reviewed": 3}')
  expect(await kept.read('broken')).toBeNull()
  expect(await kept.read('absent')).toBeNull()
})

it('keeps the state in memory for this page when the browser refuses to store it', async () => {
  const refusing = browserState(fakeStorage({ failWrites: true }).storage, fakeStorage().storage)
  await refusing.write('k', state)
  expect(await refusing.read('k')).toEqual(state)
  const none = browserState(null, null)
  await none.write('k', state)
  expect(await none.read('k')).toEqual(state)
})
