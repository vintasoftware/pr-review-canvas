// @vitest-environment happy-dom
// @ts-check
// The page's calls to the artifact when they fail: a store that is slow or lost, a comment thread
// that is gone, and a viewer claude.ai says nothing about.
import { connect } from './live.js'

/** A store whose listeners and writes the test holds. */
function runtime() {
  /** @type {Record<string, { next: (snap: any) => void, error: (e: any) => void }>} */
  const listeners = {}
  const set = vi.fn(async (/** @type {string} */ _path, /** @type {any} */ _data) => undefined)
  /** The messages, as the store has them. @type {Map<string, Record<string, unknown>>} */
  const messages = new Map()
  const change = vi.fn(async (/** @type {string} */ id, /** @type {any} */ data) => {
    if (!messages.has(id)) throw { code: 'invalid_argument' }
    messages.set(id, { ...messages.get(id), ...data })
  })
  const message = (/** @type {string} */ id) => ({
    update: (/** @type {any} */ data) => change(id, data),
    get: vi.fn(async () => ({ exists: messages.has(id), ...snap(messages.get(id)) })),
    delete: async () => void messages.delete(id),
  })
  const doc = (/** @type {string} */ path) => ({
    set: (/** @type {any} */ data) => set(path, data),
    onSnapshot: (/** @type {any} */ next, /** @type {any} */ error) =>
      void (listeners[path] = { next, error }),
  })
  const db = {
    doc,
    collection: (/** @type {string} */ path) => ({
      ...doc(path),
      doc: (/** @type {string | undefined} */ id) => (id === undefined ? doc(`${path}/new`) : message(id)),
    }),
  }
  const user = { id: async () => 'u_me', isOwner: async () => false, profiles: vi.fn(async () => ({})) }
  const comments = {
    canSendToClaude: vi.fn(async () => 'available'),
    anchorFor: vi.fn(async () => 'anchor'),
    sendToClaude: vi.fn(async (/** @type {any} */ target) => ({ threadId: target.threadId ?? 'fresh' })),
  }
  /** @type {Record<string, unknown>} */
  const spaces = { db, user, comments }
  vi.stubGlobal('claude', { use: async (/** @type {string} */ name) => spaces[name] ?? null })
  return { listeners, set, comments, spaces, messages, change }
}
const hears = () => ({
  state: vi.fn(),
  messages: vi.fn(),
  watch: vi.fn(),
  signOffs: vi.fn(),
  tourDoc: vi.fn(),
  trouble: vi.fn(),
})
/** @param {object | undefined} data @param {object} [metadata] */
const snap = (data, metadata) => ({
  data: () => data,
  metadata: { fromCache: false, hasPendingWrites: false, ...metadata },
})
const STATE = 'data/users/u_me/state'
const near = document.createElement('p')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('connect', () => {
  it('answers null where the page has no runtime, no database, or no one signed in', async () => {
    expect(await connect(hears())).toBeNull()
    const { spaces } = runtime()
    spaces['user'] = { id: async () => null }
    expect(await connect(hears())).toBeNull()
    spaces['user'] = null
    expect(await connect(hears())).toBeNull()
    vi.stubGlobal('claude', { use: () => Promise.reject(new Error('gone')) })
    expect(await connect(hears())).toBeNull()
  })

  it('waits for the store itself, not a copy kept from an earlier visit', async () => {
    const { listeners } = runtime()
    const heard = hears()
    await connect(heard)
    listeners[STATE]?.next(snap({ notes: {} }, { fromCache: true }))
    listeners[STATE]?.next(snap({ notes: {} }, { hasPendingWrites: true }))
    expect(heard.state).not.toHaveBeenCalled()
    listeners[STATE]?.next(snap(undefined))
    expect(heard.state).toHaveBeenCalledWith(undefined)
    listeners['data/users/u_me/watch']?.next(snap(undefined))
    expect(heard.watch).toHaveBeenCalledWith(null)
    listeners['live/tour']?.next(snap(undefined))
    expect(heard.tourDoc).toHaveBeenCalledWith({})
  })

  it('says when the answers are slow to come, and when a listener is lost', async () => {
    vi.useFakeTimers()
    const { listeners } = runtime()
    const heard = hears()
    await connect(heard)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(heard.trouble).toHaveBeenLastCalledWith('slow')
    listeners[STATE]?.next(snap({}))
    expect(heard.trouble).toHaveBeenLastCalledWith(null)
    listeners[STATE]?.error({ code: 'revoked' })
    expect(heard.trouble).toHaveBeenLastCalledWith('lost')
  })
})

describe('saving', () => {
  it('writes one state at a time, the latest, and says what a refusal means', async () => {
    vi.useFakeTimers()
    const { set, listeners } = runtime()
    const heard = hears()
    const live = await connect(heard)
    /** @type {Array<() => void>} */
    const done = []
    set.mockImplementation(() => new Promise(resolve => done.push(() => resolve(undefined))))
    const state = (/** @type {string} */ note) => ({
      picks: {},
      quiz: {},
      notes: { a: { asked: 'A', text: note } },
      seen: {},
      heard: [],
    })
    live?.save(state('1'))
    live?.save(state('2'))
    expect(live?.dirty).toBe(true)
    await vi.advanceTimersByTimeAsync(400)
    expect(set.mock.calls).toEqual([[STATE, state('2')]])
    live?.save(state('3'))
    live?.save(state('4'))
    await vi.advanceTimersByTimeAsync(400)
    expect(set).toHaveBeenCalledTimes(1)
    done[0]?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(set.mock.calls.at(-1)).toEqual([STATE, state('4')])
    done[1]?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(live?.dirty).toBe(false)
    set.mockRejectedValueOnce({ code: 'quota_exceeded' })
    live?.save(state('5'))
    await vi.advanceTimersByTimeAsync(400)
    expect(heard.trouble).toHaveBeenLastCalledWith('unsaved')
    set.mockRejectedValueOnce({ code: 'invalid_argument' })
    live?.save(state('6'))
    await vi.advanceTimersByTimeAsync(400)
    expect(heard.trouble).toHaveBeenLastCalledWith('readonly')
    // It stays the reader's: the store's older copy must wait, and does not say that all is well.
    expect(live?.dirty).toBe(true)
    listeners[STATE]?.next(snap({ notes: {} }))
    expect(heard.trouble).toHaveBeenLastCalledWith('readonly')
  })

  it('sends it again by itself when the store was only out of reach', async () => {
    vi.useFakeTimers()
    const { set } = runtime()
    const live = await connect(hears())
    const state = { picks: {}, quiz: {}, notes: {}, seen: {}, heard: [] }
    set.mockRejectedValueOnce({ code: 'unavailable' })
    live?.save(state)
    await vi.advanceTimersByTimeAsync(400)
    expect(live?.dirty).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(set.mock.calls).toEqual([
      [STATE, state],
      [STATE, state],
    ])
    expect(live?.dirty).toBe(false)
  })
})

describe('ring', () => {
  it('uses the thread it has, and starts another when that one is gone or full', async () => {
    const { comments } = runtime()
    const live = await connect(hears())
    expect(await live?.ring('look', near, 'old')).toBe('old')
    expect(comments.anchorFor).not.toHaveBeenCalled()
    comments.sendToClaude.mockRejectedValueOnce({ code: 'not_found' })
    expect(await live?.ring('look', near, 'old')).toBe('fresh')
    comments.sendToClaude.mockRejectedValueOnce({ code: 'reply_limit' })
    expect(await live?.ring('look', near, 'old')).toBe('fresh')
  })

  it('leaves the message to wait when no comment can be sent', async () => {
    const { comments, spaces } = runtime()
    const live = await connect(hears())
    comments.sendToClaude.mockRejectedValueOnce({ code: 'consent_required' })
    expect(await live?.ring('look', near, 'old')).toBeNull()
    comments.canSendToClaude.mockResolvedValueOnce('no_session')
    expect(await live?.ring('look', near, undefined)).toBeNull()
    spaces['comments'] = null
    expect(await (await connect(hears()))?.ring('look', near, undefined)).toBeNull()
  })
})

describe('taking a message back', () => {
  it('removes one that waits, so the session can no longer take it', async () => {
    const { messages } = runtime()
    messages.set('m', { status: 'waiting', text: 'Why?' })
    const live = await connect(hears())
    expect(await live?.takeBack('m')).toBe(true)
    expect(messages.has('m')).toBe(false)
  })

  it('leaves the session one it took first, though the page still showed it as waiting', async () => {
    const { messages, change } = runtime()
    messages.set('m', { status: 'waiting', text: 'Why?' })
    const live = await connect(hears())
    // The session's mark lands just before the page's.
    change.mockImplementationOnce(async (id, data) => {
      messages.set(id, { ...messages.get(id), status: 'reading', ...data })
    })
    expect(await live?.takeBack('m')).toBe(false)
    expect(messages.get('m')).toEqual({ status: 'reading', text: 'Why?', withdrawn: false })
  })

  it('says no to one that is gone already', async () => {
    runtime()
    const live = await connect(hears())
    await expect(live?.takeBack('m')).rejects.toMatchObject({ code: 'invalid_argument' })
  })
})
