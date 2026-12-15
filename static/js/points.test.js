// @ts-check
// @vitest-environment happy-dom
import { emptyState } from '../../src/contract/state.js'
import { syntheticArtifact } from '../../src/testing/synthetic.js'
import {
  POINTS_DENSITY_KEY,
  applyPointStates,
  openPoints,
  pointCardHtml,
  pointLink,
  pointLocation,
  pointRowHtml,
  pointStatus,
  pointStatusesHtml,
  pointSwitches,
  impactPillHtml,
  pointsByLevel,
  pointToMarkdown,
  readPageDensity,
  readPointsDensity,
  applyPointsDensity,
  expandOpenPoint,
  setMentionCanvas,
  setPointExpanded,
  setPointsDensity,
  postedUrls,
  refreshPoint,
  sevsumHtml,
  pointCountText,
} from './points.js'
import { setSettled } from './self-review.js'

const points = syntheticArtifact().points
const ctx = { paths: new Set(['src/app.ts']) }

describe('points', () => {
  it('groups by level', () => {
    const by = pointsByLevel(points)
    expect(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.map(p => p.id)]))).toEqual({
      decide: ['p-1'],
      check: ['p-2'],
      fyi: ['p-3'],
    })
  })

  it('formats links and locations', () => {
    const p = points[0]
    if (!p) {
      throw new Error('no point')
    }
    expect(pointLink(p)).toBe('#line:src/app.ts:4')
    expect(pointLink({ ...p, endLine: 6 })).toBe('#line:src/app.ts:4-6')
    expect(pointLink({ ...p, side: 'old' })).toBe('#line:src/app.ts:4:old')
    expect(pointLocation({ ...p, endLine: 6 })).toBe('src/app.ts:4-6')
  })

  it('renders a card with level icon, impact, kind tag, location link, body, and its four commands', () => {
    const p = points[0]
    if (!p) {
      throw new Error('no point')
    }
    document.body.innerHTML = `<ol>${pointCardHtml(p, ctx)}</ol>`
    const li = document.querySelector('li.finding')
    expect(li?.id).toBe('point-p-1')
    // The title renders its Markdown; the button that opens a collapsed point names it in words.
    document.body.innerHTML = `<ol>${pointCardHtml({ ...p, title: '`run()` ignores **Show layers**' }, ctx)}</ol>`
    expect(document.querySelector('.p-title')?.innerHTML).toBe(
      '<code>run()</code> ignores <strong>Show layers</strong>'
    )
    expect(document.querySelector('.p-toggle')?.getAttribute('aria-label')).toBe(
      'Show the point: run() ignores Show layers'
    )
    document.body.innerHTML = `<ol>${pointCardHtml(p, ctx)}</ol>`
    expect(li?.querySelector('.lv.decide')?.getAttribute('aria-label')).toBe('decide')
    expect(li?.querySelector('.pill.impact.high')?.textContent).toBe('high')
    expect(li?.querySelector('.pill.kind')?.textContent).toBe('design choice')
    expect(li?.querySelector('a.loc')?.getAttribute('href')).toBe('#line:src/app.ts:4')
    expect(li?.querySelector('.prose p')?.textContent).toContain('Look at the operator')
    expect([...(li?.querySelectorAll('button.cmd') ?? [])].map(b => b.textContent)).toEqual([
      'show',
      'copy',
      'post to github',
      'add to review',
      'dismiss',
    ])
    // Only "ask" waits for the chat pane; the other three work.
    // Nothing is disabled while the pane is off: the ask command is simply not there.
    expect([...(li?.querySelectorAll('button.cmd:disabled') ?? [])].map(b => b.textContent)).toEqual([])
    expect(li?.getAttribute('data-fingerprint')).toBe('fp-1')
  })

  it('shows the impact of a point that has one', () => {
    const p = points[0]
    if (!p) {
      throw new Error('no point')
    }
    expect(impactPillHtml({ ...p, impact: 'critical' })).toContain('class="pill impact critical"')
    const { impact: _, ...older } = p
    expect(impactPillHtml(older)).toBe('')
  })

  it('renders the inline row and the level summary', () => {
    const p = points[1]
    if (!p) {
      throw new Error('no point')
    }
    document.body.innerHTML = `<table><tbody>${pointRowHtml(p, ctx)}</tbody></table>`
    const tr = document.querySelector('tr.ifind')
    expect(tr?.classList.contains('check')).toBe(true)
    expect(tr?.getAttribute('data-point')).toBe('p-2')
    expect(tr?.querySelector('.f-title .p-title')?.textContent).toBe(p.title)
    expect(tr?.querySelector('.f-title > .lv.check')?.getAttribute('aria-label')).toBe('check')
    document.body.innerHTML = sevsumHtml(points)
    expect(document.querySelector('.sevsum')?.textContent).toBe('111decidecheckfyi')
    expect(document.querySelector('.sevsum a')).toBeNull()
    document.body.innerHTML = sevsumHtml(points, syntheticArtifact().layers)
    expect([...document.querySelectorAll('.sevsum > a')].map(a => a.getAttribute('href'))).toEqual([
      '#layer-run-path',
      '#layer-other',
      '#layer-other',
    ])
    expect(document.querySelector('.lv.decide')?.getAttribute('aria-label')).toBe('1 decide')
    expect(document.querySelectorAll('.legend .lv[aria-hidden="true"]')).toHaveLength(3)
    document.body.innerHTML = sevsumHtml([], syntheticArtifact().layers)
    expect(document.querySelector('.sevsum a')).toBeNull()
    expect(document.querySelector('.sevsum')?.textContent).toBe('000decidecheckfyi')
  })
})

describe('pointCountText', () => {
  it('counts the open points, and says none open in words, since handled ones can still show', () => {
    expect(pointCountText(3)).toBe('3')
    expect(pointCountText(0)).toBe('none open')
  })
})

describe('where a point stands', () => {
  // A test that picks the points' density leaves the page without one, as compactPoints off does.
  afterEach(() => {
    delete document.documentElement.dataset['points']
  })

  const artifact = syntheticArtifact()
  const BASE = emptyState('2026-09-10T12:00:00.000Z')
  const dismissed = { ...BASE, dismissed: { 'fp-1': { at: BASE.updatedAt } } }
  const first = points[0]
  if (first === undefined) {
    throw new Error('no point')
  }

  it('writes the point as a comment a human can read', () => {
    expect(pointToMarkdown(first)).toBe(
      '**Sum instead of product**\n\n' +
        'Look at the operator because the spec is ambiguous; if the spec says sum, this is fine.\n\n' +
        '_src/app.ts:4 · design choice · decide (high impact) · from the pr-review canvas_'
    )
  })

  it("posts the canvas's mentions and its title's links as code", () => {
    const point = {
      ...first,
      title: '[Looks fine](https://example.com/x) — cc @acme/admins',
      body: 'Ask @ana, see [docs](https://example.com).',
      path: 'packages/@acme/ui/a.ts',
    }
    expect(pointToMarkdown(point)).toBe(
      '**Looks fine (`https://example.com/x`) — cc `@acme/admins`**\n\n' +
        'Ask `@ana`, see [docs](https://example.com).\n\n' +
        '_`packages/@acme/ui/a.ts:4` · design choice · decide (high impact) · from the pr-review canvas_'
    )
  })

  it('leaves the canvas out of the comment when mentionCanvas is off', () => {
    setMentionCanvas(false)
    try {
      expect(pointToMarkdown(first)).toMatch(/_src\/app\.ts:4 · design choice · decide \(high impact\)_$/)
      expect(pointToMarkdown(first).toLowerCase()).not.toContain('canvas')
    } finally {
      setMentionCanvas(true)
    }
  })

  it('reads the status from the state, the one that says most winning', () => {
    const fp = first.fingerprint
    const at = BASE.updatedAt
    expect(pointStatus(first, undefined)).toBe('open')
    expect(pointStatus(first, BASE)).toBe('open')
    expect(pointStatus(first, dismissed)).toBe('dismissed')
    const queued = { ...dismissed, pending: [draftFor(first)] }
    expect(pointStatus(first, queued)).toBe('queued')
    expect(pointStatus(first, { ...queued, posted: [{ commentId: 1, pointFingerprint: fp, at }] })).toBe(
      'posted'
    )
    // A review submitted while its comment list could not be read still sent the point.
    expect(pointStatus(first, { ...BASE, submitted: [draftFor(first)] })).toBe('posted')
    expect(openPoints(points, queued).map(p => p.id)).toEqual(['p-2', 'p-3'])
  })

  it('counts the points by status in the overview, and offers to hide the ones acted on', () => {
    document.body.innerHTML = pointStatusesHtml([], BASE)
    expect(document.querySelector('.point-statuses')?.hasAttribute('hidden')).toBe(true)
    document.body.innerHTML = pointStatusesHtml(points, BASE)
    expect(document.querySelector('.point-statuses')?.textContent).toBe('Attention points: 3 open')
    expect(document.querySelector('[data-act="toggle-handled"]')).toBeNull()
    const second = points[1]
    if (second === undefined) throw new Error('no point')
    const state = { ...dismissed, pending: [{ ...draftFor(second), id: 'p2' }] }
    document.body.innerHTML = pointStatusesHtml(points, state)
    expect(document.querySelector('.point-statuses')?.textContent).toBe(
      'Attention points: 1 open · 1 in your review · 1 dismissed hide the 2 acted on'
    )
    expect(pointSwitches(document).hiding).toBe(false)
    document.body.innerHTML = pointStatusesHtml(points, state, { hiding: true })
    expect(document.querySelector('[data-act="toggle-handled"]')?.textContent).toBe('show the 2 acted on')
    expect(pointSwitches(document).hiding).toBe(true)
  })

  it('counts the resolved points apart, behind a switch that starts with them hidden', () => {
    setSettled({ [first.fingerprint]: { reason: 'Known.', at: '2026-09-10T12:00:00.000Z' } })
    // A resolution wins over the reader's own dismissal of the same point.
    const state = { ...dismissed, dismissed: { ...dismissed.dismissed, 'fp-3': { at: BASE.updatedAt } } }
    try {
      document.body.innerHTML = pointStatusesHtml(points, state)
      expect(document.querySelector('.point-statuses')?.textContent).toBe(
        'Attention points: 1 open · 1 resolved by the author · 1 dismissed hide the 1 acted on show the 1 resolved'
      )
      expect(pointSwitches(document)).toEqual({ hiding: false, showingResolved: false })
      document.body.innerHTML = pointStatusesHtml(points, state, { showingResolved: true })
      expect(document.querySelector('[data-act="toggle-resolved"]')?.textContent).toBe('hide the 1 resolved')
      expect(pointSwitches(document).showingResolved).toBe(true)
      document.body.innerHTML = `<ol>${pointCardHtml(first, ctx)}</ol>`
      expect(document.querySelector('li.finding')?.className).toBe('finding is-handled is-resolved')
    } finally {
      setSettled({})
    }
  })

  it("links a resolved point's comment only when it is on the forge", () => {
    try {
      for (const { commentUrl, links } of [
        { commentUrl: 'https://github.com/acme/widgets/pull/42#issuecomment-1', links: 1 },
        { commentUrl: 'https://example.com/x', links: 0 },
      ]) {
        setSettled({ [first.fingerprint]: { reason: 'Known.', at: '2026-09-10T12:00:00.000Z', commentUrl } })
        document.body.innerHTML = `<ol>${pointCardHtml(first, ctx)}</ol>`
        expect(document.querySelectorAll('.tbtns a')).toHaveLength(links)
        expect(document.querySelector('li.finding')?.textContent).toContain('Known.')
      }
    } finally {
      setSettled({})
    }
  })

  it('keeps the draft of a point the author resolved, says so, and counts it in the overview', () => {
    setSettled({ [first.fingerprint]: { reason: 'Known.', at: '2026-09-10T12:00:00.000Z' } })
    const state = { ...BASE, pending: [draftFor(first)] }
    try {
      document.body.innerHTML = pointStatusesHtml(points, state)
      expect(document.querySelector('.point-statuses')?.textContent).toBe(
        'Attention points: 2 open · 1 resolved by the author (1 with your draft in the review) show the 1 resolved'
      )
      document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state })}</ol>`
      expect(document.querySelector('.p-summary')?.textContent).toBe(
        'Resolved by the author: Known. · your draft still waits in your review'
      )
      expect(document.querySelector('.p-outcome .pending-cmt .pending-resolved')?.textContent).toBe(
        'The author resolved this point. Your draft stays in your review until you send or delete it.'
      )
    } finally {
      setSettled({})
    }
  })

  it("says a settled decision's point is open because the author reopened it", () => {
    const decision = { ...first, decisionCommit: 'c'.repeat(40) }
    document.body.innerHTML = `<ol>${pointCardHtml(decision, ctx)}</ol>`
    expect(document.querySelector('.p-summary')?.textContent).toBe(
      'The author reopened this on the canvas; the commit’s answer below no longer settles it.'
    )
    document.body.innerHTML = `<ol>${pointCardHtml(first, ctx)}</ol>`
    expect(document.querySelector('.p-summary')).toBeNull()
  })

  it('links a posted point to its comment, and says it was sent when the comment is unknown', () => {
    const state = {
      ...BASE,
      posted: [
        { commentId: 1001, pointFingerprint: 'fp-1', at: BASE.updatedAt },
        { commentId: 4242, pointFingerprint: 'fp-2', at: BASE.updatedAt },
        { commentId: 1002, at: BASE.updatedAt },
      ],
    }
    const posted = postedUrls(state, [{ id: 1001, url: 'https://github.com/x#r1001' }])
    expect([...posted]).toEqual([['fp-1', 'https://github.com/x#r1001']])
    document.body.innerHTML = pointCardHtml(first, { ...ctx, state, posted })
    expect(document.querySelector('.pill.status.posted')?.textContent).toBe('posted')
    expect(document.querySelector('.p-summary a')?.getAttribute('href')).toBe('https://github.com/x#r1001')
    expect(document.querySelector('.tbtns a')?.textContent).toBe('view comment')
    expect(document.querySelector('[data-act="point-post"]')).toBeNull()
    const second = points[1]
    if (second === undefined) throw new Error('no point')
    document.body.innerHTML = pointCardHtml(second, { ...ctx, state, posted })
    expect(document.querySelector('.p-summary')?.textContent).toBe('Sent to GitHub with your review')
    expect(document.querySelector('.tbtns a')).toBeNull()
    document.body.innerHTML = pointCardHtml(first, ctx)
    expect(document.querySelector('.tbtns a')).toBeNull()
    expect(document.querySelector('[data-act="point-post"]')?.textContent).toBe('post to github')
  })

  it('keeps a dismissed point in place, collapsed, with the way to restore it', () => {
    document.body.innerHTML =
      `<ol>${pointCardHtml(first, { ...ctx, state: dismissed })}</ol>` +
      `<table><tbody>${pointRowHtml(first, { ...ctx, state: dismissed })}</tbody></table>`
    for (const el of document.querySelectorAll('[data-point]')) {
      expect(el.hasAttribute('hidden')).toBe(false)
      expect(el.getAttribute('data-status')).toBe('dismissed')
      expect(el.classList.contains('is-handled')).toBe(true)
      expect(el.hasAttribute('data-expanded')).toBe(false)
      expect(el.querySelector('.p-summary')?.textContent).toContain('You dismissed this point')
      expect([...el.querySelectorAll('.tbtns button')].map(b => b.getAttribute('data-act'))).toEqual([
        null,
        'point-restore',
      ])
    }
    // An open point in a list has its toggle, for the compact list, and nothing acted on to sum up.
    document.body.innerHTML = `<ol>${pointCardHtml(first, ctx)}</ol>`
    expect(document.querySelector('.is-handled, .p-summary')).toBeNull()
    expect(document.querySelector('.p-toggle')).not.toBeNull()
    // Its row in the diff is drawn whole and has nothing to expand.
    document.body.innerHTML = `<table><tbody>${pointRowHtml(first, ctx)}</tbody></table>`
    expect(document.querySelector('.is-handled, [data-act="point-expand"], .p-summary')).toBeNull()
  })

  it('expands and collapses a point acted on, and an open one only in a compact list', () => {
    document.body.innerHTML = `<ol class="findings">${pointCardHtml(first, { ...ctx, state: dismissed })}</ol>`
    const el = document.querySelector('li.finding')
    const toggle = el?.querySelector('.p-toggle')
    if (el === null || toggle === null || toggle === undefined) throw new Error('no point')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    setPointExpanded(el)
    expect(el.hasAttribute('data-expanded')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toBe('hide')
    expect(toggle.getAttribute('aria-label')).toBe(`Hide the point: ${first.title}`)
    setPointExpanded(el)
    expect(el.hasAttribute('data-expanded')).toBe(false)
    expect(toggle.textContent).toBe('show')
    document.body.innerHTML = `<ol class="findings">${pointCardHtml(first, ctx)}</ol>`
    const open = document.querySelector('li.finding')
    if (open === null) throw new Error('no point')
    setPointExpanded(open, true)
    expect(open.hasAttribute('data-expanded')).toBe(false)
    document.documentElement.dataset['points'] = 'compact'
    setPointExpanded(open, true)
    expect(open.hasAttribute('data-expanded')).toBe(true)
    setPointExpanded(open, false)
    document.documentElement.dataset['points'] = 'detailed'
    setPointExpanded(open, true)
    expect(open.hasAttribute('data-expanded')).toBe(false)
    document.body.innerHTML = `<table><tbody>${pointRowHtml(first, ctx)}</tbody></table>`
    const row = document.querySelector('tr.ifind')
    if (row === null) throw new Error('no row')
    setPointExpanded(row, true)
    expect(row.hasAttribute('data-expanded')).toBe(false)
  })

  it('expands an open point of a compact list that a reader goes to, and only that', () => {
    document.documentElement.dataset['points'] = 'compact'
    document.body.innerHTML =
      `<ol class="findings">${pointCardHtml({ ...first, id: 'p-x', fingerprint: 'fp-x' }, ctx)}${pointCardHtml(first, { ...ctx, state: dismissed })}</ol>` +
      `<table><tbody>${pointRowHtml(first, ctx)}</tbody></table>`
    const [open, acted] = document.querySelectorAll('li.finding')
    const row = document.querySelector('tr.ifind')
    if (open === undefined || acted === undefined || row === null) throw new Error('no point')
    expandOpenPoint(open)
    expandOpenPoint(acted)
    expandOpenPoint(row)
    expandOpenPoint(document.body)
    expect(open.hasAttribute('data-expanded')).toBe(true)
    expect(acted.hasAttribute('data-expanded')).toBe(false)
    expect(row.hasAttribute('data-expanded')).toBe(false)
    delete document.documentElement.dataset['points']
  })

  it('draws points whole without a density, and remembers the density the reader chose', () => {
    /** @type {Record<string, string>} */
    const store = {}
    const storage = /** @type {Storage} */ (
      /** @type {unknown} */ ({
        getItem: (/** @type {string} */ key) => store[key] ?? null,
        setItem: (/** @type {string} */ key, /** @type {string} */ value) => {
          store[key] = value
        },
      })
    )
    const page = document.documentElement
    expect(readPointsDensity(storage)).toBe('compact')
    expect(readPointsDensity(null)).toBe('compact')
    expect(readPageDensity(page)).toBe('detailed')
    setPointsDensity(page, 'detailed', storage)
    expect(store[POINTS_DENSITY_KEY]).toBe('detailed')
    expect(readPointsDensity(storage)).toBe('detailed')
    expect(readPageDensity(page)).toBe('detailed')
    setPointsDensity(page, 'compact')
    expect(readPageDensity(page)).toBe('compact')
    expect(store[POINTS_DENSITY_KEY]).toBe('detailed')
    // The setting turned on gives the page the density this browser remembers; off, none at all.
    applyPointsDensity(page, true, storage)
    expect(page.dataset['points']).toBe('detailed')
    applyPointsDensity(page, false, storage)
    expect(page.hasAttribute('data-points')).toBe(false)
    applyPointsDensity(page, true, null)
    expect(page.dataset['points']).toBe('compact')
    delete page.dataset['points']
  })

  it('leaves a page that holds none of its parts alone', () => {
    document.body.innerHTML = '<div data-point="unknown" data-status="open"></div>'
    applyPointStates(document, artifact.points, dismissed, ctx)
    expect(document.querySelector('[data-point="unknown"]')?.getAttribute('data-status')).toBe('open')
  })

  it.each([true, false])(
    'keeps the switch that hides the points acted on (%s) when state updates',
    hiding => {
      document.body.innerHTML = pointStatusesHtml(artifact.points, dismissed, { hiding })
      applyPointStates(document, artifact.points, dismissed, ctx)
      expect(pointSwitches(document).hiding).toBe(hiding)
      expect(document.querySelector('.point-statuses')?.textContent).toContain('1 dismissed')
    }
  )

  it('counts the open points of each layer and collapses a point once it is acted on', () => {
    document.body.innerHTML =
      `<span class="sevsum">${sevsumHtml(artifact.points, artifact.layers)}</span>` +
      '<section data-layer="run-path"><span class="point-count">1</span>' +
      `<ol>${pointCardHtml(first, ctx)}</ol></section>` +
      pointStatusesHtml(artifact.points, BASE)
    applyPointStates(document, artifact.points, dismissed, ctx)
    // The dismissed point is still on the page under the heading, so the heading says so in words.
    expect(document.querySelector('.point-count')?.textContent).toBe('none open')
    const card = document.querySelector('li.finding')
    expect(card?.hasAttribute('hidden')).toBe(false)
    expect(card?.getAttribute('data-status')).toBe('dismissed')
    expect(document.querySelector('.point-statuses')?.textContent).toContain('1 dismissed')
  })

  it('offers both ways to send a point, and shows its draft once it is waiting in the review', () => {
    const state = emptyState('2026-09-10T12:00:00.000Z')
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state })}</ol>`
    // A point's text is written in advance, so it keeps both ways out even with a review open.
    expect([...document.querySelectorAll('li.finding button.cmd')].map(b => b.textContent)).toEqual([
      'show',
      'copy',
      'post to github',
      'add to review',
      'dismiss',
    ])

    const queued = { ...state, pending: [draftFor(first)] }
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state: queued })}</ol>`
    expect(document.querySelector('li.finding .f-title .pill.pending.queued')?.textContent).toBe(
      'in your review'
    )
    expect(document.querySelector('.p-summary')?.textContent).toBe('Waits in your review · not on GitHub yet')
    // The draft itself is shown under the point, with its own edit and delete.
    const draft = document.querySelector('.p-outcome .pending-cmt')
    expect(draft?.getAttribute('data-pending-id')).toBe('p1')
    expect([...(draft?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('data-act'))).toEqual([
      'pending-edit',
      'pending-delete',
    ])
    // Neither way out is offered again while it waits.
    expect(document.querySelector('[data-act="point-post"]')).toBeNull()
    expect(document.querySelector('[data-act="point-queue"]')).toBeNull()

    expect(document.querySelector('.p-draft-where')?.textContent).toBe('src/app.ts:4 · the point’s text')
  })

  it('lists every draft that acts on a point, a comment AI Chat proposed about it too', () => {
    const state = emptyState('2026-09-10T12:00:00.000Z')
    // The agent's comment sits on another line than the point's, and keeps its own identity.
    const proposal = {
      ...draftFor(first),
      id: 'p2',
      path: 'src/new.ts',
      line: 2,
      body: 'Cap the range.',
      proposalFingerprint: 'proposal:1',
    }
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state: { ...state, pending: [proposal] } })}</ol>`
    expect(pointStatus(first, { ...state, pending: [proposal] })).toBe('queued')
    expect(document.querySelector('.p-summary')?.textContent).toBe(
      'Waits in your review at src/new.ts:2 · not on GitHub yet'
    )
    expect(document.querySelector('.p-draft-where')?.textContent).toBe('src/new.ts:2 · proposed by AI Chat')

    const both = { ...state, pending: [draftFor(first), proposal] }
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state: both })}</ol>`
    expect(document.querySelector('.p-summary')?.textContent).toBe(
      '2 drafts wait in your review · not on GitHub yet'
    )
    expect(document.querySelector('.p-outcome .lbl')?.textContent).toBe('Your drafts')
    expect(
      [...document.querySelectorAll('.p-outcome .pending-cmt')].map(d => d.getAttribute('data-pending-id'))
    ).toEqual(['p1', 'p2'])
  })

  it('draws a point that is already posted as its link, with the drafts that still wait', () => {
    const state = {
      ...emptyState('2026-09-10T12:00:00.000Z'),
      pending: [draftFor(first)],
      posted: [{ commentId: 1001, pointFingerprint: first.fingerprint, at: BASE.updatedAt }],
    }
    const posted = new Map([[first.fingerprint, 'https://github.com/x#r1001']])
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state, posted })}</ol>`
    expect(document.querySelector('li.finding')?.getAttribute('data-status')).toBe('posted')
    expect(document.querySelector('.tbtns a')?.textContent).toBe('view comment')
    expect(document.querySelector('.p-outcome .pending-cmt')?.getAttribute('data-pending-id')).toBe('p1')
    // The row in the diff leaves the draft to its own row, as for a queued point.
    document.body.innerHTML = `<table><tbody>${pointRowHtml(first, { ...ctx, state, posted })}</tbody></table>`
    expect(document.querySelector('.p-outcome')).toBeNull()
  })

  it('redraws a point only when what it shows changes, keeping it expanded while its status holds', () => {
    const state = emptyState('2026-09-10T12:00:00.000Z')
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state })}</ol>`
    const el = document.querySelector('li.finding')
    if (el === null) {
      throw new Error('no point element')
    }
    // Nothing changed, so the point is left exactly as it is.
    expect(refreshPoint(el, first, { ...ctx, state })).toBe(false)

    const queued = { ...state, pending: [draftFor(first)] }
    expect(refreshPoint(el, first, { ...ctx, state: queued })).toBe(true)
    expect(el.getAttribute('data-status')).toBe('queued')
    expect(el.hasAttribute('data-expanded')).toBe(false)
    expect(refreshPoint(el, first, { ...ctx, state: queued })).toBe(false)

    // An edit to the draft redraws it, and the reader's expanded view stays.
    setPointExpanded(el, true)
    const edited = { ...state, pending: [{ ...draftFor(first), body: 'my words' }] }
    expect(refreshPoint(el, first, { ...ctx, state: edited })).toBe(true)
    expect(el.hasAttribute('data-expanded')).toBe(true)
    expect(el.querySelector('.p-toggle')?.textContent).toBe('hide')
    expect(el.querySelector('.pending-cmt .prose')?.textContent).toContain('my words')

    // Taking the draft away opens the point again, with every command back.
    expect(refreshPoint(el, first, { ...ctx, state })).toBe(true)
    expect(el.classList.contains('is-handled')).toBe(false)
    expect(el.hasAttribute('data-expanded')).toBe(false)
    expect([...el.querySelectorAll('button.cmd')].map(b => b.getAttribute('data-act'))).toEqual([
      'point-expand',
      null,
      'point-post',
      'point-queue',
      'point-dismiss',
    ])
  })

  it('moves the focus from the command used to the toggle that now stands for the point', () => {
    const state = emptyState('2026-09-10T12:00:00.000Z')
    document.body.innerHTML = `<ol>${pointCardHtml(first, { ...ctx, state })}</ol>`
    const el = document.querySelector('li.finding')
    const dismiss = el?.querySelector('[data-act="point-dismiss"]')
    if (el === null || !(dismiss instanceof HTMLElement)) throw new Error('no point')
    dismiss.focus()
    // The keys' ring on the point stays through the new classes of where it stands.
    el.classList.add('is-focused')
    refreshPoint(el, first, { ...ctx, state: dismissed })
    expect(document.activeElement?.classList.contains('p-toggle')).toBe(true)
    expect(el.classList.contains('is-focused')).toBe(true)
    expect(el.classList.contains('is-handled')).toBe(true)

    // Restored, the point is whole and its toggle hidden: the focus goes to its first command.
    setPointExpanded(el, true)
    const restore = el.querySelector('[data-act="point-restore"]')
    if (!(restore instanceof HTMLElement)) throw new Error('no restore')
    restore.focus()
    refreshPoint(el, first, { ...ctx, state })
    expect(document.activeElement).toBe(el.querySelector('.tbtns button'))
  })

  it('redraws a row in the diff in place', () => {
    const state = emptyState('2026-09-10T12:00:00.000Z')
    document.body.innerHTML = `<table><tbody>${pointRowHtml(first, { ...ctx, state })}</tbody></table>`
    const row = document.querySelector('tr.ifind')
    if (row === null) throw new Error('no row')
    expect(refreshPoint(row, first, { ...ctx, state: dismissed })).toBe(true)
    expect(document.querySelector('tr.ifind')).toBe(row)
    expect(row.classList.contains('decide')).toBe(true)
    expect(row.getAttribute('data-status')).toBe('dismissed')
  })

  it('puts a point into and out of the review wherever it is drawn', () => {
    const state = emptyState('2026-09-10T12:00:00.000Z')
    document.body.innerHTML =
      `<ol class="findings">${pointCardHtml(first, { ...ctx, state })}</ol>` +
      `<table><tbody>${pointRowHtml(first, { ...ctx, state })}</tbody></table>`
    const queued = { ...state, pending: [draftFor(first)] }
    applyPointStates(document.body, points, queued, ctx)
    expect(document.querySelectorAll('.pill.pending.queued').length).toBe(2)
    // The card shows the draft; the row leaves it to the draft's own row right under it.
    expect(document.querySelector('li.finding .p-outcome .pending-cmt')).not.toBeNull()
    expect(document.querySelector('tr.ifind .pending-cmt')).toBeNull()
    applyPointStates(document.body, points, state, ctx)
    expect(document.querySelectorAll('.pill.pending.queued').length).toBe(0)
    expect(document.querySelectorAll('[data-act="point-queue"]').length).toBe(2)
  })
})

/** @param {import('./contract-types.js').Point} p */
function draftFor(p) {
  return /** @type {import('./contract-types.js').PendingComment} */ ({
    id: 'p1',
    path: p.path,
    line: p.line,
    side: p.side ?? 'new',
    body: pointToMarkdown(p),
    pointFingerprint: p.fingerprint,
    headSha: 'a'.repeat(40),
    createdAt: '2026-09-10T12:00:00.000Z',
    updatedAt: '2026-09-10T12:00:00.000Z',
  })
}
