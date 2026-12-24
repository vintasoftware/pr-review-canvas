// @vitest-environment node
// @ts-check
import { syntheticTour } from '../../src/testing/synthetic-tour.js'
import { askedOf, buildSteps, freshState, planBasis } from './model.js'
import {
  chatStatusHtml,
  chunkHtml,
  codeHtml,
  handoffHtml,
  headerHtml,
  modeHtml,
  navHtml,
  noticeHtml,
  optionsHtml,
  peopleHtml,
  restatementHtml,
  stepHtml,
  stepsHtml,
  talkHtml,
  threadHeadHtml,
  threadHtml,
  threadsHtml,
  waitingHtml,
  watchHtml,
  whereHtml,
} from './view.js'

const tour = syntheticTour()
/** @type {import('./model.js').TourData} */
const data = {
  tour,
  key: '42',
  options: { finalQuiz: 'on', grill: true, dictation: true, ownChange: true },
  blobBase: 'https://github.com/acme/widgets/blob/abc/',
}
const [decision] = /** @type {[import('./model.js').Decision]} */ (tour.decisions)
const XSS = '<img src=x onerror=alert(1)>'

describe('text from data', () => {
  it('is escaped wherever it is drawn', () => {
    const evil = {
      ...data,
      tour: {
        ...tour,
        pr: { ...tour.pr, title: XSS, author: XSS },
        blastRadius: [XSS],
        background: [{ topic: XSS, explanation: XSS }],
        landmarks: tour.landmarks.map(l => ({ ...l, title: XSS, lead: XSS, body: [XSS] })),
        decisions: [{ ...decision, title: XSS, context: XSS, keep: { label: XSS, good: XSS, bad: XSS } }],
        notToured: [{ title: XSS, paths: [XSS] }],
      },
    }
    const drawn = [
      headerHtml(evil),
      ...buildSteps(evil).map(s => stepHtml(s, evil, () => XSS)),
      stepsHtml(buildSteps(evil), { at: 0, held: -1, progress: () => 'open', unread: () => true }),
      threadsHtml(buildSteps(evil), {
        at: 0,
        held: -1,
        state: () => ({ count: 1, waiting: false, unread: false }),
      }),
      ...buildSteps(evil).flatMap((s, i) => [threadHeadHtml(s, 1), whereHtml(buildSteps(evil), i)]),
      ...buildSteps(evil).map((_, i) => navHtml(buildSteps(evil), i, null)),
      watchHtml(null, XSS),
      optionsHtml(/** @type {any} */ (evil.tour.decisions[0]), undefined, null),
      peopleHtml([{ id: 'u', headSha: 'a', mode: 'author', at: XSS }], { u: { name: XSS } }, 'a'),
      restatementHtml({ what: XSS, where: [XSS], unchanged: XSS }),
      threadHtml([{ id: 'm', place: 'plan', role: 'claude', kind: 'answer', text: XSS, at: '' }]),
    ].join('')
    expect(drawn).not.toContain('<img')
    expect(drawn).toContain('&lt;img')
  })

  it('of a message offers what the reader can still do to it, and opens the files it was about', () => {
    const asked = {
      id: 'q',
      place: 'plan',
      role: /** @type {const} */ ('reader'),
      kind: /** @type {const} */ ('question'),
      text: 'Why?',
      at: '',
      headSha: 'b'.repeat(40),
    }
    const taken = threadHtml([{ ...asked, status: 'reading' }])
    expect(taken).not.toContain('take-back')
    const waits = threadHtml([{ ...asked, status: 'waiting' }])
    expect(waits).toMatch(/data-id="q" data-edit>Edit<.*data-id="q">Remove</)
    // What is not in the reader's own words can only be dropped.
    expect(threadHtml([{ ...asked, kind: 'apply', status: 'waiting' }])).not.toContain('Edit')
    const answer = {
      ...asked,
      id: 'a',
      role: /** @type {const} */ ('claude'),
      text: 'src/a.ts:3',
      replyTo: 'q',
      headSha: '',
    }
    expect(threadHtml([asked, answer], data.blobBase)).toContain(`/blob/${'b'.repeat(40)}/src/a.ts#L3`)
    expect(threadHtml([answer], data.blobBase)).toContain('/blob/abc/src/a.ts#L3')
  })
})

describe('the overview', () => {
  const cover = (/** @type {Partial<typeof tour>} */ over) =>
    stepHtml({ kind: 'cover', id: 'cover', title: '' }, { ...data, tour: { ...tour, ...over } }, () => '')

  it('explains the terms the tour uses, when it uses any', () => {
    expect(cover({})).toContain('<dt>run()</dt><dd>What the app calls to get its number.</dd>')
    expect(cover({ background: [] })).not.toContain('Background')
  })
})

describe('the steps', () => {
  const steps = buildSteps(data)
  const html = (/** @type {string} */ id) =>
    stepHtml(
      /** @type {any} */ (steps.find(s => s.id === id)),
      data,
      () => ''
    )

  it('list on the cover what there is to read and decide', () => {
    expect(html('cover')).toContain('4 landmarks to read, 1 decision to make, then 1 question')
    const bare = {
      ...data,
      options: { ...data.options, finalQuiz: /** @type {const} */ ('off') },
      tour: { ...tour, decisions: [] },
    }
    expect(stepHtml(/** @type {any} */ (buildSteps(bare)[0]), bare, () => '')).toContain(
      '0 decisions to make. At'
    )
  })

  it('show a landmark with its picture, its words, its code explained, and a place for a note', () => {
    const world = html('landmark-world')
    expect(world).toContain('data-frame="scene"')
    expect(world).not.toContain('data-frame="micro"')
    expect(world).toContain('data-view="literate" aria-pressed="true"')
    expect(world).toContain('The import first, then the sum:')
    expect(world).toContain('id="note-world"')
    // The background has no code, so it offers none.
    expect(html('landmark-before')).not.toContain('The code behind it')
    const micro = {
      ...data,
      tour: { ...tour, landmarks: tour.landmarks.map(l => ({ ...l, micro: '<p>x</p>', literate: [] })) },
    }
    const drawn = stepHtml(/** @type {any} */ (buildSteps(micro)[2]), micro, () => '')
    expect(drawn).toContain('data-frame="micro"')
    expect(drawn).not.toContain('data-view="literate"')
  })

  it('show how to try a decision, a bare command as code', () => {
    const tryIt = { steps: ['pnpm start', 'Open `/review/1`'], look: ['The sum is 3'], verified: true }
    const tried = { ...data, blobBase: null, tour: { ...tour, decisions: [{ ...decision, tryIt }] } }
    const drawn = stepHtml(/** @type {any} */ (buildSteps(tried)[5]), tried, () => '')
    expect(drawn).toContain('<li><code>pnpm start</code></li><li>Open <code>/review/1</code></li>')
    expect(drawn).toContain('in <code>src/app.ts:4</code></p>')
  })

  it('say on the plan what the tour left out, when it left something', () => {
    expect(html('plan')).toContain(
      'The renamed file: <a href="https://github.com/acme/widgets/blob/abc/src/new-name.ts">src/new-name.ts</a>'
    )
    const whole = { ...data, tour: { ...tour, notToured: [] } }
    expect(stepHtml(/** @type {any} */ (buildSteps(whole).at(-1)), whole, () => '')).not.toContain('left out')
  })
})

describe('the list of steps and the way on', () => {
  const steps = buildSteps(data)

  it('mark where the reader is, what is done, and what is still closed', () => {
    const list = stepsHtml(steps, {
      at: 5,
      held: 5,
      progress: s => (s.id === 'landmark-before' ? 'done' : 'open'),
      unread: s => s.id === 'landmark-sum',
    })
    expect(list).toContain('<a href="#landmark-before" data-mark="done"')
    expect(list).toContain('<span class="sr">1 of 4 done</span>')
    expect(list).toContain('<a href="#decision-sum-over-product" data-mark="open"  aria-current="step"')
    expect(
      list.match(/data-mark="closed" aria-disabled="true" title="Answer the earlier steps/g)
    ).toHaveLength(2)
    expect(list).toContain('(new answer)')
    expect(whereHtml(steps, 5)).toContain('6 of 8')
  })

  it('hold the next step while this one is not settled, and end at the plan', () => {
    expect(navHtml(steps, 0, null)).toContain('>Start<')
    const held = navHtml(steps, 5, 'Pick an answer to go on')
    expect(held).toMatch(/data-act="next" class="go" disabled>Next</)
    expect(held).toContain('Pick an answer to go on')
    expect(navHtml(steps, 6, null)).toContain('>Next<')
    expect(navHtml(steps, 7, null)).not.toContain('data-act="next"')
  })

  it('say where each conversation stands', () => {
    /** @type {Record<string, any>} */
    const states = {
      cover: { count: 2, waiting: false, unread: false },
      'landmark-sum': { count: 1, waiting: true, unread: false },
      plan: { count: 3, waiting: false, unread: true },
    }
    const list = threadsHtml(steps, { at: 0, held: 5, state: s => states[s.id] ?? null })
    expect(list).toMatch(/The whole tour<.*2 messages.*waiting.*#plan" aria-disabled.*new answer/)
    expect(threadsHtml(steps, { at: 0, held: -1, state: () => null })).toContain('No conversations yet')
  })
})

describe('the code', () => {
  const chunk = {
    path: 'src/a b.ts',
    diff: '@@ -3,3 +3,3 @@ run\n keep\n-old\n+new\n\\ No newline at end of file',
  }

  it('numbers both sides and opens the file on the forge', () => {
    const html = chunkHtml(chunk, data.blobBase)
    expect(html).toContain(
      '<a href="https://github.com/acme/widgets/blob/abc/src/a%20b.ts#L3">src/a b.ts</a>'
    )
    expect(html).toContain('<tr><td>3</td><td>3</td><td> keep</td></tr>')
    expect(html).toContain('<tr class="del"><td>4</td><td></td><td>-old</td></tr>')
    expect(html).toContain('<tr class="add"><td></td><td>4</td><td>+new</td></tr>')
    expect(html).toContain('<td>\\ No newline at end of file</td>')
    expect(chunkHtml(chunk, null)).not.toContain('<a ')
    expect(chunkHtml({ path: 'a', diff: 'no header\n x' }, null)).toContain('<td>1</td><td>1</td>')
  })

  it('embeds the same chunks in the prose, and a snippet the raw view lacks', () => {
    const l = {
      ...tour.landmarks[1],
      code: [chunk],
      literate: ['First:', { chunk: 0 }, { chunk: 7 }, { ...chunk, path: 'other.ts' }],
    }
    const explained = codeHtml(/** @type {any} */ (l), null, 'literate')
    expect(explained.match(/<figure/g)).toHaveLength(2)
    expect(codeHtml(/** @type {any} */ (l), null, 'raw').match(/<figure/g)).toHaveLength(1)
  })
})

describe('the answers', () => {
  const asked = askedOf(decision)

  it('choose nothing for the reader, and show what the author answered for reference', () => {
    const fresh = optionsHtml(decision, undefined, 'Ana, as the author, kept it')
    expect(fresh).not.toContain('checked')
    expect(fresh).toContain(`${decision.keep.label} <span class="pill">In the code</span>`)
    expect(fresh).toContain(`${decision.change.label} <span class="pill">Not in the code</span>`)
    expect(fresh).toContain('For reference: Ana, as the author, kept it.')
    expect(fresh).not.toContain('Clear answer')
    const change = { what: 'Multiply', where: [] }
    const settled = optionsHtml(decision, { pick: 'other', asked, change }, null)
    expect(settled).toContain('Multiply')
    expect(settled).toContain('Clear answer')
    expect(settled).toContain('>Edit<')
    expect(settled).toContain('<i>Bad:</i> The spec would have to change.')
    expect(settled).toContain('<span class="bad">No real downside.')
    expect(optionsHtml(decision, { pick: 'keep', asked }, null)).not.toContain('>Edit<')
    expect(optionsHtml(decision, { pick: 'other', asked }, null)).not.toContain('Clear answer')
  })

  it("say where the reader's own change stands", () => {
    const at = { talks: true, begun: false, waiting: false, proposed: false }
    expect(talkHtml(at)).toContain('data-act="say"')
    expect(talkHtml({ ...at, talks: false })).toMatch(/^<p class="row"><button [^>]*"own-words" class="go"/)
    expect(talkHtml({ ...at, begun: true, waiting: true })).toContain('reading your message')
    expect(talkHtml({ ...at, begun: true })).toContain('your turn')
    expect(talkHtml({ ...at, begun: true, proposed: true })).toContain('>Review<')
  })

  it('say on the cover what each part means for who sees the answers', () => {
    expect(modeHtml('author', tour.pr)).toContain('shown to everyone')
    expect(modeHtml('reviewer', tour.pr)).toContain('Only you see your answers')
  })

  it.each([
    ['PR', { number: 42, url: 'https://github.com/acme/widgets/pull/42' }],
    ['MR', { number: 42, url: 'https://gitlab.example/acme/widgets/-/merge_requests/42' }],
    ['change', { number: null, url: '' }],
  ])('ask its author about the %s', (word, pr) => {
    expect(modeHtml('author', { ...tour.pr, ...pr })).toContain(`I am settling this ${word} as its author`)
  })

  it('name who took the tour, and on which commit', () => {
    const people = peopleHtml(
      [
        { id: 'a', headSha: 'x', mode: 'author', at: '2026-01-02T00:00:00Z' },
        { id: 'b', headSha: 'old', mode: 'reviewer', at: '2026-01-01T00:00:00Z' },
      ],
      { a: { name: 'Ana' }, b: { name: '' } },
      'x'
    )
    expect(people).toContain('Ana, as the author, on 2026-01-02<')
    expect(people).toContain('Someone, as a reviewer, on 2026-01-01 (an earlier commit)')
    expect(peopleHtml([], {}, 'x')).toBe('')
  })
})

describe('what the reader is told', () => {
  it('says whether a session is there, and what to run when none is', () => {
    expect(watchHtml('wakes', '/pr-tour 42')).toContain('is watching')
    expect(watchHtml('checks', '/pr-tour 42')).toContain('checks this tour')
    expect(watchHtml(null, '/pr-tour 42')).toContain('<code>/pr-tour 42</code>')
    const at = {
      trouble: null,
      joined: true,
      watching: /** @type {const} */ ('wakes'),
      command: '/pr-tour 42',
    }
    expect(chatStatusHtml(at)).toContain('is watching')
    expect(chatStatusHtml({ ...at, joined: false })).toContain('Connecting')
    expect(chatStatusHtml({ ...at, trouble: 'readonly' })).toContain('ask its owner')
    /** @param {import('./model.js').Message['kind']} kind */
    const due = kind => ({
      id: 'm',
      place: 'plan',
      role: /** @type {const} */ ('reader'),
      kind,
      text: '',
      at: '',
    })
    const taken = { status: /** @type {const} */ ('reading') }
    expect(waitingHtml({ ...due('question'), ...taken }, 'wakes')).toContain('reading the code')
    expect(waitingHtml({ ...due('finish'), ...taken }, 'checks')).toContain('filing the plan')
    expect(waitingHtml(due('question'), 'wakes')).toContain('takes it in a moment')
    expect(waitingHtml(due('question'), 'checks')).toContain('next time it checks')
    expect(waitingHtml(due('finish'), null)).toContain('Claude answers once it is watching')
    expect(waitingHtml(undefined, 'wakes')).toBe('')
  })

  it('says what is wrong with saving, and that the pull request moved', () => {
    expect(noticeHtml({ trouble: null, outdated: null, isOwner: true })).toBe('')
    expect(noticeHtml({ trouble: 'readonly', outdated: null, isOwner: false })).toContain('Contributor')
    expect(noticeHtml({ trouble: null, outdated: 'abcdef0123', isOwner: true })).toMatch(
      /abcdef0<.*data-act="update".*data-act="dismiss"/
    )
    expect(noticeHtml({ trouble: null, outdated: 'abcdef0123', isOwner: false })).toContain(
      'Its owner can update it'
    )
  })
})

describe('handing the plan over', () => {
  const asked = askedOf(decision)
  const base = {
    author: null,
    live: true,
    watching: /** @type {const} */ ('wakes'),
    command: '/pr-tour 42',
    said: [],
    due: undefined,
  }
  /** @param {import('./model.js').Mode} mode @param {'keep' | 'change'} pick @param {object} [at] @param {import('./model.js').TourData} [of] */
  const handed = (mode, pick, at = {}, of = data) => {
    const state = { ...freshState(), picks: { [decision.key]: { pick, asked } } }
    const finished = {
      at: '2026-01-02',
      headSha: tour.headSha,
      basis: planBasis(tour, state, mode),
      filed: true,
    }
    return handoffHtml(of, { ...base, mode, state: { ...state, finished }, ...at })
  }

  it('asks to confirm, and again when something changed since', () => {
    const state = freshState()
    const changing = { ...state, picks: { [decision.key]: { pick: /** @type {const} */ ('change'), asked } } }
    expect(handoffHtml(data, { ...base, mode: 'author', state: changing })).toContain('you get a prompt')
    // With everything kept there are no changes to speak of.
    const keeping = { ...state, picks: { [decision.key]: { pick: /** @type {const} */ ('keep'), asked } } }
    const kept = handoffHtml(data, { ...base, mode: 'author', state: keeping })
    expect(kept).toContain('When you confirm, everyone who takes the tour can see your decisions.')
    expect(kept).not.toContain('prompt')
    expect(handoffHtml(data, { ...base, mode: 'reviewer', state })).toContain('you get a suggestion')
    const finished = { at: '', headSha: tour.headSha, basis: 'older' }
    expect(handoffHtml(data, { ...base, mode: 'author', state: { ...state, finished } })).toContain(
      'Confirm the plan again'
    )
    // A plan confirmed on an earlier commit was another plan.
    const earlier = { ...finished, headSha: 'c'.repeat(40) }
    expect(
      handoffHtml(data, { ...base, mode: 'author', state: { ...state, finished: earlier } })
    ).not.toContain('again')
  })

  it('offers the author to have the changes made, once', () => {
    expect(handed('author', 'change')).toContain('data-act="apply"')
    expect(handed('author', 'keep')).not.toContain('data-act="apply"')
    expect(handed('author', 'keep')).toContain('nothing to change')
    const said = [{ id: 'm', place: 'plan', role: 'reader', kind: 'apply', text: 'go', at: '2026-01-03' }]
    expect(handed('author', 'change', { said })).not.toContain('data-act="apply"')
    const alone = handed('author', 'change', { live: false })
    expect(alone).not.toContain('data-act="apply"')
    expect(alone).toContain('Copy prompt')
  })

  it('points a reviewer to their pending review, when there is one to use', () => {
    expect(handed('reviewer', 'change')).toContain('pending review')
    expect(handed('reviewer', 'keep')).toContain('Copy the suggestion into your review')
  })
})
