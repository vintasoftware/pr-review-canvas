// @vitest-environment node
// @ts-check
import { TourPlanSchema } from '../../src/contract/tour.js'
import { syntheticTour } from '../../src/testing/synthetic-tour.js'
import {
  answerLine,
  answerOf,
  askedOf,
  authorPrompt,
  blockedBy,
  buildSteps,
  freshState,
  modeOf,
  openRestatement,
  outcomeOf,
  ownWords,
  pickOf,
  planBasis,
  planDoc,
  planOf,
  progressOf,
  readState,
  noteOf,
  reviewSuggestion,
  signOff,
  stepAsks,
  thread,
  threadState,
  viewedAs,
  waitingOf,
} from './model.js'

/** @param {Partial<import('./model.js').TourData['options']>} [options] @param {object} [over] @returns {import('./model.js').TourData} */
const dataOf = (options = {}, over = {}) => ({
  tour: syntheticTour(over),
  key: '42',
  options: { finalQuiz: 'on', grill: true, dictation: true, ownChange: true, ...options },
  blobBase: null,
})
const data = dataOf()
const [decision] = /** @type {[import('./model.js').Decision]} */ (data.tour.decisions)
const [question] = /** @type {[import('./model.js').QuizQuestion]} */ (data.tour.quiz)
/** @param {string} id */
const landmark = id =>
  /** @type {import('./model.js').Landmark} */ (data.tour.landmarks.find(l => l.id === id))
/** @param {string} id @param {string} text */
const note = (id, text) => ({ asked: landmark(id).title, text })
const change = { what: 'Multiply them', where: ['src/app.ts:4'], unchanged: 'the import' }

/** @param {import('./model.js').Pick['pick']} pick @param {object} [more] @returns {import('./model.js').ReaderState} */
const picked = (pick, more = {}) => ({
  ...freshState(),
  picks: { [decision.key]: { pick, asked: askedOf(decision), ...more } },
})
/** @param {Partial<import('./model.js').Message>} m @returns {import('./model.js').Message} */
const message = m => ({
  id: 'm1',
  place: 'plan',
  asked: 'now',
  role: 'reader',
  kind: 'question',
  text: 't',
  at: '2026-01-01T00:00:00Z',
  ...m,
})

describe('the steps', () => {
  const ids = (/** @type {import('./model.js').TourData} */ d) => buildSteps(d).map(s => s.id)

  it('go from the cover through landmarks, decisions, and questions to the plan', () => {
    expect(ids(data)).toEqual([
      'cover',
      'landmark-before',
      'landmark-world',
      'landmark-sum',
      'landmark-respect',
      'decision-sum-over-product',
      'question-q-run',
      'plan',
    ])
    expect(ids(dataOf({ finalQuiz: 'off' }))).not.toContain('question-q-run')
  })

  it('stop at a decision until it is settled, and at a question only when the quiz is required', () => {
    const steps = buildSteps(data)
    const plan = steps.length - 1
    expect(blockedBy(steps, plan, freshState(), data.options)).toBe(5)
    expect(blockedBy(steps, 5, freshState(), data.options)).toBe(-1)
    expect(blockedBy(steps, plan, picked('other'), data.options)).toBe(5)
    expect(blockedBy(steps, plan, picked('other', { change }), data.options)).toBe(-1)
    expect(blockedBy(steps, plan, picked('keep'), data.options)).toBe(-1)
    const required = dataOf({ finalQuiz: 'required' }).options
    expect(blockedBy(steps, plan, picked('keep'), required)).toBe(6)
    const answered = { ...picked('keep'), quiz: { 'q-run': { asked: question.question, chosen: [0, 1] } } }
    expect(blockedBy(steps, plan, answered, required)).toBe(-1)
  })
})

describe('how far the reader is', () => {
  const [cover, , , sum, , step, asked, plan] = /** @type {import('./model.js').Step[]} */ (buildSteps(data))
  /** @param {any} s @param {object} [state] */
  const at = (s, state = {}) => progressOf(s, { ...freshState(), ...state }, data.tour)

  it('is done where a step was read, settled, answered right, or confirmed on this commit', () => {
    expect([cover, sum, step, asked, plan].map(s => at(s))).toEqual(Array(5).fill('open'))
    expect(at(sum, { seen: { sum: viewedAs(landmark('sum')) } })).toBe('done')
    // An update that rewrote it gives the reader something they have not read.
    expect(at(sum, { seen: { sum: viewedAs({ ...landmark('sum'), body: ['New.'] }) } })).toBe('open')
    expect(at(step, picked('keep'))).toBe('done')
    expect(at(step, picked('other'))).toBe('open')
    const quiz = (/** @type {number[]} */ chosen) => ({
      quiz: { 'q-run': { asked: question.question, chosen } },
    })
    expect(at(asked, quiz([0]))).toBe('wrong')
    expect(at(asked, quiz([0, 1]))).toBe('done')
    const finished = { at: '', basis: '', headSha: data.tour.headSha }
    expect(at(plan, { finished })).toBe('done')
    expect(at(plan, { finished: { ...finished, headSha: 'c'.repeat(40) } })).toBe('open')
  })
})

describe('what the reader saved', () => {
  it('fills what an older page did not save, and leaves the saved document alone', () => {
    const saved = Object.freeze({ seen: Object.freeze({ sum: 'Sum' }) })
    const state = readState(saved)
    state.seen['sum'] = 'changed'
    expect(state).toEqual({ ...freshState(), seen: { sum: 'changed' } })
    expect(saved.seen.sum).toBe('Sum')
    expect(readState(undefined)).toEqual(freshState())
  })

  it('drops an answer to a decision or a question that was rewritten under its key', () => {
    const state = { ...picked('keep'), quiz: { 'q-run': { asked: question.question, chosen: [1] } } }
    expect(pickOf(state, decision)?.pick).toBe('keep')
    expect(pickOf(state, { ...decision, title: 'Another question?' })).toBeUndefined()
    expect(pickOf(state, { ...decision, anchor: { path: 'src/b.ts', line: 1 } })).toBeUndefined()
    // A line that moved in the same file is the same decision.
    expect(pickOf(state, { ...decision, anchor: { ...decision.anchor, line: 99 } })?.pick).toBe('keep')
    expect(answerOf(state, question)).toEqual({ chosen: [1], right: true })
    expect(answerOf(state, { ...question, question: 'What now?' })).toEqual({ chosen: [], right: false })
  })

  it('leaves a note with the landmark it was written on, not with the next one of that id', () => {
    const state = { ...freshState(), notes: { sum: note('sum', 'why?') } }
    expect(noteOf(state, landmark('sum'))).toBe('why?')
    expect(noteOf(state, { ...landmark('sum'), title: 'Another idea' })).toBe('')
  })

  it('starts the owner of their own change as the author, until they say otherwise', () => {
    expect(modeOf(freshState(), data.options, true)).toBe('author')
    expect(modeOf(freshState(), data.options, false)).toBe('reviewer')
    expect(modeOf(freshState(), dataOf({ ownChange: false }).options, true)).toBe('reviewer')
    expect(modeOf({ ...freshState(), mode: 'reviewer' }, data.options, true)).toBe('reviewer')
  })
})

describe('the conversation', () => {
  it('puts each answer after its question, whatever the clocks say, and keeps to one step of one tour', () => {
    const all = [
      message({ id: 'b', at: '2026-01-01T00:02:00Z' }),
      message({ id: 'a', at: '2026-01-01T00:01:00Z' }),
      message({ id: 'to-a', role: 'claude', replyTo: 'a', at: '2025-12-31T23:59:00Z' }),
      message({ id: 'x', place: 'cover' }),
      message({ id: 'before', asked: 'an earlier commit' }),
      message({ id: 'to-before', role: 'claude', replyTo: 'before' }),
    ]
    expect(thread(all, 'plan', 'now').map(m => m.id)).toEqual(['a', 'to-a', 'b'])
  })

  it('ties a step to what it asks, and the cover and the plan to nothing, since every tour has them', () => {
    const asks = Object.fromEntries(buildSteps(data).map(s => [s.id, stepAsks(s)]))
    expect(asks).toMatchObject({
      cover: '',
      'landmark-sum': landmark('sum').title,
      'decision-sum-over-product': askedOf(decision),
      'question-q-run': question.question,
      plan: '',
    })
  })

  it('gives a confirmed plan only what was asked of it since, and the answers to that', () => {
    const at = '2026-01-02T00:00:00Z'
    const said = [
      message({ id: 'old', kind: 'finish' }),
      message({ id: 'to-old', role: 'claude', kind: 'answer', replyTo: 'old', at: '2026-01-03T00:00:00Z' }),
      message({ id: 'new', kind: 'finish', at }),
      message({ id: 'to-new', role: 'claude', kind: 'answer', replyTo: 'new', at }),
      message({ id: 'why', at }),
      message({ id: 'do', kind: 'apply', at }),
    ]
    expect(outcomeOf(said, { at, headSha: '', basis: '' }).map(m => m.id)).toEqual(['new', 'to-new', 'do'])
    expect(outcomeOf(said, undefined)).toEqual([])
  })

  it('sums up a step: how much was said, whether an answer is due, and which one is unread', () => {
    const [cover] = /** @type {[import('./model.js').Step]} */ (buildSteps(data))
    const about = { place: 'cover', asked: '' }
    const all = [message({ id: 'a', status: 'waiting', ...about })]
    const state = (/** @type {string[]} */ heard = []) =>
      threadState(all, cover, data.tour, { ...freshState(), heard })
    expect(threadState([], cover, data.tour, freshState())).toBeNull()
    expect(state()).toEqual({ count: 1, waiting: true, unread: false })
    all.push(message({ id: 'r', role: 'claude', replyTo: 'a', ...about }))
    expect(state()).toEqual({ count: 2, waiting: false, unread: true })
    expect(state(['r'])).toMatchObject({ unread: false })
    // An answer that comes late to an earlier question is new too, though a later one was read.
    all.push(message({ id: 'b', at: '2026-01-02T00:00:00Z', ...about }))
    all.push(message({ id: 'to-b', role: 'claude', replyTo: 'b', ...about }))
    expect(state(['to-b'])).toMatchObject({ unread: true })
  })

  it('counts a question as waiting until something answers it', () => {
    const asked = message({ id: 'a', status: 'waiting' })
    expect(waitingOf([asked])).toEqual([asked])
    expect(waitingOf([asked, message({ id: 'r', role: 'claude', replyTo: 'a' })])).toEqual([])
    expect(waitingOf([message({ status: 'done' })])).toEqual([])
  })

  it('offers a restatement only while it is the last word', () => {
    const said = [message({ id: 'a' }), message({ id: 'r', role: 'claude', change })]
    expect(openRestatement(said)).toEqual(change)
    expect(openRestatement([...said, message({ id: 'b' })])).toBeUndefined()
    expect(openRestatement([message({ role: 'claude' })])).toBeUndefined()
    expect(openRestatement([])).toBeUndefined()
  })

  it("takes the reader's own words for the change, with what they had not sent", () => {
    const said = [message({ kind: 'change', text: 'a product' }), message({ kind: 'enough', text: '' })]
    expect(ownWords(said, ' and a test ', decision)).toEqual({
      what: 'a product\nand a test',
      where: ['src/app.ts:4'],
    })
    expect(ownWords([], '  ', decision)).toBeNull()
  })
})

describe('the plan', () => {
  it('sorts the answers into kept and changed, and takes the notes that say something', () => {
    expect(planOf(data.tour, freshState())).toEqual({ kept: [], changes: [], notes: [] })
    expect(planOf(data.tour, picked('keep')).kept).toEqual([decision])
    expect(planOf(data.tour, picked('other')).changes).toEqual([])
    expect(planOf(data.tour, picked('change')).changes[0]?.change).toEqual({
      what: 'Product. It grows faster.',
      where: ['src/app.ts:4'],
    })
    const notes = { ...freshState(), notes: { sum: note('sum', ' why? '), world: note('world', '  ') } }
    expect(planOf(data.tour, notes).notes.map(n => n.text)).toEqual(['why?'])
  })

  it('writes the author a prompt that carries the changes out and keeps the rest closed', () => {
    const text = authorPrompt(data, {
      ...picked('other', { change }),
      notes: { sum: note('sum', 'check the docs') },
    })
    expect(text).toMatch(/^# Re-implement PR #42 as the tour settled it\n/)
    expect(text).toContain('## What a change must respect\nA later change adds to the sum')
    expect(text).toContain(
      '1. Sum over product?\n   What: Multiply them\n   Where: src/app.ts:4\n   Stays the same: the import'
    )
    expect(text).toContain('- On "Sum, not product": check the docs')
    expect(text).toContain('- none')
    expect(text).toContain('## Then\n- Run the project checks.\n- Run /pr-tour 42 again')
    const guided = authorPrompt(dataOf({}, { guide: 'docs/pr-tour.md' }), picked('change'))
    expect(guided).toContain('as the guide (docs/pr-tour.md, "The agent may run") names them')
  })

  it('writes a prompt that changes nothing when every decision is kept', () => {
    const local = dataOf(
      {},
      { pr: { ...data.tour.pr, number: null }, guide: 'docs/pr-tour.md', landmarks: [] }
    )
    const text = authorPrompt({ ...local, key: 'branch' }, picked('keep'))
    expect(text).toMatch(/^# Keep “feat: add b” as the tour settled it\n/)
    expect(text).toContain('- sum-over-product: Sum (src/app.ts:4)')
    for (const absent of ['Changes to make', 'Notes', 'Intent', 'What a change must respect', 'Then']) {
      expect(text).not.toContain(`## ${absent}`)
    }
    expect(text).not.toContain('Run ')
  })

  it("writes a reviewer a suggestion with the author's answers beside theirs, and nothing of the quiz", () => {
    const author = { name: 'Ana', picks: picked('keep').picks }
    const text = reviewSuggestion(data, picked('change'), author)
    expect(text).toMatch(/^# Review of PR #42 from its tour\n/)
    expect(text).toContain('- Sum over product? Change (Ana, as the author, kept it).\n  What: Product.')
    expect(text).toContain('- 1 change requested above.')
    expect(text).not.toContain(question.question)
    const local = dataOf({}, { pr: { ...data.tour.pr, number: null } })
    const kept = reviewSuggestion({ ...local, key: 'branch' }, picked('keep'), null)
    expect(kept).toMatch(/^# Review of “feat: add b” from its tour/)
    expect(kept).toContain('- Sum over product? Keep: Sum.')
    expect(kept).toContain('the verdict is yours')
  })

  it('says what the author answered, and who that is', () => {
    const said = (/** @type {import('./model.js').Pick['pick']} */ pick, more = {}) =>
      answerLine({ name: 'Ana', picks: picked(pick, more).picks }, decision)
    expect(answerLine(null, decision)).toBeNull()
    expect(answerLine({ name: 'Ana', picks: {} }, decision)).toBeNull()
    expect(said('keep')).toBe('Ana, as the author, kept it')
    expect(said('change')).toBe('Ana, as the author, asked for the alternative')
    expect(said('other', { change })).toBe('Ana, as the author, asked for something else: Multiply them')
    expect(said('other')).toBe('Ana, as the author, asked for something else: ')
  })

  it('is one the CLI files, in either mode', () => {
    const at = '2026-09-10T13:00:00.000Z'
    const reviewer = planDoc(data, picked('other', { change }), 'reviewer', at, null)
    expect(TourPlanSchema.parse(reviewer)).toEqual(reviewer)
    expect(reviewer.changes).toEqual([
      {
        key: 'sum-over-product',
        path: 'src/app.ts',
        line: 4,
        comment:
          '**Change requested in the tour:** Sum over product?\n\nWhat: Multiply them\n\nWhere: src/app.ts:4\n\nStays the same: the import',
      },
    ])
    const author = planDoc(data, picked('keep'), 'author', at, null)
    expect(TourPlanSchema.parse(author)).toMatchObject({ mode: 'author', kept: 1, changes: [] })
  })

  it('knows when an answer changed after it was confirmed', () => {
    const before = planBasis(data.tour, picked('keep'), 'author')
    expect(planBasis(data.tour, { ...picked('keep'), seen: { sum: 'x' } }, 'author')).toBe(before)
    expect(planBasis(data.tour, picked('change'), 'author')).not.toBe(before)
    expect(planBasis(data.tour, { ...picked('keep'), notes: { sum: note('sum', 'x') } }, 'author')).not.toBe(
      before
    )
    expect(planBasis(data.tour, picked('keep'), 'reviewer')).not.toBe(before)
  })

  it("signs off with the author's settled answers, and with none of a reviewer's", () => {
    const at = '2026-09-10T13:00:00.000Z'
    const author = signOff(data.tour, picked('keep'), 'author', at)
    expect(author).toEqual({
      headSha: data.tour.headSha,
      mode: 'author',
      at,
      picks: picked('keep').picks,
    })
    expect(signOff(data.tour, picked('other'), 'author', at).picks).toEqual({})
    expect(signOff(data.tour, picked('keep'), 'reviewer', at)).not.toHaveProperty('picks')
  })
})
