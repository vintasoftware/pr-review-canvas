// @vitest-environment happy-dom
// @ts-check
// The page over the stand-in runtime: what it saves, what it sends, and what it does when the
// artifact's database is slow, refuses, or is not there. The browser specs cover how it looks.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { installRuntime, READER } from '../../src/testing/artifact-runtime.js'
import { syntheticTour } from '../../src/testing/synthetic-tour.js'
import { TOUR_DB_RULES } from '../../src/tour/page.js'
import { askedOf } from './model.js'
import { startTour } from './tour.js'

const SHELL = readFileSync(path.join(import.meta.dirname, 'index.html'), 'utf8')
const BODY = SHELL.slice(SHELL.indexOf('<body>') + 6, SHELL.indexOf('<script type="module">'))
const MINE = `data/users/${READER}`
const change = { what: 'Multiply them', where: ['src/app.ts:4'], unchanged: 'the import' }

const base = syntheticTour()
const [first] = /** @type {[import('./model.js').Decision]} */ (base.decisions)
const second = { ...first, key: 'export-b', title: 'Export b?' }

/** @param {string} selector @returns {any} */
const $ = selector => document.querySelector(selector)
const text = () => $('body').textContent.replace(/\s+/g, ' ')
const settle = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))
/** @param {string} act @param {string} [more] */
const press = async (act, more = '') => {
  $(`[data-act="${act}"]${more}`).click()
  await settle()
}
/** @param {string} name @param {Element} [on] */
const key = async (name, on = document.body) => {
  on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  await settle()
}
/** @param {string} selector @param {string} value */
const type = (selector, value) => {
  $(selector).value = value
  $(selector).dispatchEvent(new Event('input', { bubbles: true }))
}
/** @param {'keep' | 'change' | 'other'} side the answer's radio, pressed */
const choose = async side => {
  $(`input[value="${side}"]`).click()
  await settle()
}
const chosen = () => $('input[name="pick"]:checked')?.value
/** The width of the window, for the page's own media queries. @param {number} px */
const windowOf = px => {
  const lists = /** @type {Array<() => void>} */ ([])
  let width = px
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    const [, bound, at] = /\((min|max)-width: (\d+)px\)/.exec(query) ?? []
    return /** @type {any} */ ({
      get matches() {
        return bound === 'min' ? width >= Number(at) : bound === 'max' ? width <= Number(at) : coarse
      },
      addEventListener: (/** @type {string} */ _name, /** @type {() => void} */ run) => lists.push(run),
    })
  })
  return (/** @type {number} */ next) => {
    width = next
    for (const run of lists) run()
  }
}
/** Whether the pointer is a finger. */
let coarse = false
/** @param {string} hash */
const goTo = async hash => {
  location.hash = hash
  await settle()
}
const store = () => window.artifactStore
/** @param {string} name @returns {any} */
const saved = name => store().docs.get(`${MINE}/${name}`)
/** @returns {any[]} */
const sent = () =>
  [...store().docs.entries()]
    .filter(([p]) => p.startsWith(`${MINE}/talk/m/`))
    .map(([p, d]) => ({ ...d, id: p.split('/').at(-1) }))
/** The session takes the newest message, as the skill says to before it acts on it. */
const claudeTakes = async () => {
  const { id, ...message } = sent().at(-1)
  store().write(`${MINE}/talk/m/${id}`, { ...message, status: 'reading' })
  await settle()
}
/** @param {Record<string, unknown>} said */
const claudeSays = async said => {
  const asked = sent().at(-1)
  store().write(`${MINE}/talk/m/r${sent().length}`, {
    place: asked.place,
    role: 'claude',
    kind: 'answer',
    text: 'Yes.',
    at: new Date().toISOString(),
    replyTo: asked.id,
    ...said,
  })
  await settle()
}

/** What a page left behind, listeners and timers, undone before the next test's page. @type {Array<() => void>} */
let undo = []

/**
 * @param {Partial<import('../../src/testing/artifact-runtime.js').RuntimeOptions> & { options?: object, data?: object, hash?: string, start?: object }} [opts]
 */
async function open({ options = {}, data = {}, hash = '', start = {}, ...runtime } = {}) {
  document.body.innerHTML = BODY
  location.hash = hash
  await settle(5)
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation(
      (/** @type {string} */ name, /** @type {any} */ listener, /** @type {any} */ o) => {
        add(name, listener, o)
        undo.push(() => target.removeEventListener(name, listener, o))
      }
    )
  }
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(/** @type {any} */ (0))
  const later = globalThis.setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation((/** @type {any} */ run, ms, ...args) => {
    const timer = later(run, ms, ...args)
    undo.push(() => clearTimeout(timer))
    return timer
  })
  Reflect.deleteProperty(window, 'claude')
  if (runtime.runtime !== false) {
    installRuntime({
      rules: TOUR_DB_RULES,
      runtime: true,
      isOwner: true,
      canSend: 'available',
      docs: {},
      readOnly: false,
      slowMs: 0,
      ...runtime,
      uid: READER,
    })
  }
  const page = startTour(
    {
      tour: syntheticTour({ decisions: [first, second] }),
      key: '42',
      options: { finalQuiz: 'on', grill: true, dictation: true, ownChange: true, ...options },
      blobBase: null,
      canvas: null,
      ...data,
    },
    { kit: 'k{}', runtime: 'void 0' },
    start
  )
  await page.ready
  await settle()
  return page
}

beforeEach(() => {
  undo = []
  coarse = false
  localStorage.clear()
  window.scrollTo = () => undefined
  Element.prototype.scrollIntoView = () => undefined
})
/** Closes the page, so another can open in its place. */
function leave() {
  for (const off of undo) off()
  undo = []
  vi.restoreAllMocks()
}
afterEach(() => {
  leave()
  vi.useRealTimers()
})

describe('moving through the tour', () => {
  it('goes on with the button and the arrow keys, past an open decision too, and marks what was read', async () => {
    await open()
    await press('next')
    expect(location.hash).toBe('#landmark-before')
    await key('ArrowRight')
    await key('ArrowRight')
    await key('ArrowLeft')
    expect(location.hash).toBe('#landmark-world')
    await goTo('#decision-sum-over-product')
    await key('ArrowRight')
    expect(location.hash).toBe('#decision-export-b')
    await settle(450)
    expect(Object.keys(saved('state').seen)).toEqual(['before', 'world'])
  })

  it('marks a landmark as viewed on the way on, or by hand, and never on the way back', async () => {
    const box = () => $('#viewed')
    const marks = () =>
      ['before', 'world', 'sum'].map(id => $(`#steps a[href="#landmark-${id}"]`).dataset.mark)
    const tick = async () => {
      box().click()
      await settle()
    }
    await open({ hash: '#landmark-world' })
    expect(box().checked).toBe(false)
    await key('ArrowLeft')
    await goTo('#landmark-sum')
    expect(marks()).toEqual(['open', 'open', 'open'])
    await goTo('#landmark-before')
    await press('next')
    expect(marks()).toEqual(['done', 'open', 'open'])
    await press('back')
    expect(box().checked).toBe(true)
    // Taken off by hand, it stays off when the reader goes on.
    await tick()
    await press('next')
    expect(marks()).toEqual(['open', 'open', 'open'])
    await tick()
    expect(marks()).toEqual(['open', 'done', 'open'])
    await settle(450)
    expect(Object.keys(saved('state').seen)).toEqual(['world'])
  })

  it('takes the decisions in any order, and the plan once all are answered', async () => {
    await open({ hash: '#plan' })
    expect($('[data-part="plan"]').textContent).toContain('To answer')
    expect($('[data-act="confirm"]')).toBeNull()
    await goTo('#decision-export-b')
    await key('k')
    await goTo('#plan')
    $('[data-part="plan"] a').click()
    await settle()
    expect(location.hash).toBe('#decision-sum-over-product')
    await key('k')
    await goTo('#plan')
    expect($('[data-act="confirm"]').textContent).toBe('Finish tour')
    await goTo('#no-such-step')
    expect($('#stage').dataset.kind).toBe('cover')
  })

  it('says nothing about saving in the screenshots', async () => {
    await open({ hash: '#plan', runtime: false, start: { preview: true } })
    expect($('#stage').dataset.kind).toBe('plan')
    expect($('#notice').textContent).toBe('')
  })

  it('lists its keys, leaves the ones typed in a box alone, and passes over the rest', async () => {
    await open({ hash: '#landmark-world' })
    HTMLDialogElement.prototype.showModal = vi.fn()
    HTMLDialogElement.prototype.close = vi.fn()
    await key('?')
    expect($('#help').textContent).toContain('something else')
    await press('close-help')
    expect(HTMLDialogElement.prototype.close).toHaveBeenCalled()
    await key('ArrowRight', $('#note-world'))
    await key('z')
    expect(location.hash).toBe('#landmark-world')
    await key('i')
    expect($('#code').open).toBe(true)
    await key('i')
    expect($('#code').open).toBe(false)
    await press('code', '[data-view="raw"]')
    expect($('[data-view="raw"]').getAttribute('aria-pressed')).toBe('true')
    expect($('[data-code]').textContent).not.toContain('The import first')
    await press('code', '[data-view="literate"]')
    expect($('[data-code]').textContent).toContain('The import first')
    await goTo('#landmark-before')
    await key('i')
    await key('k')
    expect($('#code')).toBeNull()
  })
})

describe('scenes', () => {
  it('run in a frame with no origin; a micro-world takes input, a scene does not', async () => {
    const landmarks = base.landmarks.map(l =>
      l.id === 'world' ? { ...l, micro: '<button>add</button>' } : l
    )
    await open({ hash: '#landmark-world', data: { tour: { ...base, landmarks } } })
    const [scene, micro] = document.querySelectorAll('iframe')
    expect(scene?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(scene?.hasAttribute('inert')).toBe(true)
    expect(micro?.hasAttribute('inert')).toBe(false)
    expect(scene?.srcdoc).toContain("default-src 'none'")
    expect(scene?.srcdoc).toContain('data-theme="auto"')
    // A frame says how tall it is; anything else on the window is not listened to.
    const say = (/** @type {unknown} */ data, /** @type {any} */ source) =>
      window.dispatchEvent(Object.assign(new Event('message'), { data, source }))
    say({ scene: 'size', height: 412.3 }, scene?.contentWindow)
    expect(scene?.style.height).toBe('413px')
    say({ scene: 'size', height: 99 }, window)
    say({ scene: 'other' }, scene?.contentWindow)
    say(null, scene?.contentWindow)
    expect(scene?.style.height).toBe('413px')
    const told = vi.spyOn(/** @type {Window} */ (scene?.contentWindow), 'postMessage')
    document.documentElement.dataset['theme'] = 'dark'
    await settle()
    expect(told).toHaveBeenCalledWith({ scene: 'theme', theme: 'dark' }, '*')
    delete document.documentElement.dataset['theme']
  })
})

describe('answering', () => {
  it('chooses, clears, and chooses again, and saves only the last', async () => {
    await open({ hash: '#decision-sum-over-product' })
    await choose('change')
    expect(chosen()).toBe('change')
    await press('undo')
    expect(chosen()).toBeUndefined()
    await key('c')
    await key('c')
    expect(chosen()).toBe('change')
    await choose('keep')
    // With the focus still on the answer, going on leaves it as it is.
    await key('ArrowRight', $('input[value="keep"]'))
    expect(location.hash).toBe('#decision-export-b')
    await settle(450)
    expect(saved('state').picks).toEqual({ [first.key]: { pick: 'keep', asked: askedOf(first) } })
  })

  it('keeps what was answered before the saved answers came, on top of them', async () => {
    const quiz = { 'q-run': { asked: 'What does run() return now?', chosen: [1] } }
    await open({ hash: '#decision-sum-over-product', docs: { [`${MINE}/state`]: { quiz } }, slowMs: 80 })
    await key('k')
    await settle(600)
    expect(saved('state')).toMatchObject({ quiz, picks: { [first.key]: { pick: 'keep' } } })
  })

  it('takes a question until it is right, and never saves it to the sign-off', async () => {
    await open({ hash: '#question-q-run', data: { tour: { ...base, decisions: [] } } })
    await press('answer', '[data-option="0"]')
    expect(text()).toContain('Not that one')
    await press('answer', '[data-option="1"]')
    expect(text()).toContain('Right. The sum replaces')
    expect($('[data-option="2"]').disabled).toBe(true)
  })

  it('keeps a note with its landmark, and shows one saved on another device', async () => {
    const page = await open({
      hash: '#landmark-sum',
      start: { drafts: { 'ask-landmark-sum': 'kept over a reload' } },
    })
    expect($('#message').value).toBe('kept over a reload')
    type('#note-sum', 'why a sum?')
    await settle(450)
    expect(saved('state').notes).toEqual({ sum: { asked: 'Sum, not product', text: 'why a sum?' } })
    store().write(`${MINE}/state`, {
      ...saved('state'),
      notes: { sum: { asked: 'Sum, not product', text: 'from my phone' } },
    })
    await settle()
    expect($('#note-sum').value).toBe('from my phone')
    type('#message', 'half a question')
    expect(page.drafts).toMatchObject({ 'ask-landmark-sum': 'half a question' })
  })

  it('lets the reader say on the cover which part they take', async () => {
    await open()
    expect($('#mode').checked).toBe(true)
    $('#mode').checked = false
    $('#mode').dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    expect(text()).toContain('Only you see your answers')
    $('#mode').checked = true
    $('#mode').dispatchEvent(new Event('change', { bubbles: true }))
    await settle(450)
    expect(saved('state').mode).toBe('author')
  })
})

describe('talking to Claude', () => {
  it('asks about the step on screen, rings for the session, and draws its answer there', async () => {
    await open({ hash: '#landmark-sum' })
    await key('/')
    expect(document.activeElement?.id).toBe('message')
    await press('send')
    expect(sent()).toEqual([])
    type('#message', 'Why not a product?')
    await press('send')
    expect(sent()).toMatchObject([
      {
        place: 'landmark-sum',
        role: 'reader',
        kind: 'question',
        status: 'waiting',
        text: 'Why not a product?',
      },
    ])
    expect($('#message').value).toBe('')
    // No session of the reader's would get a comment, and claude.ai's own Claude would answer it.
    expect(store().comments).toEqual([])
    expect($('#waiting').textContent).toContain('Claude answers once it is watching')
    const watch = { state: 'watching', at: new Date().toISOString(), every: 5 }
    store().write(`${MINE}/watch`, watch)
    await settle()
    expect($('#waiting').textContent).toContain('the next time it checks')
    store().write(`${MINE}/watch`, { ...watch, wakes: true })
    await settle()
    expect($('#waiting').textContent).toContain('takes it in a moment')
    expect($('#queue').textContent).toContain('Why not a product?')
    await claudeTakes()
    expect($('#waiting').textContent).toContain('Claude is reading the code')
    expect($('#queue').textContent).toBe('')
    expect($('#said').textContent).toContain('Why not a product?')
    await claudeSays({ text: 'The spec says **sum**.' })
    expect($('#said strong').textContent).toBe('sum')
    expect($('#waiting').textContent).toBe('')
    // The same thread rings each time, and closing gives the button the focus back.
    for (const more of ['Where?', 'Since when?']) {
      type('#message', more)
      await press('send')
    }
    expect(store().comments).toHaveLength(2)
    expect(store().comments[0]?.text).not.toContain('Where?')
    expect(new Set(store().comments.map(c => c.threadId)).size).toBe(1)
    store().write(`${MINE}/watch`, watch)
    await settle()
    type('#message', 'And a sum of what?')
    await press('send')
    expect(sent()).toHaveLength(5)
    expect(store().comments).toHaveLength(2)
    await key('Escape', $('#message'))
    expect($('#chat').hidden).toBe(true)
    expect(document.activeElement?.id).toBe('ask')
    await press('chat')
    await press('chat')
    expect($('#chat').hidden).toBe(true)
  })

  it('takes a message back while it waits: to the box to be edited, or away', async () => {
    await open({ hash: '#landmark-sum' })
    for (const words of ['One?', 'Two?']) {
      type('#message', words)
      await press('send')
    }
    expect(
      [...document.querySelectorAll('#queue .turn')].map(t => t.querySelector('p')?.textContent)
    ).toEqual(['One?', 'Two?'])
    type('#message', 'and more')
    $('#queue [data-edit]').click()
    await settle()
    expect($('#message').value).toBe('One?\nand more')
    expect(document.activeElement).toBe($('#message'))
    expect(sent().map(m => m.text)).toEqual(['Two?'])
    // Sent again it is a message of its own, after the one that waited behind it.
    await press('send')
    expect(sent().map(m => m.text)).toEqual(['Two?', 'One?\nand more'])
    $('#queue .queued button:not([data-edit])').click()
    await settle()
    expect(sent().map(m => m.text)).toEqual(['One?\nand more'])
    expect($('#message').value).toBe('')
    await claudeTakes()
    expect($('[data-act="take-back"]')).toBeNull()
  })

  it('keeps a message it could not take back, and says so', async () => {
    await open({ hash: '#landmark-sum' })
    type('#message', 'One?')
    await press('send')
    store().hold = Promise.reject(new Error('unavailable'))
    store().hold?.catch(() => undefined)
    $('#queue [data-edit]').click()
    await settle()
    expect($('#message').value).toBe('')
    expect($('#queue').textContent).toContain('One?')
    expect($('#chat-watch').textContent).toContain('could not be saved')
  })

  it('lets the long lines of one block of code run on', async () => {
    const long = `${'x'.repeat(50)}`
    await open({ hash: '#landmark-sum' })
    type('#message', 'How?')
    await press('send')
    await claudeSays({ text: `\`\`\`\n${long}\n\`\`\`` })
    expect($('.wrap').getAttribute('aria-pressed')).toBe('true')
    await press('wrap')
    expect($('.wrap').getAttribute('aria-pressed')).toBe('false')
    expect($('.block').classList.contains('runs-on')).toBe(true)
  })

  it('copies the code of an answer, or selects it where there is no clipboard', async () => {
    const write = vi.fn(async (/** @type {string} */ _text) => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    await open({ hash: '#landmark-sum' })
    type('#message', 'How?')
    await press('send')
    await claudeSays({ text: 'So:\n```ts\nsum(\n  a < b\n)\n```' })
    const copy = $('#said [data-act="copy"]')
    copy.click()
    await settle()
    expect(write).toHaveBeenCalledWith('sum(\n  a < b\n)')
    expect(copy.title).toBe('Copied')
    write.mockRejectedValue(new Error('no clipboard'))
    copy.click()
    await settle()
    expect(getSelection()?.toString()).toContain('a < b')
    vi.unstubAllGlobals()
  })

  it('gives the message that lets the page wake the session, to a reader whose comments can', async () => {
    const url = 'https://claude.ai/artifact/9Yf3Yu8gcqNS'
    const watch = { state: 'watching', at: new Date().toISOString(), every: 5, wakes: false }
    const docs = {
      'live/tour': { headSha: base.headSha, prHead: base.headSha, url },
      [`${MINE}/watch`]: watch,
    }
    const write = vi.fn(async (/** @type {string} */ _text) => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    await open({ docs })
    const faster = $('#chat-watch [data-act="copy"]')
    faster.click()
    await settle()
    expect(write).toHaveBeenCalledWith(`Watch this tour with pr-tour: ${url}`)
    expect(faster.textContent).toContain('Paste it in Claude Code')
    leave()
    write.mockRejectedValue(new Error('no clipboard'))
    await open({ docs })
    $('#chat-watch [data-act="copy"]').click()
    await settle()
    expect($('#chat-watch code').hidden).toBe(false)
    leave()
    // A Contributor's comments wake nobody, so the message would change nothing.
    await open({ docs, isOwner: false, canSend: 'no_access' })
    expect($('#chat-watch').textContent).toContain('from time to time')
    expect($('#chat-watch [data-act="copy"]')).toBeNull()
    vi.unstubAllGlobals()
  })

  it('takes a session that missed two looks as gone', async () => {
    const old = new Date(Date.now() - 13 * 60_000).toISOString()
    await open({
      hash: '#landmark-sum',
      docs: { [`${MINE}/watch`]: { state: 'watching', at: old, every: 5 } },
    })
    expect($('#chat-watch').textContent).toContain('No Claude is watching')
    store().write(`${MINE}/watch`, { state: 'watching', at: old, every: 30 })
    await settle()
    expect($('#chat-watch').textContent).toContain('checks this tour from time to time')
    store().write(`${MINE}/watch`, { state: 'away', at: new Date().toISOString(), every: 5 })
    await settle()
    expect($('#chat-watch').textContent).toContain('/pr-tour 42')
  })

  it("gives a teammate the tour's address to run, since their clone may not know it", async () => {
    const url = 'https://claude.ai/artifact/abc'
    await open({
      hash: '#landmark-sum',
      isOwner: false,
      canSend: 'writers_only',
      docs: { 'live/tour': { url } },
    })
    expect($('#chat-watch').textContent).toContain(`Watch this tour with pr-tour: ${url}`)
    await press('chat')
    type('#message', 'Why?')
    await press('send')
    // They cannot ring, so the message waits for their session to look.
    expect(sent()).toHaveLength(1)
    expect(store().comments).toEqual([])
  })

  it('talks a change through, and puts in the plan what the reader approved as they edited it', async () => {
    await open({ hash: '#decision-sum-over-product' })
    await key('s')
    expect(document.activeElement?.id).toBe('other-sum-over-product')
    type('#other-sum-over-product', 'a product')
    await press('say')
    // The talk goes on in AI Chat, and the decision says where it stands.
    expect($('#chat').hidden).toBe(false)
    expect($('[data-part="words"]').hidden).toBe(true)
    expect($('[data-part="talk"]').textContent).toContain('reading your message')
    await claudeSays({ text: 'For which callers?' })
    expect($('[data-part="talk"]').textContent).toContain('your turn')
    type('#message', 'all of them')
    await key('Enter', $('#message'))
    await press('enough')
    await claudeSays({ text: 'I have enough.', change })
    expect($('[data-act="enough"]').hidden).toBe(true)
    expect($('[data-part="talk"]').textContent).toContain('Claude proposed a change')
    await press('close-chat')
    await press('open-chat')
    expect(
      sent()
        .filter(m => m.role === 'reader')
        .map(m => m.kind)
    ).toEqual(['change', 'change', 'enough'])
    $('#re-what').value = ''
    await press('approve')
    expect($('#chat').hidden).toBe(false)
    expect($('#re-what')).not.toBeNull()
    $('#re-what').value = 'Multiply both'
    $('#re-same').value = ''
    await press('approve')
    expect($('[data-part="options"]').textContent).toContain('Multiply both')
    expect($('[data-part="other"]').hidden).toBe(true)
    // What was settled is in view, and the way on has the focus.
    expect($('#chat').hidden).toBe(true)
    expect(document.activeElement?.getAttribute('data-act')).toBe('next')
    // It can be edited on the decision, as they approved it, and the plan keeps it meanwhile.
    await press('revise')
    await settle(450)
    expect(saved('state').picks[first.key].change).toMatchObject({ what: 'Multiply both' })
    await goTo('#landmark-sum')
    await goTo('#decision-sum-over-product')
    expect($('[data-part="proposal"] #re-what').value).toBe('Multiply both')
    expect($('[data-part="other"]').hidden).toBe(false)
    expect($('#said').textContent).toContain('For which callers?')
    $('#re-same').value = 'the import'
    await press('approve')
    await settle(450)
    expect(saved('state').picks[first.key].change).toEqual({ ...change, what: 'Multiply both' })
    // Writing again sets it aside, for Claude to restate.
    await key('s')
    type('#message', 'on second thought')
    await press('send')
    expect(
      sent()
        .filter(m => m.role === 'reader')
        .at(-1).kind
    ).toBe('change')
    expect($('#re-what')).toBeNull()
    await claudeSays({ text: 'Like this.', change: { ...change, what: 'Multiply none' } })
    expect($('#re-what').value).toBe('Multiply none')
    // Another side takes the place of all that.
    await choose('keep')
    expect($('#re-what')).toBeNull()
    expect(chosen()).toBe('keep')
  })

  it("takes the reader's words as they are when the project turned the talk off, or they would rather", async () => {
    await open({ hash: '#decision-sum-over-product', options: { grill: false } })
    await key('s')
    expect($('[data-act="say"]')).toBeNull()
    await press('own-words')
    expect($('[data-part="other"]').hidden).toBe(false)
    type('#other-sum-over-product', 'a product')
    await press('own-words')
    expect($('[data-part="options"]').textContent).toContain('a product')
    // A message on that decision is a question: nobody talks changes through here.
    await press('revise')
    await press('chat')
    type('#message', 'What else calls it?')
    await press('send')
    expect(sent()).toMatchObject([{ kind: 'question' }])
  })

  it('shows a reviewer what the author decided, and picks nothing for them', async () => {
    const record = (/** @type {string} */ at, /** @type {string} */ pick, headSha = base.headSha) => ({
      headSha,
      mode: 'author',
      at,
      picks: { [first.key]: { pick, asked: askedOf(first) } },
    })
    const docs = {
      'record/u_ana': record('2026-01-02T00:00:00Z', 'keep'),
      'record/u_ghost': record('2026-01-01T00:00:00Z', 'change'),
      'record/u_old': record('2026-01-03T00:00:00Z', 'change', 'c'.repeat(40)),
    }
    await open({ isOwner: false, docs })
    expect($('[data-part="people"]').textContent).toContain('Name of u_ana, as the author')
    expect($('[data-part="people"]').textContent).toContain('Someone, as the author')
    await goTo('#decision-sum-over-product')
    expect(text()).toContain('For reference: Name of u_ana, as the author, kept it.')
    expect(chosen()).toBeUndefined()
  })

  it('draws a sign-off that comes while the names cannot be read, and keeps the names it has', async () => {
    const record = { headSha: base.headSha, mode: 'reviewer', at: '2026-01-02T00:00:00Z' }
    await open({ docs: { 'record/u_ana': record } })
    const user = await /** @type {any} */ (window).claude.use('user')
    vi.spyOn(user, 'profiles').mockRejectedValue(new Error('offline'))
    store().write('record/u_ben', record)
    await settle()
    expect($('[data-part="people"]').textContent).toContain('Name of u_ana, as a reviewer')
    expect($('[data-part="people"]').textContent).toContain('Someone, as a reviewer')
  })
})

describe('AI Chat', () => {
  const answered = {
    [`${MINE}/talk/m/q`]: {
      place: 'landmark-sum',
      asked: 'Sum, not product',
      role: 'reader',
      kind: 'question',
      status: 'done',
      text: 'Why?',
      at: '2026-01-01T00:00:00Z',
    },
    [`${MINE}/talk/m/r`]: {
      place: 'landmark-sum',
      role: 'claude',
      kind: 'answer',
      text: 'Because.',
      at: '2026-01-01T00:01:00Z',
      replyTo: 'q',
    },
  }

  it('stands beside the tour in a wide window, until the reader closes it there', async () => {
    const resize = windowOf(1440)
    await open()
    expect($('#chat').hidden).toBe(false)
    expect($('#ask').hidden).toBe(true)
    await press('close-chat')
    expect($('#ask').hidden).toBe(false)
    // In a narrower window it floats over the step, so it opens for a question and is not kept.
    resize(1100)
    expect($('#chat').hidden).toBe(true)
    await press('chat')
    expect($('#chat').getAttribute('role')).toBe('complementary')
    await key('Escape')
    expect($('#chat').hidden).toBe(true)
    leave()
    windowOf(1440)
    await open()
    expect($('#chat').hidden).toBe(true)
  })

  it('covers a phone, where nothing behind it can be reached', async () => {
    windowOf(390)
    coarse = true
    await open({ hash: '#landmark-sum' })
    await press('chat')
    expect($('#chat').getAttribute('role')).toBe('dialog')
    expect($('#page').hasAttribute('inert')).toBe(true)
    // No keyboard comes up over the conversation, and Enter is a new line there.
    expect(document.activeElement).toBe($('#chat h2'))
    type('#message', 'Why?')
    await key('Enter', $('#message'))
    expect(sent()).toEqual([])
    await press('close-chat')
    expect($('#page').hasAttribute('inert')).toBe(false)
  })

  it('keeps what was written while a message was on its way, and the change it was about', async () => {
    const settled = { [first.key]: { pick: 'other', asked: askedOf(first), change } }
    await open({ hash: '#decision-sum-over-product', docs: { [`${MINE}/state`]: { picks: settled } } })
    await press('revise')
    await press('chat')
    await settle(450)
    type('#message', 'on second thought')
    /** @type {(reason: Error) => void} */
    let refuse = () => undefined
    store().hold = new Promise((_, reject) => (refuse = reject))
    await press('send')
    expect($('#message').value).toBe('')
    type('#message', 'and another thing')
    refuse(new Error('unavailable'))
    await settle()
    expect($('#message').value).toBe('on second thought\nand another thing')
    expect($('#chat-watch').textContent).toContain('could not be saved')
    expect($('[data-part="proposal"] #re-what').value).toBe('Multiply them')
    // Sent again, it goes, and the chat is back to saying who reads it.
    store().hold = undefined
    await press('send')
    expect(sent()).toHaveLength(1)
    expect($('#chat-watch').textContent).toContain('No Claude is watching')
  })

  it('files the plan under the plan, wherever the reader went since', async () => {
    const picks = Object.fromEntries([first, second].map(d => [d.key, { pick: 'change', asked: askedOf(d) }]))
    const watch = { state: 'watching', at: new Date().toISOString(), every: 5, wakes: true }
    await open({ hash: '#plan', docs: { [`${MINE}/state`]: { picks }, [`${MINE}/watch`]: watch } })
    $('[data-act="confirm"]').click()
    await goTo('#landmark-sum')
    await settle()
    expect(sent()).toMatchObject([{ kind: 'finish', place: 'plan' }])
    expect(store().comments[0]?.text).toContain('The plan')
  })

  it('leaves an answer to a question about the plan as new, when only the filing is on screen', async () => {
    const picks = Object.fromEntries([first, second].map(d => [d.key, { pick: 'change', asked: askedOf(d) }]))
    await open({ hash: '#plan', docs: { [`${MINE}/state`]: { picks } } })
    await press('chat')
    type('#message', 'Who applies it?')
    await press('send')
    await press('close-chat')
    const asked = sent().at(-1)
    await press('confirm')
    await claudeSays({ text: 'Filed.' })
    await claudeSays({ text: 'You do.', replyTo: asked.id })
    expect($('.merge').textContent).toContain('Filed.')
    expect($('#ask-new').textContent).toBe('1 new')
    await press('chat')
    expect($('#ask-new').hidden).toBe(true)
  })

  it('says it is connecting until the database answers, and keeps what was written', async () => {
    windowOf(1440)
    const ready = open({ hash: '#landmark-sum', slowUse: 60 })
    await settle(40)
    expect($('#chat-watch').textContent).toBe('Connecting…')
    type('#message', 'Why?')
    await key('Enter', $('#message'))
    expect($('#message').value).toBe('Why?')
    await ready
    await settle(60)
    await key('Enter', $('#message'))
    expect(sent()).toHaveLength(1)
  })

  it('sends with Enter, but not a new line or a word still being composed', async () => {
    await open({ hash: '#landmark-sum' })
    await press('chat')
    type('#message', 'Why?')
    for (const how of [{ shiftKey: true }, { isComposing: true }]) {
      $('#message').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...how }))
      await settle()
      expect(sent()).toEqual([])
    }
    await key('Enter', $('#message'))
    expect(sent()).toMatchObject([{ kind: 'question', text: 'Why?' }])
  })

  it('marks an answer nobody read, on the step and on the button, until it is on screen', async () => {
    await open({ docs: answered })
    expect($('#ask-new').textContent).toBe('1 new')
    expect($('#steps a[href="#landmark-sum"]').textContent).toContain('new answer')
    await press('chat')
    await press('pop', '#thread')
    expect($('#threads').textContent).toContain('new answer')
    // Choosing a conversation goes to its step.
    $('#threads a').click()
    location.hash = '#landmark-sum'
    await settle()
    expect($('#thread').getAttribute('aria-expanded')).toBe('false')
    expect($('#said').textContent).toContain('Because.')
    expect($('#ask-new').hidden).toBe(true)
    await settle(450)
    expect(saved('state').heard).toEqual(['r'])
    expect($('#threads').textContent).toContain('2 messages')
  })

  it('reads out what is added to a conversation, and not the whole of another one', async () => {
    await open({ hash: '#landmark-sum', docs: answered })
    await press('chat')
    expect($('#said').getAttribute('aria-live')).toBe('off')
    type('#message', 'Sure?')
    await press('send')
    await claudeSays({ text: 'Quite.' })
    expect($('#said').getAttribute('aria-live')).toBe('polite')
    expect($('#said').textContent).toBe('YouWhy?ClaudeBecause.YouSure?ClaudeQuite.')
    await goTo('#landmark-world')
    expect($('#said').getAttribute('aria-live')).toBe('off')
  })

  it('opens one list at a time, and closes it with Escape or a press outside', async () => {
    await open({ hash: '#landmark-sum' })
    await press('chat')
    await press('pop', '#where')
    await press('pop', '#thread')
    expect($('#where').getAttribute('aria-expanded')).toBe('false')
    await key('Escape')
    expect($('#thread').getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe($('#thread'))
    expect($('#chat').hidden).toBe(false)
    await press('pop', '#where')
    $('#stage h2').click()
    expect($('#where').getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the same where the browser keeps nothing', async () => {
    windowOf(1440)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refused')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refused')
    })
    await open()
    await press('close-chat')
    expect($('#chat').hidden).toBe(true)
  })
})

describe('finishing', () => {
  const kept = {
    [first.key]: { pick: 'keep', asked: askedOf(first) },
    [second.key]: { pick: 'change', asked: askedOf(second) },
  }

  it("writes the author's plan and sign-off, tells the session, and hands the changes to it", async () => {
    await open({ hash: '#plan', docs: { [`${MINE}/state`]: { picks: kept } } })
    await press('confirm')
    expect(saved('plan')).toMatchObject({ mode: 'author', kept: 1, changes: [{ key: 'export-b' }] })
    expect(store().docs.get(`record/${READER}`)).toMatchObject({ mode: 'author', picks: kept })
    expect(sent()).toMatchObject([{ kind: 'finish', place: 'plan' }])
    await press('apply')
    expect(sent().at(-1)).toMatchObject({ kind: 'apply' })
    expect($('[data-act="apply"]')).toBeNull()
    const copy = async (/** @type {string} */ from) => {
      $(`${from} [data-act="copy"]`).click()
      await settle()
    }
    const write = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    await copy('.row')
    expect(write).toHaveBeenLastCalledWith(expect.stringContaining('# Re-implement PR #42'))
    expect($('.row [data-act="copy"]').textContent).toBe('Copied')
    // Beside the command to run, it copies the command.
    await copy('.watch')
    expect(write).toHaveBeenLastCalledWith('/pr-tour 42')
    // Without a clipboard the text is shown and selected.
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('no')) } })
    await copy('.row')
    expect($('#plan-text').closest('details').open).toBe(true)
    vi.unstubAllGlobals()
  })

  it('gives a reader whose save is refused the plan to copy, and no button to try again', async () => {
    // The store answers `invalid_argument` to each write of a reader who may only read.
    const docs = { [`${MINE}/state`]: { picks: kept } }
    await open({ hash: '#plan', isOwner: false, readOnly: true, docs })
    // Nothing was written yet, so the page learns it from the first press.
    await press('confirm')
    await settle(450)
    expect(text()).toContain('You can only view this tour, so your plan is not saved here.')
    expect($('[data-act="confirm"]')).toBeNull()
    expect(text()).not.toContain('Try again')
    expect($('[data-part="handoff"] a').href).toContain('/pull/42')
    expect($('#plan-text').textContent).toContain('Export b?')
    expect(store().docs.has(`record/${READER}`)).toBe(false)
    expect(sent()).toEqual([])
  })

  it('lets a Contributor finish: the rules open every path the page writes', async () => {
    await open({ hash: '#plan', isOwner: false, docs: { [`${MINE}/state`]: { picks: kept } } })
    await press('confirm')
    expect(text()).toContain('Confirmed.')
    expect(saved('plan')).toMatchObject({ mode: 'reviewer', changes: [{ key: 'export-b' }] })
    expect(store().docs.get(`record/${READER}`)).not.toHaveProperty('picks')
  })

  it('keeps a plan confirmed over a reload, with what came of it', async () => {
    const picks = { ...kept, [first.key]: { pick: 'other', asked: askedOf(first), change } }
    await open({ hash: '#plan', docs: { [`${MINE}/state`]: { picks } } })
    await press('confirm')
    await press('apply')
    await claudeSays({ text: 'Both are made.' })
    await settle(450)
    const docs = Object.fromEntries(store().docs)
    leave()
    await open({ hash: '#plan', docs })
    expect(text()).toContain('Confirmed.')
    expect(text()).toContain('Both are made.')
    expect($('[data-act="apply"]')).toBeNull()
  })

  it('shows on the updated tour what the reader asked for and what Claude answered', async () => {
    await open({ docs: { 'live/tour': { headSha: base.headSha, prHead: 'e'.repeat(40) } } })
    await press('update')
    await settle(450)
    const docs = Object.fromEntries(store().docs)
    leave()
    await open({ docs, data: { tour: syntheticTour({ headSha: 'e'.repeat(40) }) } })
    await claudeSays({ text: 'The tour is up to date.' })
    expect($('#ask-new').textContent).toBe('1 new')
    await press('chat')
    expect($('#said').textContent).toContain('The tour is up to date.')
    // What was read is noted once, however often the page opens.
    await settle(450)
    const read = Object.fromEntries(store().docs)
    leave()
    await open({ docs: read, slowMs: 30, data: { tour: syntheticTour({ headSha: 'e'.repeat(40) }) } })
    await press('chat')
    await settle(500)
    expect(saved('state').heard).toHaveLength(1)
  })

  it('hands each plan over once, on this commit and on the next', async () => {
    await open({ hash: '#plan', docs: { [`${MINE}/state`]: { picks: kept } } })
    await press('confirm')
    await press('apply')
    expect($('[data-act="apply"]')).toBeNull()
    // Another answer makes another plan, which can be carried out too.
    await goTo('#decision-sum-over-product')
    await key('c')
    await goTo('#plan')
    await press('confirm')
    await press('apply')
    // So does the tour of the commit that carried it out: same artifact, same reader's part.
    await settle(450)
    const docs = Object.fromEntries(store().docs)
    leave()
    const next = syntheticTour({ headSha: 'e'.repeat(40), decisions: [first, second] })
    await open({ hash: '#plan', docs, data: { tour: next } })
    expect($('.merge').textContent).not.toContain('Make the changes in the plan.')
    await press('confirm')
    await press('apply')
    expect(sent().filter(m => m.kind === 'apply')).toHaveLength(3)
  })

  it('confirms with no session and no database, and still gives the plan', async () => {
    await open({ hash: '#decision-sum-over-product', runtime: false, options: { ownChange: false } })
    expect($('#notice').textContent).toContain('Nothing is saved here')
    await key('k')
    await goTo('#decision-export-b')
    await key('c')
    await goTo('#plan')
    await press('confirm')
    expect($('#plan-text').textContent).toContain('# Review of PR #42')
    expect($('#ask').hidden).toBe(true)
  })

  it('tells Claude nothing when everything is kept, unless a plan it filed is to be taken back', async () => {
    const all = Object.fromEntries([first, second].map(d => [d.key, { pick: 'keep', asked: askedOf(d) }]))
    // The tour of an earlier commit had a plan. This one starts over.
    const old = {
      place: 'plan',
      role: 'reader',
      kind: 'finish',
      text: '',
      at: '2026-01-01',
      status: 'done',
      headSha: 'c'.repeat(40),
    }
    const docs = { [`${MINE}/state`]: { picks: all }, [`${MINE}/talk/m/old`]: old }
    await open({ hash: '#plan', isOwner: false, docs })
    await press('confirm')
    expect(text()).toContain('Finished.')
    expect(text()).not.toContain('filing')
    expect(store().docs.get(`record/${READER}`)).toMatchObject({ mode: 'reviewer' })
    expect(sent().filter(m => m.headSha !== old.headSha)).toEqual([])
    await goTo('#decision-export-b')
    await key('c')
    await goTo('#plan')
    await press('confirm')
    await goTo('#decision-export-b')
    await key('k')
    await goTo('#plan')
    await press('confirm')
    expect(sent().filter(m => m.headSha !== old.headSha)).toHaveLength(2)
    expect(saved('plan')).toMatchObject({ changes: [] })
  })
})

describe('when the database does not go along', () => {
  it('says so to a reader who may only read, and lets them go on', async () => {
    await open({ hash: '#decision-sum-over-product', isOwner: false, readOnly: true })
    await key('k')
    await settle(450)
    expect($('#notice').textContent).toContain('ask its owner to make you a Contributor')
    await key('ArrowRight')
    expect(location.hash).toBe('#decision-export-b')
    await press('chat')
    type('#message', 'Why?')
    await press('send')
    expect($('#chat-watch').textContent).toContain('ask its owner to make you a Contributor')
    // What could not be sent is back in its box, on the step it is about and on no other.
    expect($('#message').value).toBe('Why?')
    await goTo('#decision-sum-over-product')
    expect($('#message').value).toBe('')
    await goTo('#decision-export-b')
    expect($('#message').value).toBe('Why?')
    await key('c')
    await goTo('#plan')
    expect(text()).not.toContain('Confirmed.')
    // They have the text to copy, and nothing to press that would be refused; nothing claims it was sent.
    expect($('#plan-text').textContent).toContain('# Review of PR #42')
    expect($('[data-act="confirm"]')).toBeNull()
    expect(store().docs.has(`record/${READER}`)).toBe(false)
  })

  it('offers its owner an update once the pull request moved', async () => {
    await open({ docs: { 'live/tour': { headSha: base.headSha, prHead: 'f'.repeat(40) } } })
    expect($('#notice').textContent).toContain('The latest is fffffff')
    await press('update')
    expect(sent()).toMatchObject([{ kind: 'update' }])
  })

  it('hides that notice once dismissed, until the pull request moves again', async () => {
    const at = (/** @type {string} */ c) => ({
      docs: { 'live/tour': { headSha: base.headSha, prHead: c.repeat(40) } },
    })
    await open(at('f'))
    await press('dismiss')
    expect($('#notice').textContent).toBe('')
    leave()
    await open(at('f'))
    expect($('#notice').textContent).toBe('')
    leave()
    await open(at('e'))
    expect($('#notice').textContent).toContain('The latest is eeeeeee')
  })

  it('says nothing of a move while the store still speaks of the tour before an update', async () => {
    const before = 'd'.repeat(40)
    await open({ docs: { 'live/tour': { headSha: before, prHead: before } } })
    expect($('#notice').textContent).toBe('')
  })
})

describe('speaking', () => {
  const say = (/** @type {'partial' | 'final' | 'state'} */ kind, /** @type {string} */ words) =>
    store().say(kind, words)
  const note = () => $('#note-sum')
  const mic = () => $('.mic[data-for="note-sum"]')

  it('writes the words as they are heard, and corrects them in place', async () => {
    await open({ hash: '#landmark-sum', dictation: true })
    expect(mic().hidden).toBe(false)
    mic().click()
    expect(mic().title).toBe('Stop')
    say('state', 'listening')
    say('partial', 'why')
    say('partial', 'why some')
    expect(note().value).toBe('why some')
    say('partial', '')
    say('final', 'why a sum')
    expect(note().value).toBe('why a sum')
    say('partial', 'and')
    expect(note().value).toBe('why a sum and')
    say('final', ', and of what')
    expect(note().value).toBe('why a sum, and of what')
    // Saved as they settle, and the saved copy does not take the words being said.
    say('partial', 'of')
    await settle(450)
    expect(saved('state').notes['sum'].text).toBe('why a sum, and of what')
    expect(note().value).toBe('why a sum, and of what of')
    mic().click()
    say('state', 'finishing')
    expect(mic().title).toBe('Stop')
    say('final', ' of what?')
    say('state', 'idle')
    expect(mic().title).toBe('Speak')
    expect(note().value).toBe('why a sum, and of what of what?')
  })

  it('goes on after typed words, and leaves the caret and what is typed meanwhile', async () => {
    await open({ hash: '#landmark-sum', dictation: true })
    type('#note-sum', 'Typed')
    note().setSelectionRange(2, 2)
    mic().click()
    say('partial', 'then sad')
    expect(note().value).toBe('Typed then sad')
    expect(note().selectionStart).toBe(2)
    note().value += '\nMore'
    say('final', 'then said')
    expect(note().value).toBe('Typed then said\nMore')
    say('final', ' at the end')
    expect(note().value).toBe('Typed then said\nMore at the end')
  })

  it('keeps a phrase that never settled', async () => {
    await open({ hash: '#landmark-sum', dictation: true })
    mic().click()
    say('partial', 'cut short')
    say('state', 'idle')
    await settle(450)
    expect(saved('state').notes['sum'].text).toBe('cut short')
  })

  it('sends what is in the box, and adds nothing to it after', async () => {
    await open({ hash: '#landmark-sum', dictation: true })
    $('.mic[data-for="message"]').click()
    say('partial', 'Why a sum')
    await press('send')
    expect(sent()).toMatchObject([{ text: 'Why a sum' }])
    say('final', 'Why a sum?')
    expect($('#message').value).toBe('')
    // Leaving a step keeps the words on it.
    $('.mic[data-for="message"]').click()
    say('partial', 'And')
    await goTo('#landmark-before')
    say('final', 'And then?')
    expect($('#message').value).toBe('')
    await goTo('#landmark-sum')
    expect($('#message').value).toBe('And')
  })

  it('says so when the reader does not let it listen', async () => {
    await open({ hash: '#landmark-sum', dictation: true })
    Object.assign(store(), { deaf: true })
    mic().click()
    await settle()
    expect(mic().title).toBe('Speak')
  })

  it('offers no button where the project or the browser has none', async () => {
    await open({ hash: '#landmark-sum' })
    expect($('.mic[data-for="note-sum"]').hidden).toBe(true)
  })
})
