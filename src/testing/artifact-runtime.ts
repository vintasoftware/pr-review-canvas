// A stand-in for the runtime claude.ai gives an artifact's page (`window.claude`), which does what the
// capabilities' type definitions say of the calls the tour's page makes. The browser specs pass
// `installRuntime` into the page, so it stands alone: it uses nothing from around it.
export const READER = 'u_reader'

/** A rule of the artifact's database, as `tourCapabilities` declares them. */
export interface AccessRule {
  path: string
  read?: string
  write?: string
}

export interface RuntimeOptions {
  /** The rules the page's artifact declares; the stand-in answers by them, as claude.ai does. */
  rules: readonly AccessRule[]
  /** False opens the page as a file does: no runtime at all. */
  runtime?: boolean
  isOwner?: boolean
  /** What `canSendToClaude` answers. */
  canSend?: string
  /** Documents the database already holds, by path. */
  docs?: Record<string, object>
  /** A reader whose access only reads: every write is refused. */
  readOnly?: boolean
  /** How long the store takes to answer its first read. */
  slowMs?: number
  /** How long `claude.use` takes to answer. */
  slowUse?: number
  /** Whether this browser takes dictation, which most do not. A test speaks with `artifactStore.say`. */
  dictation?: boolean
}

/** Puts the runtime on the page's window, and its store beside it for the test to reach. */
export function installRuntime(
  opts: Required<Omit<RuntimeOptions, 'dictation' | 'slowUse'>> &
    Pick<RuntimeOptions, 'dictation' | 'slowUse'> & { uid: string }
): void {
  type Listener = { path: string; collection: boolean; next: (snap: unknown) => void }
  /** A document as claude.ai's database gives it back: its keys in alphabetical order, at every depth. */
  const stored = (data: unknown): unknown =>
    Array.isArray(data)
      ? data.map(stored)
      : data !== null && typeof data === 'object'
        ? Object.fromEntries(
            Object.entries(data)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, v]) => [k, stored(v)])
          )
        : data
  const docs = new Map<string, unknown>(Object.entries(opts.docs).map(([p, d]) => [p, stored(d)]))
  const listeners = new Set<Listener>()
  const comments: Array<{ text: string; threadId: string }> = []
  const parent = (p: string) => p.slice(0, p.lastIndexOf('/'))
  const meta = { fromCache: false, hasPendingWrites: false }
  const docSnap = (p: string) => ({
    id: p.split('/').at(-1),
    exists: docs.has(p) && may('read', p),
    data: () => (may('read', p) ? docs.get(p) : undefined),
    metadata: meta,
  })
  const tell = (l: Listener) => {
    if (!l.collection) return l.next(docSnap(l.path))
    const rows = [...docs.keys()].filter(p => parent(p) === l.path && may('read', p)).sort()
    return l.next({ docs: rows.map(docSnap), metadata: meta })
  }
  const write = (p: string, data: unknown) => {
    docs.set(p, stored(structuredClone(data)))
    for (const l of listeners) if (l.collection ? parent(p) === l.path : p === l.path) setTimeout(tell, 0, l)
  }
  const store: { hold?: Promise<unknown>; [part: string]: unknown } = { docs, write, comments }
  const listen = (l: Listener) => {
    listeners.add(l)
    setTimeout(tell, opts.slowMs, l)
    return () => listeners.delete(l)
  }
  /** Whether this reader has the level the nearest rule asks for. A part of `data/users` is its own reader's alone. */
  const may = (op: 'read' | 'write', p: string) => {
    const under = (at: string) => at === '' || p === at || p.startsWith(`${at}/`)
    if (under('data/users') && !under(`data/users/${opts.uid}`)) return false
    const [nearest] = opts.rules
      .map(rule => ({ at: rule.path.replace('{self}', opts.uid), level: rule[op] }))
      .filter(rule => rule.level !== undefined && under(rule.at))
      .sort((a, b) => b.at.length - a.at.length)
    const held = opts.isOwner
      ? ['view', 'interact', 'admin', 'owner']
      : opts.readOnly
        ? ['view']
        : ['view', 'interact']
    // With no rule, whoever can open the artifact reads, and a Contributor writes.
    return held.includes(nearest?.level ?? (op === 'read' ? 'view' : 'interact'))
  }
  // Ids stay apart from those a page opened before this one gave.
  let seq = docs.size
  const doc = (p: string) => {
    if (p.split('/').length % 2 !== 0) throw new TypeError(`${p} has an odd number of segments`)
    return {
      id: p.split('/').at(-1),
      path: p,
      set: async (data: unknown) => {
        if (store.hold !== undefined) await store.hold
        if (!may('write', p)) {
          // A page sees its own write at once, and the stored document again when it is refused.
          for (const l of listeners) if (!l.collection && p === l.path) setTimeout(tell, 0, l)
          throw { code: 'invalid_argument', message: 'refused' }
        }
        write(p, data)
      },
      update: async (data: object) => {
        if (store.hold !== undefined) await store.hold
        if (!docs.has(p) || !may('write', p)) throw { code: 'invalid_argument', message: 'refused' }
        write(p, { ...(docs.get(p) as object), ...data })
      },
      get: async () => docSnap(p),
      delete: async () => {
        if (store.hold !== undefined) await store.hold
        if (!may('write', p)) throw { code: 'invalid_argument', message: 'refused' }
        docs.delete(p)
        for (const l of listeners)
          if (l.collection ? parent(p) === l.path : p === l.path) setTimeout(tell, 0, l)
      },
      onSnapshot: (next: Listener['next']) => listen({ path: p, collection: false, next }),
    }
  }
  type Heard = { text?: string; state?: string }
  const ears = {
    partial: new Set<(e: Heard) => void>(),
    final: new Set<(e: Heard) => void>(),
    state: new Set<(e: Heard) => void>(),
  }
  const on = (kind: keyof typeof ears) => (hear: (e: Heard) => void) => {
    ears[kind].add(hear)
    return () => ears[kind].delete(hear)
  }
  const say = (kind: keyof typeof ears, words: string) => {
    for (const hear of [...ears[kind]]) hear(kind === 'state' ? { state: words } : { text: words })
  }
  store['say'] = say
  const namespaces: Record<string, unknown> = {
    dictation: opts.dictation === true && {
      // The test says when the last words came, and that it went idle.
      start: async () => {
        if (store['deaf'] === true) throw { code: 'not_granted', message: 'refused' }
      },
      stop: async () => say('state', 'finishing'),
      onPartial: on('partial'),
      onFinal: on('final'),
      onState: on('state'),
    },
    db: {
      doc,
      collection: (p: string) => {
        if (p.split('/').length % 2 !== 1) throw new TypeError(`${p} has an even number of segments`)
        return {
          doc: (id = `m${String((seq += 1)).padStart(4, '0')}`) => doc(`${p}/${id}`),
          onSnapshot: (next: Listener['next']) => listen({ path: p, collection: true, next }),
        }
      },
    },
    user: {
      id: async () => opts.uid,
      isOwner: async () => opts.isOwner,
      profiles: async (ids: string[]) =>
        Object.fromEntries(ids.map(id => [id, { id, name: id === 'u_ghost' ? '' : `Name of ${id}` }])),
    },
    comments: {
      canSendToClaude: async () => opts.canSend,
      anchorFor: async () => ({ path: '#stage', x: 0, y: 0 }),
      sendToClaude: async (target: { text: string; threadId?: string }) => {
        const threadId = target.threadId ?? `thread-${comments.length + 1}`
        comments.push({ text: target.text, threadId })
        return { threadId, commentId: `c${comments.length}` }
      },
    },
  }
  Object.assign(window, {
    claude: {
      use: async (name: string) => {
        if (opts.slowUse !== undefined) await new Promise(resolve => setTimeout(resolve, opts.slowUse))
        return namespaces[name] || null
      },
    },
    artifactStore: store,
  })
}

export type Store = {
  /** What a test makes every write wait for; one that rejects refuses them. */
  hold?: Promise<unknown> | undefined
  docs: Map<string, Record<string, unknown>>
  write(path: string, data: unknown): void
  comments: Array<{ text: string; threadId: string }>
  /** What claude.ai hears of the reader's speech. */
  say(kind: 'partial' | 'final' | 'state', words: string): void
  /** The reader does not let the page listen. */
  deaf?: boolean
}
declare global {
  interface Window {
    artifactStore: Store
  }
}
