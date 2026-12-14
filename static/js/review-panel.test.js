// @ts-check
// @vitest-environment happy-dom
import { emptyState } from '../../src/contract/state.js'
import { syntheticArtifact, withMarkdownTitles } from '../../src/testing/synthetic.js'
import { setViewer } from './host.js'
import { refreshReviewPanel, reviewPanelHtml } from './review-panel.js'

const artifact = syntheticArtifact()
const HEAD = 'a'.repeat(40)
const ON = { headSha: HEAD, mergeBaseSha: 'b'.repeat(40) }
const NOW = new Date('2026-09-10T12:00:00.000Z')
const BASE = emptyState(NOW.toISOString())

/**
 * @param {Partial<import('./contract-types.js').PendingComment>} over
 * @returns {import('./contract-types.js').PendingComment}
 */
function draft(over) {
  return {
    id: 'd1',
    path: 'src/app.ts',
    line: 4,
    side: 'new',
    body: 'Mind the guard.',
    headSha: HEAD,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...over,
  }
}

afterEach(() => document.body.replaceChildren())

describe('the review tab', () => {
  it('says how to start a review while nothing waits', () => {
    document.body.innerHTML = reviewPanelHtml(BASE, { on: ON, points: artifact.points, now: NOW })
    expect(document.querySelector('.review-empty')?.textContent).toContain('add to review')
    expect(document.querySelector('[data-act="pending-finish"]')).toBeNull()
  })

  it('lists the drafts by file, with where they sit and where they came from', () => {
    const state = {
      ...BASE,
      pending: [
        draft({ id: 'd1', pointFingerprint: 'fp-1' }),
        draft({
          id: 'd2',
          path: 'src/gone.ts',
          line: 3,
          startLine: 1,
          side: 'old',
          proposalFingerprint: 'x',
        }),
        draft({ id: 'd3', line: 6 }),
        draft({ id: 'd4', line: 7, pointFingerprint: 'fp-unknown' }),
        draft({ id: 'd5', line: 8, pointFingerprint: 'fp-1', proposalFingerprint: 'y' }),
      ],
    }
    document.body.innerHTML = reviewPanelHtml(state, { on: ON, points: artifact.points, now: NOW })
    expect(document.querySelector('.review-head')?.textContent).toContain('5 pending comments')
    expect(document.querySelector('[data-act="pending-finish"]')?.hasAttribute('data-needs-post')).toBe(true)
    expect([...document.querySelectorAll('.review-path')].map(h => h.textContent)).toEqual([
      'src/app.ts',
      'src/gone.ts',
    ])
    const rows = [...document.querySelectorAll('.review-draft')]
    expect(rows.map(r => r.getAttribute('data-pending-id'))).toEqual(['d1', 'd3', 'd4', 'd5', 'd2'])
    expect(rows.map(r => r.querySelector('.review-where .muted')?.textContent)).toEqual([
      '· from the point “Sum instead of product”',
      '· your comment',
      '· from an attention point',
      '· proposed by AI Chat about the point “Sum instead of product”',
      '· proposed by AI Chat',
    ])
    expect(rows[4]?.querySelector('a.loc')?.getAttribute('href')).toBe('#line:src/gone.ts:1-3:old')
    // A draft names its point by the point's title, Markdown rendered.
    document.body.innerHTML = reviewPanelHtml(state, {
      on: ON,
      points: withMarkdownTitles(artifact).points,
      now: NOW,
    })
    expect(document.querySelector('.review-draft .review-where .muted')?.innerHTML).toBe(
      '· from the point “<code>run()</code> sums <strong>twice</strong>”'
    )
    document.body.innerHTML = reviewPanelHtml(state, { on: ON, points: artifact.points, now: NOW })
    expect(rows[0]?.querySelector('a.loc')?.getAttribute('href')).toBe('#line:src/app.ts:4')
    // Each draft keeps the commands it has on the diff.
    expect([...(rows[0]?.querySelectorAll('.pending-cmt button') ?? [])].map(b => b.textContent)).toEqual([
      'edit',
      'delete',
    ])
  })

  it("says on the hosted viewer that the drafts are on GitHub, seen by the reviewer alone, and can't move into the summary", () => {
    const state = {
      ...BASE,
      pending: [draft({ id: 'd1' }), draft({ id: 'old', headSha: 'b'.repeat(40), mergeBaseSha: '' })],
    }
    const render = () => {
      document.body.innerHTML = reviewPanelHtml(state, { on: ON, points: [], now: NOW })
    }
    render()
    expect(document.querySelector('.review-head p')?.textContent).toBe(
      '2 pending comments. Nothing is on GitHub until you submit.'
    )
    expect(document.querySelector('[data-act="pending-to-summary"]')).not.toBeNull()
    setViewer(true)
    try {
      render()
      expect(document.querySelector('.review-head p')?.textContent).toBe(
        '2 pending comments. On GitHub, only you see them until you submit.'
      )
      // GitHub's review has no summary to hold a draft: it posts the draft as an outdated comment.
      expect(document.querySelector('[data-act="pending-to-summary"]')).toBeNull()
      expect(document.querySelector('.review-draft.earlier')?.textContent).not.toContain(' from ')
      expect(document.body.textContent).toContain('GitHub posts them as outdated comments')
    } finally {
      setViewer(false)
    }
  })

  it('keeps drafts of earlier commits apart, to copy or delete', () => {
    const state = { ...BASE, pending: [draft({ id: 'old', headSha: 'b'.repeat(40) })] }
    document.body.innerHTML = reviewPanelHtml(state, { on: ON, points: artifact.points, now: NOW })
    const old = document.querySelector('.review-draft.earlier')
    expect(old?.textContent).toContain('commit bbbbbbb')
    expect(old?.textContent).not.toContain(' from ')
    expect(old?.querySelector('[data-copy]')?.getAttribute('data-copy')).toBe('Mind the guard.')
    expect(old?.querySelector('[data-act="pending-delete"]')).not.toBeNull()
    expect(old?.querySelector('[data-act="pending-edit"]')).toBeNull()
    // A draft of the same commit written from another merge base is an earlier diff too, and says so.
    const rebased = { ...BASE, pending: [draft({ id: 'rebased', mergeBaseSha: 'c'.repeat(40) })] }
    document.body.innerHTML = reviewPanelHtml(rebased, { on: ON, points: artifact.points, now: NOW })
    expect(document.querySelector('.review-draft.earlier')?.textContent).toContain(
      'commit aaaaaaa from ccccccc'
    )
    // Without a commit to compare with, every draft is current.
    document.body.innerHTML = reviewPanelHtml(state, { points: artifact.points, now: NOW })
    expect(document.querySelector('.review-draft.earlier')).toBeNull()
  })

  it('moves an earlier draft to its point while the canvas has it, else into the summary', () => {
    const earlier = { headSha: 'b'.repeat(40) }
    const state = {
      ...BASE,
      pending: [
        draft({ id: 'onPoint', pointFingerprint: 'fp-1', ...earlier }),
        draft({ id: 'pointGone', pointFingerprint: 'fp-gone', ...earlier }),
        draft({ id: 'own', ...earlier }),
        draft({ id: 'moved', inSummary: true, ...earlier }),
      ],
    }
    document.body.innerHTML = reviewPanelHtml(state, { on: ON, points: artifact.points, now: NOW })
    /** @param {string} id */
    const moves = id =>
      Array.from(document.querySelectorAll(`li[data-pending-id="${id}"] [data-act^="pending-to-"]`)).map(b =>
        b.getAttribute('data-act')
      )
    expect(moves('onPoint')).toEqual(['pending-to-point'])
    // The point's line belongs to the canvas on screen, so the move waits for one of the head, as posting does.
    expect(document.querySelector('[data-act="pending-to-point"]')?.hasAttribute('data-needs-post')).toBe(
      true
    )
    expect(moves('pointGone')).toEqual(['pending-to-summary'])
    expect(moves('own')).toEqual(['pending-to-summary'])
    // A draft in the summary is listed under its own heading, with no move left to make.
    const heads = Array.from(document.querySelectorAll('h3')).map(h => h.textContent)
    expect(heads).toEqual(['Written on an earlier diff', 'In the review summary'])
    expect(document.querySelectorAll('ol')[1]?.querySelector('[data-pending-id="moved"]')).not.toBeNull()
    expect(moves('moved')).toEqual([])
  })

  it('redraws only when the drafts change, and keeps the counts up to date', () => {
    document.body.innerHTML =
      '<span class="review-count" data-empty>0</span><button class="review-launcher"></button>' +
      '<section id="review-panel"></section>'
    const ctx = { on: ON, points: artifact.points }
    const state = { ...BASE, pending: [draft({})] }
    refreshReviewPanel(document, state, ctx)
    const count = document.querySelector('.review-count')
    const launcher = document.querySelector('.review-launcher')
    expect(count?.textContent).toBe('1')
    expect(count?.hasAttribute('data-empty')).toBe(false)
    expect(launcher?.textContent).toBe('Your review · 1')
    expect(launcher?.hasAttribute('data-empty')).toBe(false)
    const row = document.querySelector('.review-draft')
    refreshReviewPanel(document, { ...state, rev: 9 }, ctx)
    expect(document.querySelector('.review-draft')).toBe(row)
    refreshReviewPanel(document, { ...state, pending: [draft({ body: 'Edited.' })] }, ctx)
    expect(document.querySelector('.review-draft')).not.toBe(row)
    expect(document.querySelector('.review-draft .pending-cmt > .prose')?.textContent).toContain('Edited.')
    refreshReviewPanel(document, BASE, ctx)
    expect(count?.hasAttribute('data-empty')).toBe(true)
    expect(launcher?.textContent).toBe('Your review')
    expect(launcher?.hasAttribute('data-empty')).toBe(true)
  })

  it('keeps the row of a draft being edited while other drafts come and go', () => {
    document.body.innerHTML = '<section id="review-panel"></section>'
    const ctx = { on: ON, points: artifact.points }
    // Two drafts with the same text on the same commit are still two rows.
    const first = draft({ id: 'd1' })
    const twin = draft({ id: 'd2' })
    refreshReviewPanel(document, { ...BASE, pending: [first, twin] }, ctx)
    const row = document.querySelector('.review-draft[data-pending-id="d1"]')
    row?.insertAdjacentHTML('beforeend', '<div class="composer-box"><textarea>half an edit</textarea></div>')

    refreshReviewPanel(document, { ...BASE, pending: [first, twin, draft({ id: 'd3', line: 9 })] }, ctx)
    expect(document.querySelector('.review-draft[data-pending-id="d1"]')).toBe(row)
    expect(row?.querySelector('textarea')?.value).toBe('half an edit')
    expect(document.querySelectorAll('.review-draft')).toHaveLength(3)

    refreshReviewPanel(document, { ...BASE, pending: [first] }, ctx)
    expect(document.querySelector('.review-draft[data-pending-id="d1"]')).toBe(row)
    expect(document.querySelectorAll('.review-draft')).toHaveLength(1)
  })

  it('gives the focus and the selection back to a draft being edited when another draft changes', () => {
    document.body.innerHTML = '<section id="review-panel"></section>'
    const ctx = { on: ON, points: artifact.points }
    const first = draft({ id: 'd1' })
    refreshReviewPanel(document, { ...BASE, pending: [first] }, ctx)
    const row = document.querySelector('.review-draft[data-pending-id="d1"]')
    row?.insertAdjacentHTML('beforeend', '<div class="composer-box"><textarea>half an edit</textarea></div>')
    const input = /** @type {HTMLTextAreaElement} */ (row?.querySelector('textarea'))
    input.focus()
    input.setSelectionRange(2, 6)

    refreshReviewPanel(document, { ...BASE, pending: [first, draft({ id: 'd2', line: 9 })] }, ctx)
    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 6])

    // A focused command keeps the focus too; a row that is gone takes its focus with it.
    const command = /** @type {HTMLButtonElement} */ (row?.querySelector('[data-act="pending-delete"]'))
    command.focus()
    refreshReviewPanel(document, { ...BASE, pending: [first] }, ctx)
    expect(document.activeElement).toBe(command)
    refreshReviewPanel(document, BASE, ctx)
    expect(document.activeElement).not.toBe(command)
  })

  it('updates the counts on a page without the tab', () => {
    document.body.innerHTML = '<span class="review-count">0</span>'
    refreshReviewPanel(document, { ...BASE, pending: [draft({})] }, { on: ON, points: [] })
    expect(document.querySelector('.review-count')?.textContent).toBe('1')
  })
})
