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
  ownWords,
  pickOf,
  planBasis,
  planDoc,
  readState,
  signOff,
  stepAsks,
  stepSettled,
  thread,
  waitingOf,
} from './model.js'
import {
  answersHtml,
  codeHtml,
  handoffHtml,
  headerHtml,
  helpHtml,
  modeHtml,
  nameOf,
  navHtml,
  noticeHtml,
  optionsHtml,
  otherRowHtml,
  peopleHtml,
  planListHtml,
  railHtml,
  restatementHtml,
  stepHtml,
  threadHtml,
  watchHtml,
} from './view.js'

/** @param {string} id @returns {HTMLElement} */
const el = id => /** @type {HTMLElement} */ (document.getElementById(id))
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
  /** Changes taken back out of the plan to talk about again, as the reader had approved them. @type {Record<string, import('./model.js').Restatement>} */
  const reopened = {}
  let at = 0
  /** Whether the asking panel is open; it follows the reader from step to step. */
  let asking = false

  const step = () => /** @type {import('./model.js').Step} */ (steps[at])
  const mode = () => modeOf(state, options, live?.isOwner ?? false)
  /** A session checks in every few minutes; one that missed two turns is taken as gone. */
  const watching = () =>
    watch?.state === 'watching' && Date.now() - Date.parse(watch.at) < (watch.every * 2 + 2) * 60_000
  const command = () => `/pr-tour ${live?.isOwner === false && doc.url ? doc.url : key}`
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
  /** Puts HTML in a part of the page only when it differs, so focus and text boxes stay. @param {Element | null} host @param {string} html */
  function put(host, html) {
    if (host === null || drawn.get(host) === html) return
    drawn.set(host, html)
    // The button in use is often inside what is redrawn: the new one in its place takes the focus.
    const focused = host.contains(document.activeElement) ? document.activeElement : null
    const nth = focused === null ? -1 : [...host.querySelectorAll('button, input')].indexOf(focused)
    host.innerHTML = html
    const again = /** @type {HTMLElement | undefined} */ ([...host.querySelectorAll('button, input')][nth])
    again?.focus()
  }
  /** @param {string} name */
  const part = name => el('stage').querySelector(`[data-part="${name}"]`)

  /** Draws everything an answer, a message, or the store can change. */
  function draw() {
    const here = step()
    const said = thread(messages, here.id, stepAsks(here, tour))
    const waiting = waitingOf(said).length > 0
    const held = !preview && !stepSettled(here, state, options)
    put(
      el('rail'),
      railHtml(steps, at, preview ? -1 : steps.findIndex(s => !stepSettled(s, state, options)), s =>
        s.kind === 'landmark'
          ? state.seen[s.landmark.id] === s.landmark.title
          : s.kind === 'question'
            ? answerOf(state, s.question).right
            : s.kind === 'decision' && stepSettled(s, state, options)
      )
    )
    put(el('nav'), navHtml(steps, at, held))
    const outdated = doc.prHead !== undefined && doc.prHead !== tour.headSha ? doc.prHead : null
    put(el('notice'), noticeHtml({ trouble, outdated, isOwner: live?.isOwner ?? false }))
    const status = live === null ? '' : watchHtml(watching(), command())

    if (here.kind === 'cover') {
      put(part('mode'), modeHtml(mode()))
      put(part('people'), peopleHtml(signOffs, names, tour.headSha))
    } else if (here.kind === 'question') {
      const landmark = tour.landmarks.find(l => l.id === here.question.landmark)
      put(part('answers'), answersHtml(here.question, state, landmark?.title ?? ''))
    } else if (here.kind === 'plan') {
      put(part('plan'), planListHtml(data, state))
      put(
        part('handoff'),
        handoffHtml(data, {
          state,
          mode: mode(),
          author: author(),
          live: live !== null,
          watching: watching(),
          command: command(),
          said,
          waiting,
        })
      )
    } else if (here.kind === 'decision') {
      const chosen = pickOf(state, here.decision)
      const talks = options.grill && live !== null
      const open = chosen?.pick === 'other' && chosen.change === undefined
      const shared = mode() === 'author' ? null : answerLine(author(), here.decision)
      put(part('options'), optionsHtml(here.decision, chosen, shared))
      part('other-box')?.toggleAttribute('hidden', !open)
      put(part('watch'), talks ? status : '')
      put(part('thread'), threadHtml(said, waiting, watching()))
      put(part('restatement'), restatementHtml(reopened[here.decision.key] ?? openRestatement(said)))
      put(
        part('other-row'),
        otherRowHtml(
          talks,
          said.some(m => m.kind === 'change')
        )
      )
    }

    // The reader's own change is talked through on the decision itself, and the plan's on the plan.
    const talking =
      here.kind === 'plan' || (here.kind === 'decision' && pickOf(state, here.decision)?.pick === 'other')
    const canAsk = live !== null && here.kind !== 'cover' && !talking
    el('ask').hidden = !canAsk
    el('ask').setAttribute('aria-expanded', String(asking))
    el('talk').hidden = !canAsk || !asking
    document.body.classList.toggle('talking', canAsk && asking)
    for (const mic of document.querySelectorAll('.mic')) /** @type {HTMLElement} */ (mic).hidden = !canSpeak()
    put(el('talk-watch'), status)
    put(el('talk-thread'), threadHtml(said, waiting, watching()))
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
    const question = /** @type {HTMLTextAreaElement} */ (el('talk-text'))
    question.value = drafts[`ask-${here.id}`] ?? ''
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
      if (state.seen[landmark.id] !== landmark.title) change(s => void (s.seen[landmark.id] = landmark.title))
    }
    draw()
    el('rail').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }

  /** The step the address names, or the first one still held open before it. */
  function follow() {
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
    follow()
    window.scrollTo(0, 0)
    el('stage').querySelector('h2')?.focus({ preventScroll: true })
  }

  /** @param {number} to */
  function go(to) {
    const next = steps[to]
    if (next === undefined || (to > at && !preview && !stepSettled(step(), state, options))) return
    location.hash = next.id
    arrive()
  }

  /** @param {Message['kind']} kind @param {string} text @param {Element} [near] */
  async function send(kind, text, near = el('stage')) {
    if (live === null) return false
    try {
      await live.send({ place: step().id, asked: stepAsks(step(), tour), kind, text })
    } catch {
      trouble = 'unsaved'
      draw()
      return false
    }
    const bell = await live.ring(
      `On the tour, at “${step().title}”. The message is in the tour's database.`,
      near,
      state.bell
    )
    if (bell !== null && bell !== state.bell) change(s => void (s.bell = bell))
    return true
  }

  /** Sends what a box holds and empties it once it is on its way. @param {Message['kind']} kind @param {string} id @param {string} draft */
  async function sendBox(kind, id, draft) {
    const text = typed(id)
    if (text === '' || !(await send(kind, text))) return
    delete drafts[draft]
    const box = /** @type {HTMLTextAreaElement | null} */ (document.getElementById(id))
    if (box?.value.trim() === text) box.value = ''
  }

  /** @param {import('./model.js').Pick['pick']} side */
  function pick(side) {
    const here = step()
    if (here.kind !== 'decision') return
    const d = here.decision
    const chosen = pickOf(state, d)
    // The change already in the plan opens again to be talked through; any other choice is undone.
    if (chosen?.pick === side && chosen.change === undefined) {
      undo()
      return
    }
    if (side === 'other' && chosen?.change !== undefined) reopened[d.key] = chosen.change
    change(s => void (s.picks[d.key] = { pick: side, asked: askedOf(d) }))
    if (side === 'other') document.getElementById(`other-${d.key}`)?.focus()
  }

  function undo() {
    const here = step()
    if (here.kind === 'decision') change(s => void delete s.picks[here.decision.key])
  }

  /** @param {import('./model.js').Restatement | null} settled */
  function settle(settled) {
    const here = step()
    if (here.kind !== 'decision' || settled === null) return
    const { key: decision } = here.decision
    delete drafts[`other-${decision}`]
    delete reopened[decision]
    change(s => void (s.picks[decision] = { pick: 'other', asked: askedOf(here.decision), change: settled }))
  }

  let confirming = false
  async function confirm() {
    if (confirming) return
    confirming = true
    const now = new Date().toISOString()
    const as = mode()
    const finished = { at: now, headSha: tour.headSha, basis: planBasis(tour, state, as), filed: false }
    if (live !== null) {
      try {
        await live.finish(planDoc(data, state, as, now, author()), signOff(tour, state, as, now))
        finished.filed = await send('finish', '')
      } catch {
        trouble = 'unsaved'
      }
    }
    confirming = false
    change(s => void (s.finished = finished))
  }

  /** @type {Record<string, (target: HTMLElement) => unknown>} */
  const acts = {
    back: () => go(at - 1),
    next: () => go(at + 1),
    pick: t => pick(/** @type {any} */ (t.dataset['pick'])),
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
    ask: () => {
      asking = !asking
      draw()
      if (asking) el('talk-text').focus()
    },
    'close-talk': () => {
      asking = false
      draw()
      el('ask').focus()
    },
    'send-ask': () => sendBox('question', 'talk-text', `ask-${step().id}`),
    say: () => {
      const here = step()
      if (here.kind !== 'decision') return undefined
      delete reopened[here.decision.key]
      return sendBox('change', `other-${here.decision.key}`, `other-${here.decision.key}`)
    },
    enough: () => send('enough', ''),
    'own-words': () => {
      const here = step()
      if (here.kind !== 'decision') return
      const said = thread(messages, here.id, stepAsks(here, tour))
      settle(ownWords(said, typed(`other-${here.decision.key}`), here.decision))
    },
    approve: () => {
      const where = typed('re-where')
        .split('\n')
        .map(w => w.trim())
        .filter(w => w !== '')
      const unchanged = typed('re-same')
      if (typed('re-what') !== '')
        settle({ what: typed('re-what'), where, ...(unchanged === '' ? {} : { unchanged }) })
    },
    confirm,
    apply: () => send('apply', 'Make the changes in the plan.'),
    update: () => send('update', 'Update the tour to the pull request as it is now.', el('notice')),
    copy: async t => {
      const text = el('plan-text')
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
  /** @type {HTMLTextAreaElement | null} */
  let hearing = null
  /** @param {HTMLTextAreaElement} box @param {HTMLElement} mic */
  function speak(box, mic) {
    const dictation = live?.dictation
    if (hearing !== null) {
      dictation.stop()
      return
    }
    hearing = box
    mic.textContent = 'Stop'
    const idle = () => {
      hearing = null
      mic.textContent = 'Speak'
    }
    dictation.start().catch(idle)
    const stops = [
      dictation.onFinal((/** @type {{ text: string }} */ { text }) => {
        // A phrase brings the space that parts it from the one before.
        box.value = `${box.value}${text}`.trimStart()
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }),
      dictation.onState((/** @type {{ state: string }} */ s) => {
        if (s.state !== 'idle') return
        for (const stop of stops) stop()
        idle()
      }),
    ]
  }

  // ---- events
  document.addEventListener('click', event => {
    const target = /** @type {Element} */ (event.target)
    if (target.closest('a[aria-disabled="true"]') !== null) event.preventDefault()
    const acting = /** @type {HTMLElement | null} */ (target.closest('[data-act]'))
    if (acting !== null) acts[acting.dataset['act'] ?? '']?.(acting)
  })
  document.addEventListener('change', event => {
    const target = /** @type {HTMLInputElement} */ (event.target)
    if (target.id === 'mode') change(s => void (s.mode = target.checked ? 'author' : 'reviewer'))
  })
  document.addEventListener('input', event => {
    const { id, value } = /** @type {HTMLTextAreaElement} */ (event.target)
    const here = step()
    if (id.startsWith('note-') && here.kind === 'landmark')
      change(s => void (s.notes[here.landmark.id] = { asked: here.landmark.title, text: value }))
    else if (id === 'talk-text') drafts[`ask-${step().id}`] = value
    else if (id.startsWith('other-')) drafts[id] = value
  })
  document.addEventListener('keydown', event => {
    const target = /** @type {Element} */ (event.target)
    if (event.key === 'Escape' && asking && el('talk').contains(target)) acts['close-talk']?.(el('talk'))
    if (event.metaKey || event.ctrlKey || event.altKey || target.closest('textarea, input, dialog') !== null)
      return
    /** @type {Record<string, () => unknown>} */
    const keys = {
      ArrowRight: () => go(at + 1),
      ArrowLeft: () => go(at - 1),
      k: () => pick('keep'),
      a: () => pick('change'),
      c: () => pick('other'),
      i: () => {
        const code = /** @type {HTMLDetailsElement | null} */ (document.getElementById('code'))
        if (code === null) return
        code.open = !code.open
        if (code.open) code.scrollIntoView({ block: 'start' })
      },
      '/': () => el('ask').hidden || acts['ask']?.(el('ask')),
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
      if (note !== null && note !== document.activeElement && here.kind === 'landmark')
        note.value = noteOf(state, here.landmark)
      if (`#${here.id}` !== (location.hash || '#cover')) follow()
      else draw()
    },
    messages: all => {
      messages = all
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
