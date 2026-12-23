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
  it('goes on with the button and the arrow keys, holds at an open decision, and marks what was read', async () => {
    await open()
    await press('next')
    expect(location.hash).toBe('#landmark-before')
    await key('ArrowRight')
    await key('ArrowRight')
    await key('ArrowLeft')
    expect(location.hash).toBe('#landmark-world')
    await goTo('#decision-sum-over-product')
    await key('ArrowRight')
    expect(location.hash).toBe('#decision-sum-over-product')
    await key('k')
    await key('ArrowRight')
    expect(location.hash).toBe('#decision-export-b')
    await settle(450)
    expect(Object.keys(saved('state').seen)).toEqual(['before', 'world', 'sum'])
  })

  it('takes an address past an open decision back to that decision', async () => {
    await open()
    await goTo('#plan')
    expect(location.hash).toBe('#decision-sum-over-product')
    expect($('#stage').dataset.kind).toBe('decision')
    // A link to a closed step does nothing.
    $('#rail a[href="#plan"]').click()
    await settle()
    expect(location.hash).toBe('#decision-sum-over-product')
    await goTo('#no-such-step')
    expect($('#stage').dataset.kind).toBe('cover')
  })

  it('opens where the reader was, once their saved answers say they got there', async () => {
    const picks = { [first.key]: { pick: 'keep', asked: askedOf(first) } }
    await open({ hash: '#decision-export-b', docs: { [`${MINE}/state`]: { picks } }, slowMs: 60 })
    expect($('#stage').dataset.kind).toBe('decision')
    expect(text()).toContain('Sum over product?')
    expect(location.hash).toBe('#decision-export-b')
    await settle(100)
    expect($('#stage h2').textContent).toBe('Export b?')
  })

  it('leads on from a step it fell back to while the address still names a later one', async () => {
    await open({ hash: '#decision-export-b', runtime: false })
    await key('k')
    await press('next')
    expect($('#stage h2').textContent).toBe('Export b?')
  })

  it('opens every step for the screenshots', async () => {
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
  it('chooses, undoes, and chooses again, and saves only the last', async () => {
    await open({ hash: '#decision-sum-over-product' })
    await press('pick', '[data-pick="change"]')
    await press('undo')
    expect($('[data-act="pick"][aria-pressed="true"]')).toBeNull()
    await key('a')
    await key('a')
    expect($('[data-act="pick"][aria-pressed="true"]')).toBeNull()
    await key('k')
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
    expect($('#talk-text').value).toBe('kept over a reload')
    type('#note-sum', 'why a sum?')
    await settle(450)
    expect(saved('state').notes).toEqual({ sum: { asked: 'Sum, not product', text: 'why a sum?' } })
    store().write(`${MINE}/state`, {
      ...saved('state'),
      notes: { sum: { asked: 'Sum, not product', text: 'from my phone' } },
    })
    await settle()
    expect($('#note-sum').value).toBe('from my phone')
    type('#talk-text', 'half a question')
    expect(page.drafts).toMatchObject({ 'ask-landmark-sum': 'half a question' })
  })

  it('lets the reader say on the cover which part they take', async () => {
    await open()
    expect($('#mode').checked).toBe(true)
    $('#mode').checked = false
    $('#mode').dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    expect(text()).toContain('Your answers stay yours')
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
    await press('send-ask')
    expect(sent()).toEqual([])
    type('#talk-text', 'Why not a product?')
    await press('send-ask')
    expect(sent()).toMatchObject([
      {
        place: 'landmark-sum',
        role: 'reader',
        kind: 'question',
        status: 'waiting',
        text: 'Why not a product?',
      },
    ])
    expect($('#talk-text').value).toBe('')
    expect(store().comments).toHaveLength(1)
    expect(store().comments[0]?.text).not.toContain('Why not a product?')
    expect($('#talk-thread').textContent).toContain('It waits until your Claude is watching')
    store().write(`${MINE}/watch`, { state: 'watching', at: new Date().toISOString(), every: 5 })
    await settle()
    expect($('#talk-thread').textContent).toContain('Claude is reading the code')
    await claudeSays({ text: 'The spec says **sum**.' })
    expect($('#talk-thread strong').textContent).toBe('sum')
    // The same thread rings the next time, and closing gives the button the focus back.
    type('#talk-text', 'Where?')
    await press('send-ask')
    expect(new Set(store().comments.map(c => c.threadId)).size).toBe(1)
    await key('Escape', $('#talk-text'))
    expect($('#talk').hidden).toBe(true)
    await press('ask')
    await press('ask')
    expect($('#talk').hidden).toBe(true)
  })

  it('takes a session that missed two looks as gone', async () => {
    const old = new Date(Date.now() - 13 * 60_000).toISOString()
    await open({
      hash: '#landmark-sum',
      docs: { [`${MINE}/watch`]: { state: 'watching', at: old, every: 5 } },
    })
    expect($('#talk-watch').textContent).toContain('No Claude is watching yet')
    store().write(`${MINE}/watch`, { state: 'watching', at: old, every: 30 })
    await settle()
    expect($('#talk-watch').textContent).toContain('is watching this tour')
    store().write(`${MINE}/watch`, { state: 'away', at: new Date().toISOString(), every: 5 })
    await settle()
    expect($('#talk-watch').textContent).toContain('/pr-tour 42')
  })

  it("gives a teammate the tour's address to run, since their clone may not know it", async () => {
    const url = 'https://claude.ai/artifact/abc'
    await open({
      hash: '#landmark-sum',
      isOwner: false,
      canSend: 'writers_only',
      docs: { 'live/tour': { url } },
    })
    expect($('#talk-watch').textContent).toContain(`/pr-tour ${url}`)
    await press('ask')
    type('#talk-text', 'Why?')
    await press('send-ask')
    // They cannot ring, so the message waits for their session to look.
    expect(sent()).toHaveLength(1)
    expect(store().comments).toEqual([])
  })

  it('talks a change through, and puts in the plan what the reader approved as they edited it', async () => {
    await open({ hash: '#decision-sum-over-product' })
    await key('c')
    expect(document.activeElement?.id).toBe('other-sum-over-product')
    type('#other-sum-over-product', 'a product')
    await press('say')
    await claudeSays({ text: 'For which callers?' })
    expect($('[data-act="say"]').textContent).toBe('Send')
    await press('enough')
    await claudeSays({ text: 'I have enough.', change })
    expect(
      sent()
        .filter(m => m.role === 'reader')
        .map(m => m.kind)
    ).toEqual(['change', 'enough'])
    $('#re-what').value = ''
    await press('approve')
    expect($('#re-what')).not.toBeNull()
    $('#re-what').value = 'Multiply both'
    $('#re-same').value = ''
    await press('approve')
    expect($('[data-pick="other"]').textContent).toContain('Multiply both')
    expect($('[data-part="other-box"]').hidden).toBe(true)
    // Choosing it again opens the conversation where it was, with the change as they approved it.
    await key('c')
    await goTo('#landmark-sum')
    await goTo('#decision-sum-over-product')
    expect($('#re-what').value).toBe('Multiply both')
    expect($('[data-part="other-box"]').hidden).toBe(false)
    expect($('[data-part="thread"]').textContent).toContain('For which callers?')
    $('#re-same').value = 'the import'
    await press('approve')
    await settle(450)
    expect(saved('state').picks[first.key].change).toEqual({ ...change, what: 'Multiply both' })
    // Writing again sets it aside, for Claude to restate.
    await key('c')
    type('#other-sum-over-product', 'on second thought')
    await press('say')
    expect($('#re-what')).toBeNull()
  })

  it("takes the reader's words as they are when the project turned the talk off, or they would rather", async () => {
    await open({ hash: '#decision-sum-over-product', options: { grill: false } })
    await key('c')
    expect($('[data-act="say"]')).toBeNull()
    await press('own-words')
    expect($('[data-part="other-box"]').hidden).toBe(false)
    type('#other-sum-over-product', 'a product')
    await press('own-words')
    expect($('[data-pick="other"]').textContent).toContain('a product')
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
    expect($('[data-act="pick"][aria-pressed="true"]')).toBeNull()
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
    const write = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    await press('copy')
    expect(write).toHaveBeenCalledWith(expect.stringContaining('# Re-implement PR #42'))
    expect($('[data-act="copy"]').textContent).toBe('Copied')
    // Without a clipboard the text is shown and selected.
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('no')) } })
    await press('copy')
    expect($('#plan-text').closest('details').open).toBe(true)
    vi.unstubAllGlobals()
  })

  it('lets a Contributor finish: the rules open every path the page writes', async () => {
    await open({ hash: '#plan', isOwner: false, docs: { [`${MINE}/state`]: { picks: kept } } })
    await press('confirm')
    expect(text()).toContain('Confirmed.')
    expect(saved('plan')).toMatchObject({ mode: 'reviewer', changes: [{ key: 'export-b' }] })
    expect(store().docs.get(`record/${READER}`)).not.toHaveProperty('picks')
  })

  it('hands each plan over once, on this commit and on the next', async () => {
    await open({ hash: '#plan', docs: { [`${MINE}/state`]: { picks: kept } } })
    await press('confirm')
    await press('apply')
    expect($('[data-act="apply"]')).toBeNull()
    // Another answer makes another plan, which can be carried out too.
    await goTo('#decision-sum-over-product')
    await key('a')
    await goTo('#plan')
    await press('confirm')
    await press('apply')
    // So does the tour of the commit that carried it out: same artifact, same reader's part.
    await settle(450)
    const docs = Object.fromEntries(store().docs)
    leave()
    const next = syntheticTour({ headSha: 'e'.repeat(40), decisions: [first, second] })
    await open({ hash: '#plan', docs, data: { tour: next } })
    expect(text()).not.toContain('Make the changes in the plan.')
    await press('confirm')
    await press('apply')
    expect(sent().filter(m => m.kind === 'apply')).toHaveLength(3)
  })

  it('confirms with no session and no database, and still gives the plan', async () => {
    await open({ hash: '#decision-sum-over-product', runtime: false, options: { ownChange: false } })
    expect($('#notice').textContent).toContain('Nothing is saved here')
    await key('k')
    await goTo('#decision-export-b')
    await key('k')
    await goTo('#plan')
    await press('confirm')
    expect($('#plan-text').textContent).toContain('# Review of PR #42')
    expect($('#ask').hidden).toBe(true)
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
    await press('ask')
    type('#talk-text', 'Why?')
    await press('send-ask')
    expect($('#talk-text').value).toBe('Why?')
    await key('k')
    await goTo('#plan')
    await press('confirm')
    expect($('#notice').textContent).toContain('could not be saved')
    expect(text()).not.toContain('Confirmed.')
    // They have the text to copy, and may try again; nothing claims it was sent.
    expect($('#plan-text').textContent).toContain('# Review of PR #42')
    expect($('[data-act="confirm"]')).not.toBeNull()
    expect(store().docs.has(`record/${READER}`)).toBe(false)
  })

  it('offers its owner an update once the pull request moved', async () => {
    await open({ docs: { 'live/tour': { prHead: 'f'.repeat(40) } } })
    expect($('#notice').textContent).toContain('moved to fffffff')
    await press('update')
    expect(sent()).toMatchObject([{ kind: 'update' }])
  })
})

describe('speaking', () => {
  it('adds what claude.ai heard to the box whose button was pressed', async () => {
    /** @type {Record<string, (event: any) => void>} */
    const hears = {}
    const dictation = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      onFinal: (/** @type {any} */ f) =>
        ((hears['final'] = f), () => undefined),
      onState: (/** @type {any} */ f) =>
        ((hears['state'] = f), () => undefined),
    }
    await open({ hash: '#landmark-sum', dictation })
    const mic = $('.mic[data-for="note-sum"]')
    expect(mic.hidden).toBe(false)
    mic.click()
    expect(mic.textContent).toBe('Stop')
    hears['state']?.({ state: 'listening' })
    hears['final']?.({ text: ' why' })
    hears['final']?.({ text: ' a sum' })
    expect($('#note-sum').value).toBe('why a sum')
    mic.click()
    expect(dictation.stop).toHaveBeenCalled()
    hears['state']?.({ state: 'idle' })
    expect(mic.textContent).toBe('Speak')
    dictation.start.mockRejectedValueOnce({ code: 'not_granted' })
    mic.click()
    await settle()
    expect(mic.textContent).toBe('Speak')
  })

  it('offers no button where the project or the browser has none', async () => {
    await open({ hash: '#landmark-sum' })
    expect($('.mic[data-for="note-sum"]').hidden).toBe(true)
  })
})
