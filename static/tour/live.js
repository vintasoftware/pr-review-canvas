// @ts-check
// The page's line to the artifact: who is reading, what they saved, and the messages to and from
// their own Claude, a session watching this artifact from a clone. Every reader's part of the
// database is theirs alone, so each talks to their own session and to nobody else's.
/** @typedef {import('./model.js').ReaderState} ReaderState */
/** @typedef {import('./model.js').Message} Message */
/** @typedef {{ id: string, headSha: string, mode: string, at: string, picks?: Record<string, import('./model.js').Pick> }} SignOff */
/** @typedef {{ url?: string, headSha?: string, prHead?: string }} TourDoc what the publishing session says of the change */
/** @typedef {{ state: 'watching' | 'away', at: string, every: number, wakes?: boolean }} Watch `every` in minutes; `wakes`: a comment to Claude reaches this session */
/**
 * What the page hears. Each call carries the whole of its part.
 * @typedef {object} Hears
 * @property {(state: Record<string, unknown> | undefined) => void} state the saved answers, once and on each change
 * @property {(messages: Message[]) => void} messages
 * @property {(watch: Watch | null) => void} watch
 * @property {(signOffs: SignOff[]) => void} signOffs
 * @property {(doc: TourDoc) => void} tourDoc
 * @property {(problem: 'slow' | 'lost' | 'unsaved' | 'readonly' | null) => void} trouble
 */

const SLOW_MS = 10_000
const SAVE_PAUSE_MS = 400
const RETRY_MS = 5000

/**
 * Connects to the artifact, or answers null where the page has none: opened from a file, or signed
 * out. The page is whole without it, and says that nothing is saved.
 * @param {Hears} hears
 */
export async function connect(hears) {
  const claude = /** @type {any} */ (globalThis).claude
  if (typeof claude?.use !== 'function') return null
  const [db, user, comments, dictation] = await Promise.all(
    ['db', 'user', 'comments', 'dictation'].map(name => claude.use(name).catch(() => null))
  )
  const uid = (await user?.id()) ?? null
  if (db === null || uid === null) return null

  const mine = `data/users/${uid}`
  const talk = db.collection(`${mine}/talk/m`)
  const lost = () => hears.trouble('lost')
  /** @param {{ docs: Array<{ id: string, data(): object }> }} snap */
  const rows = snap => snap.docs.map(d => /** @type {any} */ ({ ...d.data(), id: d.id }))

  /** @type {ReaderState | null} */
  let unsaved = null
  let saving = false
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let pause

  const slow = setTimeout(() => hears.trouble('slow'), SLOW_MS)
  db.doc(`${mine}/state`).onSnapshot(
    (/** @type {any} */ snap) => {
      // A copy kept from an earlier visit may be older than what another device saved, and an
      // answer given over it would be written back over the newer one.
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return
      clearTimeout(slow)
      if (unsaved === null) hears.trouble(null)
      hears.state(snap.data())
    },
    () => {
      clearTimeout(slow)
      lost()
    }
  )
  talk.onSnapshot((/** @type {any} */ snap) => hears.messages(rows(snap)), lost)
  db.doc(`${mine}/watch`).onSnapshot((/** @type {any} */ snap) => hears.watch(snap.data() ?? null), lost)
  db.collection('record').onSnapshot((/** @type {any} */ snap) => hears.signOffs(rows(snap)), lost)
  db.doc('live/tour').onSnapshot((/** @type {any} */ snap) => hears.tourDoc(snap.data() ?? {}), lost)

  async function save() {
    if (saving) return
    saving = true
    while (unsaved !== null) {
      const next = unsaved
      unsaved = null
      try {
        await db.doc(`${mine}/state`).set(next)
        hears.trouble(null)
      } catch (error) {
        // Still unsaved, so the store's older copy does not take the reader's answers back. The next
        // change sends it all again, and so does a wait when the store was only out of reach.
        unsaved ??= next
        const { code } = /** @type {{ code?: string }} */ (error)
        hears.trouble(code === 'invalid_argument' ? 'readonly' : 'unsaved')
        if (code === 'unavailable') pause = setTimeout(save, RETRY_MS)
        break
      }
    }
    saving = false
  }
  return {
    /** @type {string} */
    uid,
    isOwner: /** @type {boolean} */ (await user.isOwner()),
    /** Whether this reader's comments can wake a session at all, which claude.ai allows an Editor. */
    canRing: (await comments?.canSendToClaude().catch(() => null)) === 'available',
    dictation,

    /** Saves the whole state, one write at a time, after a pause in the changes. @param {ReaderState} state */
    save(state) {
      unsaved = state
      clearTimeout(pause)
      pause = setTimeout(save, SAVE_PAUSE_MS)
    },

    /** Whether answers are still on their way out, so a newer copy from the store must wait. */
    get dirty() {
      return saving || unsaved !== null
    },

    /** @param {Omit<Message, 'id' | 'role' | 'status' | 'at'>} message */
    send(message) {
      const at = new Date().toISOString()
      return talk.doc().set({ ...message, role: 'reader', status: 'waiting', at })
    },

    /**
     * Takes back a message the session has not taken yet, and answers whether it did. A page's write goes
     * over any other, so it marks the message first and then reads which came first: the session takes a
     * message only as it last read it, so after the mark it cannot.
     * @param {string} id
     */
    async takeBack(id) {
      const message = talk.doc(id)
      await message.update({ withdrawn: true })
      const now = await message.get().catch(() => null)
      if (now?.exists === false) return false
      if (now?.data().status === 'waiting' && !now.metadata.fromCache) {
        // Marked, it is as good as gone.
        await message.delete().catch(() => undefined)
        return true
      }
      await message.update({ withdrawn: false })
      return false
    },

    /**
     * Wakes the session with a comment to Claude, which is what claude.ai delivers to a session
     * watching an artifact. With no session that takes it, claude.ai gives the comment to a Claude of
     * its own in the cloud, so this is only for a reader whose session says it can be woken. One thread serves the whole tour; the words are in the database, so
     * the comment only says where to look. Answers the thread, or null when nothing could be sent:
     * the message then waits for the session's next look.
     * @param {string} text
     * @param {Element} near
     * @param {string | undefined} bell
     * @returns {Promise<string | null>}
     */
    async ring(text, near, bell) {
      try {
        if ((await comments?.canSendToClaude()) !== 'available') return null
        const sent = async (/** @type {object} */ target) =>
          (await comments.sendToClaude({ ...target, text })).threadId
        if (bell !== undefined) {
          try {
            return await sent({ threadId: bell })
          } catch (error) {
            const { code } = /** @type {{ code?: string }} */ (error)
            if (code !== 'not_found' && code !== 'reply_limit') throw error
          }
        }
        return await sent({ anchor: await comments.anchorFor(near) })
      } catch {
        return null
      }
    },

    /** Writes the confirmed plan, for the session to file, and the sign-off everyone sees. @param {object} plan @param {object} signOff */
    async finish(plan, signOff) {
      await db.doc(`${mine}/plan`).set(plan)
      await db.doc(`record/${uid}`).set(signOff)
    },

    /** @param {string[]} ids @returns {Promise<Record<string, { name: string }>>} */
    names: ids => user.profiles(ids),
  }
}
/** @typedef {NonNullable<Awaited<ReturnType<typeof connect>>>} Live */
