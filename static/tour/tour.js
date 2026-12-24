// @ts-check
// The tour's page: draws the step the address names, takes the reader's answers, and passes
// messages between them and their Claude. It works alone, from tour.json; the artifact's database
// adds what is saved, who else took the tour, and the conversation, whenever it answers.
/** @typedef {import('./model.js').TourData} TourData */
/** @typedef {import('./model.js').Message} Message */
/** @typedef {import('./model.js').ReaderState} ReaderState */
/** @typedef {import('./live.js').Live} Live */
import { listenToFrames, mountFrame, tellFramesTheme } from './frame.js'
import { connect } from './live.js'
import {
  answerLine,
  answerOf,
  askedOf,
  blockedBy,
  buildSteps,
  freshState,
  modeOf,
  noteOf,
  openRestatement,
  outcomeOf,
  ownWords,
  pickOf,
  planBasis,
  planDoc,
  progressOf,
  viewedAs,
  readState,
  signOff,
  stepAsks,
  stepSettled,
  thread,
  threadState,
  waitingOf,
} from './model.js'
import {
  answersHtml,
  chatStatusHtml,
  codeHtml,
  emptyHtml,
  handoffHtml,
  headerHtml,
  helpHtml,
  modeHtml,
  nameOf,
  navHtml,
  noticeHtml,
  optionsHtml,
  peopleHtml,
  planListHtml,
  restatementHtml,
  stepHtml,
  stepsHtml,
  talkHtml,
  threadHeadHtml,
  threadHtml,
  threadsHtml,
  viewedHtml,
  queued,
  waitingHtml,
  whereHtml,
} from './view.js'

/** Where the browser remembers that the reader closed AI Chat beside the tour. */
const CHAT_KEY = 'pr-tour.chat'
/** Where it remembers the commit of the last notice they dismissed: the next commit shows a new one. */
const WRAP_KEY = 'pr-tour.wrap'
const DISMISSED_KEY = 'pr-tour.dismissed'

/** @param {string} id @returns {HTMLElement} */
const el = id => /** @type {HTMLElement} */ (document.getElementById(id))
/** The box a message to Claude is written in. */
const messageBox = () => /** @type {HTMLTextAreaElement} */ (el('message'))
/** @param {string} id @returns {string} */
const typed = id =>
  /** @type {HTMLTextAreaElement | null} */ (document.getElementById(id))?.value.trim() ?? ''

/**
 * @param {TourData} data
 * @param {{ kit: string, runtime: string }} scenes
 * @param {{ preview?: boolean, drafts?: Record<string, string> }} [opts] `preview` opens every step, for the screenshots
 */
export function startTour(data, scenes, { preview = false, drafts = {} } = {}) {
  const { tour, options, key } = data
  const steps = buildSteps(data)
  /** @type {ReaderState} */
  let state = freshState()
  /** Changes made before the saved answers arrived, made again on top of them. @type {Array<(s: ReaderState) => void> | null} */
  let early = []
  /** @type {Message[]} */
  let messages = []
  /** @type {import('./live.js').SignOff[]} */
  let signOffs = []
  /** @type {Record<string, { name: string }>} */
  let names = {}
  /** @type {import('./live.js').Watch | null} */
  let watch = null
  /** @type {import('./live.js').TourDoc} */
  let doc = {}
  /** @type {Live | null} */
  let live = null
  /** @type {string | null} */
  let trouble = null
  /**
   * Changes of the plan that the reader opened again: the words to edit, or null once they talk about it.
   * The plan keeps the one they approved until another takes its place.
   * @type {Record<string, import('./model.js').Restatement | null>}
   */
  const reopened = {}
  let at = 0
  /** Nobody can be talked to here: no runtime, no signed-in reader, or a preview. */
  let alone = preview || typeof (/** @type {any} */ (globalThis).claude?.use) !== 'function'
  /** AI Chat stands beside the tour in a wide window, floats over it in a narrower one, and is a sheet on a phone. */
  const wide = matchMedia('(min-width: 1360px)')
  const phone = matchMedia('(max-width: 599px)')
  let chatting = wide.matches && remembered(CHAT_KEY) !== 'closed'
  let dismissed = remembered(DISMISSED_KEY)
  let wraps = remembered(WRAP_KEY) !== 'off'
  /** The conversation AI Chat has on screen, and how much Claude had said in it. */
  let reading = { step: '', answers: 0 }
  /** The reader took the mark off the landmark on screen. */
  let unticked = false

  const step = () => /** @type {import('./model.js').Step} */ (steps[at])
  const mode = () => modeOf(state, options, live?.isOwner ?? false)
  /** A session checks in every few minutes; one that missed two turns is taken as gone. */
  const watching = () => {
    if (watch?.state !== 'watching') return null
    if (Date.now() - Date.parse(watch.at) >= (watch.every * 2 + 2) * 60_000) return null
    return watch.wakes === true ? 'wakes' : 'checks'
  }
  /**
   * What starts a session that answers. A message and not a command, since claude.ai lets the page wake
   * only a session whose user named the link in a message, and what a command is given does not count.
   */
  const command = () => (doc.url ? `Watch this tour with pr-tour: ${doc.url}` : `/pr-tour ${key}`)
  /** The latest decisions the author shared for this commit. */
  const author = () => {
    const [last] = signOffs
      .filter(s => s.mode === 'author' && s.headSha === tour.headSha)
      .sort((a, b) => b.at.localeCompare(a.at))
    return last === undefined ? null : { name: nameOf(names, last.id), picks: last.picks ?? {} }
  }

  /** @param {(s: ReaderState) => void} make */
  function change(make) {
    make(state)
    early?.push(make)
    if (early === null) live?.save(state)
    draw()
  }

  const drawn = new WeakMap()
  /**
   * Puts HTML in a part of the page only when it differs, so focus and text boxes stay.
   * @param {Element | null} host @param {string} html @returns {boolean} whether it did
   */
  function put(host, html) {
    if (host === null || drawn.get(host) === html) return false
    drawn.set(host, html)
    // The control in use is often inside what is redrawn: the new one in its place takes the focus.
    const controls = () => /** @type {HTMLElement[]} */ ([...host.querySelectorAll('a, button, input')])
    const nth = controls().findIndex(c => c === document.activeElement)
    host.innerHTML = html
    controls()[nth]?.focus()
    return true
  }
  /** @param {string} name */
  const part = name => el('stage').querySelector(`[data-part="${name}"]`)

  /**
   * Puts the conversation in AI Chat. A screen reader is read what is added to it, and not the whole
   * of another step's.
   * @param {string} html @param {boolean} same whether it is the conversation that was there
   * @returns {boolean} whether it changed
   */
  function say(html, same) {
    const host = el('said')
    const before = drawn.get(host) ?? ''
    if (html === before) return false
    const added = same && html.startsWith(before)
    host.setAttribute('aria-live', added ? 'polite' : 'off')
    if (added) host.insertAdjacentHTML('beforeend', html.slice(before.length))
    else host.innerHTML = html
    drawn.set(host, html)
    return true
  }

  /** The first step that holds the way, or -1. */
  const heldAt = () => (preview ? -1 : steps.findIndex(s => !stepSettled(s, state, options)))
  const chatShown = () => chatting && !alone
  /** @param {import('./model.js').Step} s */
  const threadOf = s => threadState(messages, s, tour, state)
  /** The reader's own change, not in the plan yet or opened again: what they write now is about it. */
  const changing = () => {
    const here = step()
    const chosen = here.kind === 'decision' ? pickOf(state, here.decision) : undefined
    if (here.kind !== 'decision' || chosen?.pick !== 'other') return null
    return chosen.change === undefined || here.decision.key in reopened ? here.decision : null
  }

  /** The plan as confirmed on this very tour: what came of an earlier one's is only in the conversation. */
  const finished = () => (state.finished?.headSha === tour.headSha ? state.finished : undefined)

  /** What the reader does before the next step opens, or null. */
  function toGoOn() {
    if (preview || stepSettled(step(), state, options)) return null
    if (changing() !== null) return 'Add your change to the plan to go on'
    return step().kind === 'decision' ? 'Pick an answer to go on' : 'Find the answer to go on'
  }

  /** Draws everything an answer, a message, or the store can change. */
  function draw() {
    const here = step()
    const said = thread(messages, here.id, stepAsks(here))
    const open = waitingOf(said)
    const due = open.find(m => m.status === 'reading') ?? open.at(-1)
    const held = heldAt()
    const shown = chatShown()
    const unread = (/** @type {import('./model.js').Step} */ s) =>
      threadOf(s)?.unread === true && !(shown && s === here)
    put(el('steps'), stepsHtml(steps, { at, held, progress: s => progressOf(s, state, tour), unread }))
    put(el('where'), whereHtml(steps, at))
    put(el('nav'), navHtml(steps, at, toGoOn()))
    // Just after an update, the document still speaks of the tour before this one.
    const moved = doc.headSha === tour.headSha && doc.prHead !== tour.headSha ? doc.prHead : undefined
    const outdated = moved === undefined || moved === dismissed ? null : moved
    put(el('notice'), noticeHtml({ trouble, outdated, isOwner: live?.isOwner ?? false }))
    const proposed = changing() === null ? undefined : openRestatement(said)
    const talks = options.grill && !alone

    if (here.kind === 'landmark') put(part('viewed'), viewedHtml(viewed(here.landmark)))
    if (here.kind === 'cover') {
      put(part('mode'), modeHtml(mode(), tour.pr))
      put(part('people'), peopleHtml(signOffs, names, tour.headSha))
    } else if (here.kind === 'question') {
      const landmark = tour.landmarks.find(l => l.id === here.question.landmark)
      put(part('answers'), answersHtml(here.question, state, landmark?.title ?? ''))
    } else if (here.kind === 'plan') {
      put(part('plan'), planListHtml(data, state))
      const outcome = outcomeOf(said, finished())
      put(
        part('handoff'),
        handoffHtml(data, {
          state,
          mode: mode(),
          author: author(),
          live: live !== null,
          watching: watching(),
          command: command(),
          said: outcome,
          due: waitingOf(outcome).at(-1),
        })
      )
    } else if (here.kind === 'decision') {
      const { key: decision } = here.decision
      const shared = mode() === 'author' ? null : answerLine(author(), here.decision)
      const begun = said.some(m => m.kind === 'change')
      const again = (changing() !== null && reopened[decision]) || undefined
      const chosen = pickOf(state, here.decision)
      const bare = chosen && { pick: chosen.pick, asked: chosen.asked }
      put(part('options'), optionsHtml(here.decision, changing() === null ? chosen : bare, shared))
      part('other')?.toggleAttribute('hidden', changing() === null)
      part('words')?.toggleAttribute('hidden', again !== undefined || (talks && begun))
      const talk = { talks, begun, waiting: due !== undefined, proposed: proposed !== undefined }
      put(part('talk'), again === undefined ? talkHtml(talk) : '')
      put(part('proposal'), restatementHtml(again))
    }

    const fresh = steps.filter(unread).length
    el('ask').hidden = alone || (shown && wide.matches)
    el('ask').setAttribute('aria-expanded', String(shown))
    el('ask-new').hidden = fresh === 0
    el('ask-new').textContent = `${fresh} new`
    el('chat').hidden = !shown
    el('layout').classList.toggle('chatting', shown)
    const sheet = shown && phone.matches
    el('chat').setAttribute('role', sheet ? 'dialog' : 'complementary')
    el('chat').setAttribute('aria-modal', String(sheet))
    for (const id of ['header', 'notice', 'rail', 'page']) el(id).toggleAttribute('inert', sheet)
    put(el('thread'), threadHeadHtml(here, fresh))
    put(el('threads'), threadsHtml(steps, { at, held, state: threadOf }))
    const joined = live !== null
    const link = (live?.canRing && doc.url) || null
    put(el('chat-watch'), chatStatusHtml({ trouble, joined, watching: watching(), command: command(), link }))
    const transcript = el('transcript')
    const { scrollTop } = transcript
    const same = shown && reading.step === here.id
    const atEnd = !same || transcript.scrollHeight - scrollTop - transcript.clientHeight < 48
    // What still waits stands apart, with what the reader can do to it, until the session takes it.
    const waiting = open.filter(queued)
    const settled = said.filter(m => !waiting.includes(m))
    const told = say(
      threadHtml(settled, data.blobBase) || (waiting.length === 0 ? emptyHtml(here) : ''),
      same
    )
    const queue = put(el('queue'), threadHtml(waiting))
    const waits = put(el('waiting'), waitingHtml(due, watching()))
    const offered = put(
      el('proposal'),
      restatementHtml(here.kind === 'decision' && !reopened[here.decision.key] ? proposed : undefined)
    )
    messageBox().rows = el('proposal').innerHTML === '' ? 3 : 1
    const answers = said.filter(m => m.role === 'claude').length
    const answered = same && answers > reading.answers
    if (!same) el('latest').hidden = true
    if (!same || told || queue || waits || offered) {
      // Someone reading further up stays there, and is told what came.
      if (atEnd) toLatest(answered)
      else {
        transcript.scrollTop = scrollTop
        if (answered) el('latest').hidden = false
      }
    }
    reading = { step: shown ? here.id : '', answers }
    el('layout').classList.toggle('runs-on', !wraps)
    for (const button of document.querySelectorAll('.wrap'))
      button.setAttribute('aria-pressed', String(wraps))
    fit()
    messageBox().placeholder =
      changing() !== null && options.grill
        ? 'Say more about the change you want…'
        : `Ask about ${here.kind === 'cover' ? 'the tour' : here.kind === 'plan' ? 'the plan' : `this ${here.kind}`}…`
    const enough = /** @type {HTMLElement} */ (el('chat').querySelector('[data-act="enough"]'))
    enough.hidden =
      !talks || changing() === null || !said.some(m => m.kind === 'change') || proposed !== undefined
    for (const mic of document.querySelectorAll('.mic')) /** @type {HTMLElement} */ (mic).hidden = !canSpeak()
    hear(here, said)
  }

  /** Where what Claude said last begins: a change it proposes, or its words. @returns {HTMLElement | undefined} */
  const newest = () =>
    el('proposal').innerHTML === ''
      ? [.../** @type {NodeListOf<HTMLElement>} */ (el('said').querySelectorAll('.turn.claude'))].at(-1)
      : el('proposal')

  /** The end of the conversation, or where Claude's last words begin when they are new. @param {boolean} fresh */
  function toLatest(fresh) {
    const from = fresh || el('proposal').innerHTML !== '' ? newest() : undefined
    el('transcript').scrollTop = from === undefined ? el('transcript').scrollHeight : from.offsetTop - 12
  }

  /**
   * An answer counts as read once it is on screen: in AI Chat, or on the plan for what came of it.
   * @param {import('./model.js').Step} here @param {Message[]} said
   */
  function hear(here, said) {
    // One that came below what the reader is reading is not.
    if (chatShown() && !el('latest').hidden) return
    const onScreen = chatShown() ? said : here.kind === 'plan' ? outcomeOf(said, finished()) : []
    const fresh = onScreen.filter(m => m.role === 'claude' && !state.heard.includes(m.id)).map(m => m.id)
    // Before the saved answers arrive, every answer looks new.
    if (fresh.length > 0 && early === null) change(s => void s.heard.push(...fresh))
  }

  /** Draws the step at `at` whole: its text boxes, its frames, and then its changing parts. */
  function show() {
    const here = step()
    const stage = el('stage')
    stage.dataset['kind'] = here.kind
    stage.innerHTML = stepHtml(
      here,
      data,
      id => drafts[id] ?? (here.kind === 'landmark' ? noteOf(state, here.landmark) : '')
    )
    messageBox().value = drafts[`ask-${here.id}`] ?? ''
    if (here.kind === 'landmark') {
      const { landmark } = here
      for (const host of /** @type {NodeListOf<HTMLElement>} */ (stage.querySelectorAll('[data-frame]'))) {
        const micro = host.dataset['frame'] === 'micro'
        const scene = (micro ? landmark.micro : landmark.scene) ?? ''
        mountFrame(host, {
          ...scenes,
          scene,
          micro,
          theme: theme(),
          title: `${micro ? 'Try it' : 'Picture'}: ${landmark.title}`,
        })
      }
    }
    draw()
    el('steps').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }

  /** Tells the styles how much of the window the title still takes, so what stands beside the step fits under it. */
  function fit() {
    const above = Math.max(0, el('layout').getBoundingClientRect().top)
    el('layout').style.setProperty('--above', `${above}px`)
  }

  /** The step the address names, or the first one still held open before it. */
  function follow() {
    endSpeech()
    const wanted = steps.findIndex(s => `#${s.id}` === location.hash)
    const to = wanted === -1 ? 0 : wanted
    const held = preview ? -1 : blockedBy(steps, to, state, options)
    at = held === -1 ? to : held
    // Before the saved answers arrive nothing is settled, so the address keeps where the reader was.
    if (held !== -1 && early === null) history.replaceState(null, '', `#${step().id}`)
    show()
  }

  /** Shows the step the address names from its top, its heading the place a screen reader goes on from. */
  function arrive() {
    unticked = false
    follow()
    // The title of the pull request, once scrolled past, stays out of the way.
    const top = el('layout').getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, Math.min(window.scrollY, top))
    el('stage').querySelector('h2')?.focus({ preventScroll: true })
  }

  /** @param {import('./model.js').Landmark} l */
  const viewed = l => state.seen[l.id] === viewedAs(l)
  /** @param {import('./model.js').Landmark} l @param {boolean} on */
  const mark = (l, on) =>
    change(s => {
      if (on) s.seen[l.id] = viewedAs(l)
      else delete s.seen[l.id]
    })

  /** Going on from a landmark marks it as viewed, unless the reader just said it is not. @param {number} to */
  function go(to) {
    const next = steps[to]
    if (next === undefined || (to > at && !preview && !stepSettled(step(), state, options))) return
    const here = step()
    if (here.kind === 'landmark' && to > at && !unticked && !viewed(here.landmark)) mark(here.landmark, true)
    location.hash = next.id
    arrive()
  }

  /** @param {Message['kind']} kind @param {string} text @param {Element} [near] */
  async function send(kind, text, here = step(), near = el('stage')) {
    if (live === null) return false
    try {
      await live.send({ place: here.id, asked: stepAsks(here), kind, text, headSha: tour.headSha })
    } catch {
      // That they may only read says more, and what to do about it.
      if (trouble !== 'readonly') trouble = 'unsaved'
      draw()
      return false
    }
    if (trouble === 'unsaved' && !live.dirty) trouble = null
    draw()
    if (watching() !== 'wakes') return true
    const bell = await live.ring(
      `On the tour, at “${here.title}”. The message is in the tour's database.`,
      near,
      state.bell
    )
    if (bell !== null && bell !== state.bell) change(s => void (s.bell = bell))
    return true
  }

  /**
   * Sends what a box holds, and empties it at once. What could not be sent is put back, before what
   * was written since. Answers whether it was sent.
   * @param {Message['kind']} kind @param {string} id @param {string} draft
   */
  async function sendBox(kind, id, draft) {
    endSpeech()
    const box = /** @type {HTMLTextAreaElement} */ (el(id))
    const text = box.value.trim()
    if (text === '' || live === null) return false
    box.value = ''
    delete drafts[draft]
    // What they send, they want to see.
    toLatest(false)
    if (await send(kind, text)) return true
    const words = [text, drafts[draft] ?? ''].filter(w => w !== '').join('\n')
    drafts[draft] = words
    // The message box is every step's: it takes the words back only on the step they are about.
    if (id !== 'message' || draft === `ask-${step().id}`) box.value = words
    return false
  }

  /** @param {import('./model.js').Pick['pick']} side */
  function pick(side) {
    const here = step()
    if (here.kind !== 'decision') return
    const d = here.decision
    const chosen = pickOf(state, d)
    if (chosen?.pick === side && (chosen.change === undefined || d.key in reopened)) return
    // The change already in the plan opens again, to be edited or talked through.
    if (side === 'other' && chosen?.change !== undefined) {
      reopened[d.key] = chosen.change
      draw()
      return
    }
    delete reopened[d.key]
    change(s => void (s.picks[d.key] = { pick: side, asked: askedOf(d) }))
  }

  function undo() {
    const here = step()
    if (here.kind !== 'decision') return
    delete reopened[here.decision.key]
    change(s => void delete s.picks[here.decision.key])
  }

  /** @param {import('./model.js').Restatement} settled */
  function settle(settled) {
    const here = step()
    if (here.kind !== 'decision') return
    const { key: decision } = here.decision
    delete drafts[`other-${decision}`]
    delete reopened[decision]
    change(s => void (s.picks[decision] = { pick: 'other', asked: askedOf(here.decision), change: settled }))
  }

  /** Messages on their way back to the reader. @type {Set<string>} */
  const leaving = new Set()

  let confirming = false
  async function confirm() {
    if (confirming) return
    confirming = true
    const here = step()
    const now = new Date().toISOString()
    const as = mode()
    const confirmed = { at: now, headSha: tour.headSha, basis: planBasis(tour, state, as), filed: false }
    if (live !== null) {
      try {
        await live.finish(planDoc(data, state, as, now, author()), signOff(tour, state, as, now))
        confirmed.filed = await send('finish', '', here)
      } catch {
        trouble = 'unsaved'
      }
    }
    confirming = false
    change(s => void (s.finished = confirmed))
  }

  /** What the browser remembers, where it may keep anything. @param {string} item */
  function remembered(item) {
    try {
      return localStorage.getItem(item)
    } catch {
      return null
    }
  }

  /** @param {string} item @param {string} value */
  function remember(item, value) {
    try {
      localStorage.setItem(item, value)
    } catch {
      // The page is as it is for everyone the next time.
    }
  }

  /** @param {boolean} open */
  function setChat(open) {
    chatting = open
    // Only a chat beside the tour is a way of working; a floating one is opened for a question.
    if (wide.matches) remember(CHAT_KEY, open ? 'open' : 'closed')
    draw()
    if (!open) el('ask').focus()
    // On a touch screen the focus would bring up the keyboard over what the reader came to read.
    else if (matchMedia('(pointer: coarse)').matches) el('chat').querySelector('h2')?.focus()
    else messageBox().focus({ preventScroll: true })
  }

  /** Opens or closes the list under a button, and closes the other one. @param {HTMLElement | null} button */
  function pop(button) {
    for (const each of document.querySelectorAll('[data-pop]')) {
      const open = each === button && each.getAttribute('aria-expanded') !== 'true'
      each.setAttribute('aria-expanded', String(open))
      if (open) each.nextElementSibling?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
    }
  }

  /** @type {Record<string, (target: HTMLElement) => unknown>} */
  const acts = {
    pop,
    back: () => go(at - 1),
    next: () => go(at + 1),
    revise: () => pick('other'),
    undo,
    answer: t => {
      const here = step()
      if (here.kind !== 'question') return
      const q = here.question
      change(
        s =>
          void (s.quiz[q.id] = {
            asked: q.question,
            chosen: [...answerOf(s, q).chosen, Number(t.dataset['option'])],
          })
      )
    },
    code: t => {
      const here = step()
      if (here.kind !== 'landmark') return
      const view = t.dataset['view'] === 'raw' ? 'raw' : 'literate'
      for (const tab of el('code').querySelectorAll('[data-view]'))
        tab.setAttribute('aria-pressed', String(tab === t))
      put(el('code').querySelector('[data-code]'), codeHtml(here.landmark, data.blobBase, view))
    },
    chat: () => setChat(!chatting),
    'open-chat': () => setChat(true),
    'close-chat': () => setChat(false),
    send: async () => {
      const d = options.grill ? changing() : null
      const sent = await sendBox(d === null ? 'question' : 'change', 'message', `ask-${step().id}`)
      if (!sent || d === null) return
      // What they said since is what the change is now: Claude restates it.
      reopened[d.key] = null
      draw()
    },
    say: () => {
      const d = changing()
      if (d === null || typed(`other-${d.key}`) === '') return undefined
      const sent = sendBox('change', `other-${d.key}`, `other-${d.key}`)
      setChat(true)
      return sent
    },
    enough: () => send('enough', ''),
    'own-words': () => {
      const here = step()
      if (here.kind !== 'decision') return
      const said = thread(messages, here.id, stepAsks(here))
      const draft = [typed(`other-${here.decision.key}`), changing() === null ? '' : typed('message')]
      const words = ownWords(said, draft.filter(w => w !== '').join('\n'), here.decision)
      if (words === null) return
      messageBox().value = ''
      delete drafts[`ask-${here.id}`]
      settle(words)
    },
    approve: () => {
      const where = typed('re-where')
        .split('\n')
        .map(w => w.trim())
        .filter(w => w !== '')
      const unchanged = typed('re-same')
      if (typed('re-what') === '') return
      settle({ what: typed('re-what'), where, ...(unchanged === '' ? {} : { unchanged }) })
      // What was settled is on the step, which a floating chat would cover.
      if (chatShown() && !wide.matches) setChat(false)
      const next = /** @type {HTMLElement | null} */ (el('nav').querySelector('[data-act="next"]'))
      next?.focus()
    },
    confirm,
    apply: () => send('apply', 'Make the changes in the plan.'),
    update: () => {
      setChat(true)
      return send('update', 'Update the tour to the latest version of the change.', step(), el('notice'))
    },
    dismiss: () => {
      dismissed = doc.prHead ?? null
      if (dismissed !== null) remember(DISMISSED_KEY, dismissed)
      draw()
    },
    latest: () => {
      toLatest(true)
      el('latest').hidden = true
      el('transcript').focus({ preventScroll: true })
      draw()
    },
    wrap: () => {
      wraps = !wraps
      remember(WRAP_KEY, wraps ? 'on' : 'off')
      draw()
    },
    'take-back': async t => {
      const message = messages.find(m => m.id === t.dataset['id'])
      if (live === null || message === undefined || leaving.has(message.id)) return
      leaving.add(message.id)
      let back = false
      try {
        back = await live.takeBack(message.id)
      } catch {
        trouble = 'unsaved'
      }
      leaving.delete(message.id)
      draw()
      if (!back || t.dataset['edit'] === undefined) return
      // To be edited, it goes back to the box it came from, before what was written since.
      const words = [message.text, drafts[`ask-${message.place}`] ?? ''].filter(w => w !== '').join('\n')
      drafts[`ask-${message.place}`] = words
      if (step().id !== message.place) return
      messageBox().value = words
      messageBox().focus({ preventScroll: true })
    },
    'copy-code': async t => {
      const code = /** @type {HTMLElement} */ (t.closest('.block')?.querySelector('pre'))
      const said = (/** @type {boolean} */ copied) => {
        t.toggleAttribute('data-done', copied)
        t.title = copied ? 'Copied' : 'Copy'
        t.ariaLabel = t.title
      }
      try {
        await navigator.clipboard.writeText(code.textContent ?? '')
        said(true)
        setTimeout(said, 2000, false)
      } catch {
        getSelection()?.selectAllChildren(code)
      }
    },
    'copy-link': async t => {
      const link = t.dataset['link'] ?? ''
      try {
        await navigator.clipboard.writeText(link)
        t.textContent = 'Copied. Paste it in Claude Code'
      } catch {
        const shown = document.createElement('code')
        shown.textContent = link
        t.replaceWith('Paste this in Claude Code:', shown)
        getSelection()?.selectAllChildren(shown)
      }
    },
    copy: async t => {
      const text = /** @type {HTMLElement} */ (
        t.previousElementSibling?.matches('code') ? t.previousElementSibling : el('plan-text')
      )
      try {
        await navigator.clipboard.writeText(text.textContent ?? '')
        t.textContent = 'Copied'
      } catch {
        // No clipboard here: the text is shown and selected, for the reader's own copy.
        text.closest('details')?.setAttribute('open', '')
        getSelection()?.selectAllChildren(text)
      }
    },
    mic: t => speak(/** @type {HTMLTextAreaElement} */ (el(t.dataset['for'] ?? '')), t),
    help: () => {
      el('help').innerHTML = helpHtml()
      ;/** @type {HTMLDialogElement} */ (el('help')).showModal()
    },
    'close-help': () => /** @type {HTMLDialogElement} */ (el('help')).close(),
  }

  // ---- speech: claude.ai's own dictation, into the box whose button was pressed
  const canSpeak = () => options.dictation && live !== null && live.dictation !== null
  /** The box spoken into, and what ends that with the words as they stand. @type {{ box: HTMLTextAreaElement, end: () => void } | null} */
  let speech = null
  /** The reader sends the words, or leaves the step: nothing said after belongs in the box. */
  function endSpeech() {
    if (speech === null) return
    speech.end()
    live?.dictation.stop()
  }
  /** @param {HTMLTextAreaElement} box @param {HTMLElement} mic */
  function speak(box, mic) {
    const dictation = live?.dictation
    if (speech !== null) {
      // The last words are still to come, and then `onState` ends it.
      dictation.stop()
      return
    }
    // The words in the box that claude.ai may still change, and whether it took them back.
    let guess = ''
    let dropped = false
    /** The box as the last settled phrase left it. @type {string | null} */
    let settled = null
    const saved = () => box.dispatchEvent(new Event('input', { bubbles: true }))

    /** Where the guess is, or the end when there is none or the reader edited it. */
    const place = () => {
      const found = guess === '' ? -1 : box.value.lastIndexOf(guess)
      return found === -1 ? [box.value.length, box.value.length] : [found, found + guess.length]
    }
    /** Puts words there, and leaves the caret and the scroll to the reader. @param {string} words */
    const swap = words => {
      const [from = 0, to = 0] = place()
      const { selectionStart, selectionEnd } = box
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 8
      box.setRangeText(words, from, to)
      const moved = (/** @type {number} */ caret) =>
        caret >= to ? caret + words.length - (to - from) : Math.min(caret, from + words.length)
      box.setSelectionRange(moved(selectionStart), moved(selectionEnd))
      if (atEnd) box.scrollTop = box.scrollHeight
      guess = words
    }
    /** @param {string} words @param {boolean} final */
    const write = (words, final) => {
      const before = box.value.slice(0, place()[0])
      // A phrase brings the space that parts it from the phrase before, and knows nothing of typed words.
      const apart = (!final || before !== settled) && /\S$/.test(before) && /^[\p{L}\p{N}]/u.test(words)
      swap(before === '' ? words.trimStart() : (apart ? ' ' : '') + words)
      dropped = false
      if (!final) return
      settled = before + guess
      guess = ''
      saved()
    }

    const light = (/** @type {boolean} */ on) => {
      mic.toggleAttribute('data-on', on)
      mic.title = on ? 'Stop' : 'Speak'
      mic.ariaLabel = mic.title
    }
    const end = () => {
      if (speech?.end !== end) return
      speech = null
      for (const stop of stops) stop()
      if (guess !== '') saved()
      light(false)
    }
    speech = { box, end }
    light(true)
    dictation.start().catch(end)
    const stops = [
      dictation.onPartial((/** @type {{ text: string }} */ { text }) => {
        // An empty one says that the phrase has settled, and comes about when its final words do.
        if (text === '') dropped = guess !== ''
        else write(text, false)
      }),
      dictation.onFinal((/** @type {{ text: string }} */ { text }) => write(text, true)),
      dictation.onState((/** @type {{ state: string }} */ s) => {
        if (s.state !== 'idle') return
        if (dropped) swap('')
        end()
      }),
    ]
  }

  // ---- events
  document.addEventListener('click', event => {
    const target = /** @type {Element} */ (event.target)
    if (target.closest('a[aria-disabled="true"]') !== null) event.preventDefault()
    const acting = /** @type {HTMLElement | null} */ (target.closest('[data-act]'))
    // A press outside an open list closes it, and so does the link chosen in it.
    const inList = target.closest('.pop') !== null && target.closest('a:not([aria-disabled])') === null
    if (acting?.dataset['pop'] === undefined && !inList) pop(null)
    if (acting !== null) acts[acting.dataset['act'] ?? '']?.(acting)
  })
  document.addEventListener('change', event => {
    const target = /** @type {HTMLInputElement} */ (event.target)
    if (target.id === 'mode') change(s => void (s.mode = target.checked ? 'author' : 'reviewer'))
    else if (target.name === 'pick') pick(/** @type {any} */ (target.value))
    const here = step()
    if (target.id === 'viewed' && here.kind === 'landmark') {
      unticked = !target.checked
      mark(here.landmark, target.checked)
    }
  })
  document.addEventListener('input', event => {
    const { id, value } = /** @type {HTMLTextAreaElement} */ (event.target)
    const here = step()
    if (id.startsWith('note-') && here.kind === 'landmark')
      change(s => void (s.notes[here.landmark.id] = { asked: here.landmark.title, text: value }))
    else if (id === 'message') drafts[`ask-${here.id}`] = value
    else if (id.startsWith('other-')) drafts[id] = value
  })
  document.addEventListener('keydown', event => {
    const target = /** @type {Element} */ (event.target)
    if (target.closest('dialog') !== null) return
    if (event.key === 'Escape') {
      const open = /** @type {HTMLElement | null} */ (
        document.querySelector('[data-pop][aria-expanded="true"]')
      )
      if (open !== null) {
        pop(null)
        open.focus()
      } else if (chatShown() && (!wide.matches || el('chat').contains(target))) setChat(false)
      return
    }
    // Enter sends, as in any chat; it ends a word being composed, and is a new line on a touch keyboard.
    if (event.key === 'Enter' && target.id === 'message') {
      if (event.shiftKey || event.isComposing || matchMedia('(pointer: coarse)').matches) return
      event.preventDefault()
      acts['send']?.(el('message'))
      return
    }
    if (event.metaKey || event.ctrlKey || event.altKey || target.closest('textarea') !== null) return
    /** @type {Record<string, () => unknown>} */
    const keys = {
      // Also on an answer's radio, whose up and down pick another one: going on must not change it.
      ArrowRight: () => go(at + 1),
      ArrowLeft: () => go(at - 1),
      k: () => pick('keep'),
      a: () => pick('change'),
      c: () => {
        pick('other')
        part('other')?.querySelector('textarea')?.focus()
      },
      i: () => {
        const code = /** @type {HTMLDetailsElement | null} */ (document.getElementById('code'))
        if (code === null) return
        code.open = !code.open
        if (code.open) code.scrollIntoView({ block: 'start' })
      },
      '/': () => alone || setChat(true),
      '?': () => acts['help']?.(el('ask')),
    }
    const act = keys[event.key]
    if (act === undefined) return
    event.preventDefault()
    act()
  })
  // The page's own moves have arrived by the time the browser tells of them.
  window.addEventListener('hashchange', () => {
    if (location.hash !== `#${step().id}`) arrive()
  })
  new MutationObserver(() => tellFramesTheme(theme())).observe(document.documentElement, {
    attributeFilter: ['data-theme'],
  })
  window.addEventListener('scroll', fit, { passive: true })
  el('transcript').addEventListener(
    'scroll',
    () => {
      const { scrollTop, clientHeight } = el('transcript')
      if (el('latest').hidden || (newest()?.offsetTop ?? 0) > scrollTop + clientHeight - 48) return
      el('latest').hidden = true
      draw()
    },
    { passive: true }
  )
  window.addEventListener('resize', fit)
  for (const width of [wide, phone])
    width.addEventListener('change', () => {
      if (width === wide) chatting = wide.matches && remembered(CHAT_KEY) !== 'closed'
      draw()
    })
  // "Watching" goes stale by the clock alone, so it is looked at again now and then.
  setInterval(draw, 60_000)

  listenToFrames()
  el('header').innerHTML = headerHtml(data)
  follow()

  const connecting = connect({
    state: saved => {
      // While an answer is on its way out, what the store last had is older than the page.
      if (early === null && live?.dirty === true) return
      state = readState(saved)
      const again = early ?? []
      early = null
      for (const make of again) make(state)
      if (again.length > 0) live?.save(state)
      // A step the reader had not reached, or a note saved on another device, shows now.
      const here = step()
      const note =
        here.kind === 'landmark'
          ? /** @type {HTMLTextAreaElement | null} */ (document.getElementById(`note-${here.landmark.id}`))
          : null
      const busy = note === document.activeElement || note === speech?.box
      if (note !== null && !busy && here.kind === 'landmark') {
        note.value = noteOf(state, here.landmark)
        if (note.value !== '') note.closest('details')?.setAttribute('open', '')
      }
      if (`#${here.id}` !== (location.hash || '#cover')) follow()
      else draw()
    },
    messages: all => {
      messages = all.filter(m => m.withdrawn !== true)
      draw()
    },
    watch: now => {
      watch = now
      draw()
    },
    signOffs: async all => {
      signOffs = all
      names = (await live?.names(all.map(s => s.id))) ?? {}
      draw()
    },
    tourDoc: now => {
      doc = now
      draw()
    },
    trouble: what => {
      trouble = what
      draw()
    },
  })
  async function join() {
    live = await connecting
    if (live === null) {
      alone = true
      trouble = preview ? null : 'alone'
    } else {
      if (early === null) live.save(state)
      names = await live.names(signOffs.map(s => s.id))
    }
    draw()
  }
  return { ready: join(), drafts }
}

/** The theme the viewer put on the page, or `auto` when they follow their system. */
function theme() {
  return document.documentElement.dataset['theme'] ?? 'auto'
}
