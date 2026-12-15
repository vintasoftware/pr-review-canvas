// @ts-check
// @vitest-environment happy-dom
// Header, overview, empty state, and AI Chat shell over the synthetic bundle.
import { emptyState } from '../../src/contract/state.js'
import { UNKNOWN_CAPABILITIES } from '../../src/host/capabilities.js'
import { mapReviewComment } from '../../src/github/comments.js'
import { GH_ISSUE_COMMENTS, GH_REVIEW_COMMENTS, syntheticArtifact } from '../../src/testing/synthetic.js'
import { opensBackground } from './background-mode.js'
import { renderChatShell } from './chat.js'
import { fullDate } from './dom.js'
import { setHost, setViewer } from './host.js'
import { drawnCanvas } from './layers.js'
import {
  carriedOverBarHtml,
  renderEmptyState,
  renderStaleState,
  sharedCanvasCalloutHtml,
  staleBarHtml,
} from './empty-state.js'
import {
  bareHeaderHtml,
  generateCommand,
  progressHtml,
  refreshProgress,
  renderHeader,
  riskLineHtml,
  statePill,
} from './header.js'
import { backgroundHtml, conversationHtml, renderOverview, summaryHtml } from './overview.js'
import { setAuthorSignOffReason } from './signoff.js'
import { foldLevelControlHtml, foldLevelHint, refreshFoldLevel } from './reading-level.js'

/** @typedef {import('./contract-types.js').PrBundle} PrBundle */

const NOW = new Date('2026-09-10T12:00:00.000Z')

/**
 * @param {{ [K in keyof PrBundle]?: PrBundle[K] | undefined }} [over]
 * @returns {PrBundle}
 */
function bundle(over = {}) {
  const artifact = syntheticArtifact()
  /** @type {PrBundle} */
  const base = {
    status: 'ready',
    pr: artifact.pr,
    files: artifact.files,
    derivable: true,
    artifact,
    canvas: { headSha: artifact.pr.headSha, source: 'local', manifest: null },
    skillCommand: '/pr-review-canvas 42 --force',
    coverage: null,
    comments: {
      fetchedAt: NOW.toISOString(),
      headSha: artifact.pr.headSha,
      reviewComments: [],
      issueComments: [
        {
          id: 2001,
          author: 'ci-bot[bot]',
          body: 'Coverage 99%',
          createdAt: '2026-09-09T11:00:00Z',
          updatedAt: '2026-09-09T11:00:00Z',
          url: 'u1',
        },
        {
          id: 2002,
          author: 'reviewer',
          body: 'Looks **good**',
          createdAt: '2026-09-09T12:00:00Z',
          updatedAt: '2026-09-09T12:00:00Z',
          url: 'u2',
        },
      ],
    },
    state: emptyState(NOW.toISOString()),
    capabilities: UNKNOWN_CAPABILITIES,
    chat: { enabled: true, acpx: true },
    largePr: false,
    selfReview: false,
    authorSignOffReason: null,
    mentionCanvas: true,
    canvasComment: true,
    warnings: [],
  }
  const merged = { ...base, ...over }
  for (const key of Object.keys(merged)) {
    if (merged[/** @type {keyof PrBundle} */ (key)] === undefined) {
      delete merged[/** @type {keyof PrBundle} */ (key)]
    }
  }
  return /** @type {PrBundle} */ (merged)
}

describe('review history', () => {
  it('shows outdated threads and their replies below review history, excluding current threads', () => {
    const data = bundle()
    data.comments.reviewComments = GH_REVIEW_COMMENTS.map(comment => mapReviewComment(comment, new Set()))
    const root = data.comments.reviewComments.find(comment => comment.outdated)
    if (!root) throw new Error('Missing outdated fixture')
    data.comments.reviewComments.push({
      ...root,
      id: 9999,
      inReplyToId: root.id,
      body: 'Outdated reply',
      resolved: true,
    })
    data.comments.reviews = [{ ...root, state: 'APPROVED', body: '' }]
    document.body.innerHTML = renderOverview(data, { paths: new Set(), now: NOW })
    const section = document.querySelector('.outdated-comments')
    expect(document.querySelector('.review-history')?.nextElementSibling).toBe(section)
    expect(section?.querySelector('summary')?.textContent).toContain('Outdated comments · 2')
    expect(section?.querySelectorAll('.cmt')).toHaveLength(2)
    expect(section?.textContent).toContain('src/app.ts:2 (original) · resolved')
    expect(section?.textContent).toContain('Outdated remark')
    expect(section?.textContent).toContain('Outdated reply')
    expect(section?.textContent).not.toContain('Why not')
    expect(section?.querySelector('a')?.getAttribute('href')).toBe(root.url)

    data.comments.reviewComments = data.comments.reviewComments.filter(comment => !comment.outdated)
    document.body.innerHTML = renderOverview(data, { paths: new Set(), now: NOW })
    expect(document.querySelector('.outdated-comments')).toBeNull()
  })

  it('hides empty commented events and retains written reviews and decisions', () => {
    const data = bundle()
    data.comments.reviews = [
      { state: 'COMMENTED', body: '' },
      { state: 'COMMENTED', body: ' \n\t' },
      { state: 'COMMENTED', body: 'Please check the migration.' },
      { state: 'APPROVED', body: '' },
      { state: 'CHANGES_REQUESTED', body: '' },
      { state: 'DISMISSED', body: '' },
    ].map((review, id) => ({
      id,
      author: 'reviewer',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      url: `https://github.com/acme/widgets/pull/42#pullrequestreview-${id}`,
      ...review,
    }))
    document.body.innerHTML = renderOverview(data, { paths: new Set(), now: NOW })
    const history = document.querySelector('.review-history')
    expect(history?.querySelector('summary')?.textContent).toContain('Review history · 4')
    expect([...document.querySelectorAll('.review-entry .pill')].map(el => el.textContent)).toEqual([
      'commented',
      'approved',
      'changes requested',
      'dismissed',
    ])
    expect(history?.textContent).toContain('Please check the migration.')
    expect(history?.textContent).not.toContain('Coverage 99%')
    expect(document.querySelector('.conversation')?.textContent).toContain('Coverage 99%')

    data.comments.reviews = data.comments.reviews.slice(0, 2)
    document.body.innerHTML = renderOverview(data, { paths: new Set(), now: NOW })
    expect(document.querySelector('.review-history')).toBeNull()
  })
})

describe('header', () => {
  it('links the wordmark to the project list, and names the project next to it with a link home', () => {
    document.body.innerHTML = renderHeader(bundle(), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
      project: { slug: 'acme/widgets~fix', home: '/r/acme/widgets~fix/' },
    })
    const wordmark = document.querySelector('a.brand-wordmark')
    expect(wordmark?.getAttribute('href')).toBe('/')
    expect(wordmark?.getAttribute('title')).toBe('All projects')
    const project = document.querySelector('.brand a.mono.muted')
    expect(project?.getAttribute('href')).toBe('/r/acme/widgets~fix/')
    expect(project?.textContent).toBe('acme/widgets~fix')
    expect(document.querySelector('.brand span.mono.muted')).toBeNull()
  })

  it('shows the host next to the wordmark when the page has no project', () => {
    document.body.innerHTML = renderHeader(bundle(), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
      project: undefined,
    })
    expect(document.querySelector('.brand span.mono.muted')?.textContent).toBe('localhost:3010')
    expect(document.querySelector('.brand a.mono.muted')).toBeNull()
    document.body.innerHTML = bareHeaderHtml({ host: 'localhost:3010', theme: 'dark', skin: 'olive' })
    expect(document.querySelector('.brand span.mono.muted')?.textContent).toBe('localhost:3010')
  })

  it('escapes the project name and its link', () => {
    document.body.innerHTML = renderHeader(bundle(), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
      project: { slug: 'acme/<b>"x', home: '/r/acme/<b>"x/' },
    })
    const project = document.querySelector('.brand a.mono.muted')
    expect(project?.textContent).toBe('acme/<b>"x')
    expect(project?.getAttribute('href')).toBe('/r/acme/<b>"x/')
    expect(document.querySelector('.brand b')).toBeNull()
  })

  it('keeps the wordmark and the project link on a page whose review did not load', () => {
    document.body.innerHTML = bareHeaderHtml({
      host: 'localhost:3010',
      project: { slug: 'acme/widgets', home: '/r/acme/widgets/' },
      theme: 'dark',
      skin: 'olive',
    })
    expect(document.querySelector('a.brand-wordmark')?.getAttribute('href')).toBe('/')
    expect(document.querySelector('.brand a.mono.muted')?.getAttribute('href')).toBe('/r/acme/widgets/')
    expect([...document.querySelectorAll('.hdr button')].map(b => b.textContent)).toEqual([
      'skin: olive',
      'theme: dark',
    ])
  })

  it('shows the coverage pill with the canvas on screen, and none without coverage or a canvas', () => {
    const options = {
      host: 'localhost:3010',
      theme: /** @type {const} */ ('auto'),
      skin: /** @type {const} */ ('terminal'),
      now: NOW,
    }
    /** @type {import('./contract-types.js').CanvasCoverage} */
    const coverage = {
      version: 1,
      collectedAt: '2026-09-10T11:00:00.000Z',
      tools: ['lcov'],
      reports: ['lcov.info'],
      files: { 'src/app.ts': { source: 'report', status: 'ok', lines: [2, 2], states: 'cu', hits: [1, 0] } },
    }
    document.body.innerHTML = renderHeader(bundle({ coverage }), options)
    expect(document.querySelector('.meta .pill.cov-pill')?.textContent).toBe('coverage 1/2')
    document.body.innerHTML = renderHeader(bundle(), options)
    expect(document.querySelector('.cov-pill')).toBeNull()
    document.body.innerHTML = renderHeader(
      bundle({ coverage, status: 'missing', artifact: undefined }),
      options
    )
    expect(document.querySelector('.cov-pill')).toBeNull()
  })

  it('renders brand, commands, title, meta, risk line, progress, and the sign-off gate for a ready bundle', () => {
    document.body.innerHTML = renderHeader(bundle(), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    const hdr = document.querySelector('header.hdr')
    expect(hdr?.querySelector('.brand-wordmark')?.textContent).toBe('PR review canvas')
    expect(hdr?.querySelector('a.brand-wordmark')?.getAttribute('href')).toBe('/')
    expect([...(hdr?.querySelectorAll('.hdr-actions .cmd') ?? [])].map(b => b.textContent)).toEqual([
      'regenerate',
      'export zip',
      'refresh',
      'settings',
      'help',
      'layout: unified',
      'skin: terminal',
      'theme: auto',
    ])
    // Every header command works on a ready bundle with acpx installed.
    expect([...(hdr?.querySelectorAll('.hdr-actions .cmd:disabled') ?? [])].map(b => b.textContent)).toEqual(
      []
    )
    // Without acpx or chat, settings still holds the reading level a review opens at.
    document.body.innerHTML = renderHeader(bundle({ chat: { enabled: false, acpx: false } }), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(document.querySelector('#settings')?.hasAttribute('disabled')).toBe(false)
    document.body.innerHTML = renderHeader(bundle(), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(hdr?.querySelector('#export-zip')?.hasAttribute('disabled')).toBe(false)
    expect(hdr?.querySelector('#regenerate')?.hasAttribute('disabled')).toBe(false)
    expect(hdr?.querySelector('h1')?.textContent).toBe('#42feat: add b')
    expect(hdr?.querySelector('.title a.cmd')?.getAttribute('href')).toBe(
      'https://github.com/acme/widgets/pull/42'
    )
    expect(hdr?.querySelector('.meta .pill.open')?.textContent).toBe('open')
    expect(hdr?.querySelector('.diffstat')?.textContent).toBe('+7 −5 (code +5 −4 · tests +2 −1)')
    expect(hdr?.querySelector('.pill.agent')?.textContent).toBe('canvas by claude · claude-opus-4-1')
    // The relative time shows the full date on hover.
    const generated = hdr?.querySelector('.pill.agent + span')
    expect(generated?.textContent).toMatch(/^generated /)
    expect(generated?.getAttribute('title')).toBe(fullDate(syntheticArtifact().generatedAt))
    expect(hdr?.querySelector('.touches')?.textContent).toBe('touches:schema')
    expect(hdr?.querySelector('.ptext')?.textContent).toBe('0 of 1 layers reviewed')
    expect(hdr?.querySelector('.pline span')?.getAttribute('style')).toBe('width:0%')
    expect([...(hdr?.querySelectorAll('.signoff .cmd') ?? [])].map(b => b.textContent)).toEqual([
      'approve on github',
      'request changes',
      'comment',
    ])
    // Approve waits for every layer; request changes is allowed at any time.
    expect([...(hdr?.querySelectorAll('.signoff .cmd:disabled') ?? [])].map(b => b.textContent)).toEqual([
      'approve on github',
    ])
    expect(hdr?.querySelector('#approve')?.getAttribute('title')).toBe(
      '1 layer is not reviewed yet: Run path'
    )
    expect(hdr?.querySelector('.stripe')).not.toBeNull()
    // A normal change set says nothing about caps.
    expect(hdr?.querySelector('.notice.large-pr')).toBeNull()
  })

  it('leaves out when the canvas was generated if its time does not parse', () => {
    const b = bundle()
    if (b.artifact === undefined) throw new Error('fixture has a canvas')
    b.artifact.generatedAt = 'not a date'
    document.body.innerHTML = renderHeader(b, {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    const meta = document.querySelector('.hdr .meta')
    expect(meta?.querySelector('.pill.agent')?.textContent).toBe('canvas by claude · claude-opus-4-1')
    expect(meta?.querySelector('.pill.agent + span')).toBeNull()
    expect(meta?.textContent).not.toContain('generated')
  })

  it('says the canvas was capped when the change set is large, on every screen', () => {
    document.body.innerHTML = renderHeader(bundle({ largePr: true }), {
      host: 'h',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(document.querySelector('.notice.large-pr')?.textContent).toBe(
      'Large change set: the canvas keeps at most 6 annotations per file and 12 attention points, ' +
        'and diffs were not inlined for the generator.'
    )
    document.body.innerHTML = renderHeader(
      bundle({ largePr: true, status: 'missing', artifact: undefined }),
      {
        host: 'h',
        theme: 'auto',
        skin: 'terminal',
        now: NOW,
      }
    )
    expect(document.querySelector('.notice.large-pr')).not.toBeNull()
  })

  it('omits the agent pill, risk line, and progress when there is no canvas', () => {
    document.body.innerHTML = renderHeader(bundle({ status: 'missing', artifact: undefined }), {
      host: 'h',
      theme: 'dark',
      skin: 'github',
      now: NOW,
    })
    expect(document.querySelector('.pill.agent')).toBeNull()
    // With an agent, the header generates the first canvas; without one, it has nothing to regenerate.
    expect(document.querySelector('#regenerate')?.textContent).toBe('generate')
    expect(document.querySelector('#regenerate')?.hasAttribute('disabled')).toBe(false)
    document.body.innerHTML = renderHeader(
      bundle({ status: 'missing', artifact: undefined, chat: { enabled: false, acpx: false } }),
      { host: 'h', theme: 'dark', skin: 'github', now: NOW }
    )
    expect(document.querySelector('#regenerate')?.textContent).toBe('regenerate')
    expect(document.querySelector('#regenerate')?.hasAttribute('disabled')).toBe(true)
    expect(document.querySelector('.touches')).toBeNull()
    expect(document.querySelector('.progress')).toBeNull()
    expect(document.querySelector('#theme-toggle')?.textContent).toBe('theme: dark')
    expect(document.querySelector('#skin-toggle')?.textContent).toBe('skin: github')
  })

  it('shows draft, merged, and reviewed progress', () => {
    const pr = syntheticArtifact().pr
    expect(statePill({ ...pr, draft: true })).toBe('<span class="pill draft">draft</span>')
    expect(statePill({ ...pr, state: 'merged' })).toBe('<span class="pill merged">merged</span>')
    expect(riskLineHtml([])).toBe('')
    expect(riskLineHtml([{ label: 'auth', source: 'model', reason: 'touches tokens' }])).toBe(
      '<p class="touches"><span>touches:</span><span class="pill risk model" title="touches tokens">auth</span></p>'
    )
    const state = { ...emptyState('x'), reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
    document.body.innerHTML = renderHeader(bundle({ state }), {
      host: 'h',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(document.querySelector('.ptext')?.textContent).toBe('1 of 1 layers reviewed')
    const artifact = syntheticArtifact()
    artifact.generator = { agent: 'codex', harness: 'codex', attempts: 1 }
    document.body.innerHTML = renderHeader(bundle({ artifact }), {
      host: 'h',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(document.querySelector('.pill.agent')?.textContent).toBe('canvas by codex')
  })

  it('redraws the line, its text, and the approve gate from the state', () => {
    const artifact = syntheticArtifact()
    const base = emptyState('x')
    document.body.innerHTML = `<div id="root">${progressHtml(artifact, base)}<nav class="rail"></nav></div>`
    const root = document.querySelector('#root')
    if (!(root instanceof HTMLElement)) {
      throw new Error('no root')
    }
    expect(root.querySelector('#approve')?.hasAttribute('disabled')).toBe(true)
    const done = { ...base, reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
    expect(refreshProgress(root, artifact, done)).toEqual({ done: 1, total: 1, percent: 100 })
    expect(root.querySelector('.ptext')?.textContent).toBe('1 of 1 layers reviewed')
    expect(root.querySelector('.pline')?.getAttribute('aria-valuenow')).toBe('1')
    expect(root.querySelector('.pline span')?.getAttribute('style')).toContain('100%')
    const approve = root.querySelector('#approve')
    expect(approve?.hasAttribute('disabled')).toBe(false)
    expect(approve?.getAttribute('title')).toBe('Write and preview an approving review on GitHub')
    expect(root.querySelector('.tree')).not.toBeNull()
    // Marking it open again puts the gate and its reason back.
    refreshProgress(root, artifact, base)
    expect(root.querySelector('#approve')?.getAttribute('title')).toBe(
      '1 layer is not reviewed yet: Run path'
    )
  })

  describe('when the reader opened the pull request', () => {
    const REASON = 'You opened this pull request. Sign-off comes from another reviewer.'
    beforeEach(() => setAuthorSignOffReason(REASON))
    afterEach(() => setAuthorSignOffReason(null))

    /** @param {import('./contract-types.js').PrState} state */
    function drawProgress(state) {
      document.body.innerHTML = `<div id="root">${progressHtml(syntheticArtifact(), state)}<nav class="rail"></nav></div>`
      const root = document.querySelector('#root')
      if (!(root instanceof HTMLElement)) {
        throw new Error('no root')
      }
      return root
    }

    it('disables approve and request changes with the one reason, and leaves comment on', () => {
      const root = drawProgress(emptyState('x'))
      for (const id of ['#approve', '#request-changes']) {
        const el = root.querySelector(id)
        expect(el?.hasAttribute('disabled')).toBe(true)
        // The author's reason replaces the layer reason.
        expect(el?.getAttribute('data-disabled-reason')).toBe(REASON)
        expect(el?.getAttribute('title')).toBe(REASON)
      }
      const comment = root.querySelector('#comment-review')
      expect(comment?.hasAttribute('disabled')).toBe(false)
      expect(comment?.hasAttribute('data-disabled-reason')).toBe(false)
    })

    it('keeps the reason when the approve command is redrawn after every layer is reviewed', () => {
      const artifact = syntheticArtifact()
      const base = emptyState('x')
      const root = drawProgress(base)
      const done = { ...base, reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
      refreshProgress(root, artifact, done)
      expect(root.querySelector('#approve')?.getAttribute('data-disabled-reason')).toBe(REASON)
      expect(root.querySelector('#approve')?.hasAttribute('disabled')).toBe(true)
      refreshProgress(root, artifact, base)
      expect(root.querySelector('#approve')?.getAttribute('title')).toBe(REASON)
      expect(root.querySelector('#request-changes')?.getAttribute('title')).toBe(REASON)
    })
  })

  it('leaves request changes on for a reader who did not open the pull request', () => {
    document.body.innerHTML = progressHtml(syntheticArtifact(), emptyState('x'))
    const changes = document.querySelector('#request-changes')
    expect(changes?.hasAttribute('disabled')).toBe(false)
    expect(changes?.getAttribute('title')).toBe('Write and preview a review requesting changes on GitHub')
  })

  it('changes nothing on a page that has no progress line', () => {
    document.body.innerHTML = '<div id="bare"></div>'
    const root = document.querySelector('#bare')
    if (!(root instanceof HTMLElement)) {
      throw new Error('no root')
    }
    expect(refreshProgress(root, syntheticArtifact(), emptyState('x'))).toEqual({
      done: 0,
      total: 1,
      percent: 0,
    })
  })
  it('keeps export and regenerate live on a stale canvas, where generating updates it', () => {
    document.body.innerHTML = renderHeader(bundle({ status: 'stale' }), {
      host: 'localhost:3010',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(document.querySelector('#export-zip')?.hasAttribute('disabled')).toBe(false)
    expect(document.querySelector('#regenerate')?.hasAttribute('disabled')).toBe(false)
    expect(document.querySelector('#regenerate')?.textContent).toBe('update')
  })

  it('offers the reading level and names the generator on an outdated canvas once the reader opens it', () => {
    const opts = {
      host: 'localhost:3010',
      theme: /** @type {const} */ ('auto'),
      skin: /** @type {const} */ ('terminal'),
      now: NOW,
    }
    document.body.innerHTML = renderHeader(bundle({ status: 'stale' }), opts)
    expect(document.querySelector('#fold-level')).toBeNull()
    expect(document.querySelector('.pill.agent')).toBeNull()
    const stale = bundle({ status: 'stale' })
    document.body.innerHTML = renderHeader(stale, { ...opts, drawn: drawnCanvas(stale, true) })
    expect(document.querySelector('#fold-level')).not.toBeNull()
    // The canvas on screen says who generated it and when, as a current one does.
    expect(document.querySelector('.pill.agent')?.textContent).toBe('canvas by claude · claude-opus-4-1')
    expect(document.querySelector('.pill.agent + span')?.textContent).toMatch(/^generated /)
    // The review's progress belongs to the current head, so it stays off.
    expect(document.querySelector('.ptext')).toBeNull()
  })

  it('names the generate command for what it does, and falls back to regenerate without an agent', () => {
    const noAgent = { enabled: false, acpx: false }
    expect(generateCommand(bundle(), true)).toEqual({
      label: 'regenerate',
      title: 'Generate the canvas of this PR again from a blank page',
      disabled: false,
    })
    expect(generateCommand(bundle({ status: 'missing', local: 'branch' }), false)).toEqual({
      label: 'generate',
      title: 'Generate a canvas for this local work',
      disabled: false,
    })
    expect(generateCommand(bundle({ status: 'stale' }), true).title).toBe(
      'Update the canvas of this PR for its current head'
    )
    expect(generateCommand(bundle({ status: 'stale', chat: noAgent }), true)).toEqual({
      label: 'regenerate',
      title: 'Generate a new canvas for this PR',
      disabled: false,
    })
    expect(generateCommand(bundle({ status: 'missing', chat: noAgent }), false).disabled).toBe(true)
  })

  it('drops the forge link and speaks of local work when the canvas has no pull request', () => {
    const artifact = syntheticArtifact()
    document.body.innerHTML = renderHeader(
      bundle({
        local: 'uncommitted',
        pr: { ...artifact.pr, number: null, url: '', state: 'uncommitted' },
      }),
      { host: 'localhost:3010', theme: 'auto', skin: 'terminal', now: NOW }
    )
    const hdr = document.querySelector('header.hdr')
    expect(hdr?.querySelector('h1')?.textContent).toBe('feat: add b')
    expect(hdr?.querySelector('.title a.cmd')).toBeNull()
    expect(hdr?.querySelector('#refresh')?.getAttribute('title')).toBe(
      'Snapshot the working tree again and redraw'
    )
    expect(hdr?.querySelector('#regenerate')?.getAttribute('title')).toBe(
      'Generate the canvas of this local work again from a blank page'
    )
    expect(hdr?.querySelector('.pill')?.textContent).toBe('uncommitted')
  })
})

describe('overview', () => {
  const paths = new Set(['src/app.ts'])

  it('renders the summary as one prose block with its links, headings demoted', () => {
    document.body.innerHTML = summaryHtml(syntheticArtifact().summary, paths)
    expect(document.querySelector('.summary.prose a[href="#hunk:src/app.ts#1"]')?.textContent).toBe('app.ts')
    expect(summaryHtml('plain summary', paths)).toBe(
      '<div class="summary prose"><p>plain summary</p>\n</div>'
    )
    document.body.innerHTML = summaryHtml('## Heading\n\nbody', paths)
    expect(document.querySelector('.summary h4')?.textContent).toBe('Heading')
  })

  it('opens Background according to the reader and PR author, even on an older canvas', () => {
    const reviewer = bundle({ capabilities: { ...UNKNOWN_CAPABILITIES, login: 'reviewer' } })
    const author = bundle({ status: 'stale', capabilities: { ...UNKNOWN_CAPABILITIES, login: 'OctoCat' } })
    const local = { ...reviewer, local: /** @type {const} */ ('branch') }
    expect(opensBackground('off', reviewer)).toBe(false)
    expect(opensBackground('others', reviewer)).toBe(true)
    expect(opensBackground('others', author)).toBe(false)
    expect(opensBackground('others', bundle())).toBe(false)
    expect(opensBackground('others', local)).toBe(false)
    expect(opensBackground('all', author)).toBe(true)
    expect(opensBackground('all', local)).toBe(true)
  })

  it('renders the background closed, with escaped topics, kinds, and safe links', () => {
    expect(backgroundHtml([], paths)).toBe('')
    document.body.innerHTML = backgroundHtml(
      [
        {
          topic: '<Hooks>',
          kind: 'framework',
          explanation: 'Used in [the app](#file:src/app.ts). See [docs](https://example.com/hooks).',
        },
        { topic: 'Retry', kind: 'concept', explanation: 'Try again.' },
      ],
      paths
    )
    const details = document.querySelector('details.background')
    expect(details?.hasAttribute('open')).toBe(false)
    expect(details?.querySelector('summary .chev + span')?.textContent).toBe('Background · 2 topics')
    const items = [...document.querySelectorAll('.background-topics > li')]
    expect(items.map(li => li.querySelector('strong')?.textContent)).toEqual(['<Hooks>', 'Retry'])
    expect(items.map(li => li.querySelector('.pill')?.textContent)).toEqual(['framework', 'concept'])
    expect(items[0]?.querySelector('a[href="#file:src/app.ts"]')).not.toBeNull()
    const external = items[0]?.querySelector('a[href="https://example.com/hooks"]')
    expect(external?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(external?.getAttribute('target')).toBe('_blank')
    document.body.innerHTML = backgroundHtml([{ topic: 'One', kind: 'tool', explanation: 'x' }], paths)
    expect(document.querySelector('details.background summary .chev + span')?.textContent).toBe(
      'Background · 1 topic'
    )
  })

  it('places the background after the summary in the overview, only when the canvas has one', () => {
    document.body.innerHTML = renderOverview(bundle(), { paths, now: NOW })
    expect(document.querySelector('#overview details.background')).toBeNull()
    const withTopics = bundle()
    if (!withTopics.artifact) throw new Error('no artifact')
    withTopics.artifact.background = [{ topic: 'Retry', kind: 'concept', explanation: 'Try again.' }]
    document.body.innerHTML = renderOverview(withTopics, { paths, now: NOW, backgroundOpen: true })
    expect(document.querySelector('details.background')?.hasAttribute('open')).toBe(true)
    const order = [...document.querySelectorAll('#overview > *')].map(el => el.className)
    expect(order.indexOf('background')).toBe(order.indexOf('pr-desc') - 1)
  })

  it('renders the conversation with bots collapsed and a comment command', () => {
    document.body.innerHTML = conversationHtml(bundle().comments.issueComments, NOW)
    expect(document.querySelector('details.pr-conversation > summary .chev + span')?.textContent).toBe(
      'Conversation · 2'
    )
    expect(document.querySelector('details.pr-conversation')?.hasAttribute('open')).toBe(false)
    expect(document.querySelector('.cmt .who b')?.textContent).toBe('reviewer')
    expect(document.querySelector('.cmt .prose strong')?.textContent).toBe('good')
    expect(document.querySelector('details.bots summary .chev + span')?.textContent).toBe('1 bot comment')
    expect(document.querySelector('details.bots summary > .chev')?.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelector('details.bots')?.hasAttribute('open')).toBe(false)
    expect(document.querySelector('details.bots summary .cmd')).toBeNull()
    expect(document.querySelector('button.cmd[data-act="pr-comment"]')?.textContent).toBe('comment')
    document.body.innerHTML = conversationHtml([], NOW)
    expect(document.querySelector('p.muted')?.textContent).toBe('No PR-level comments yet.')
    document.body.innerHTML = conversationHtml(
      GH_ISSUE_COMMENTS.map(c => ({
        id: c.id,
        author: c.user.login,
        body: c.body ?? '',
        createdAt: c.created_at,
        updatedAt: c.created_at,
        url: c.html_url,
      })),
      NOW
    )
    expect(document.querySelector('details.bots summary .chev + span')?.textContent).toBe('1 bot comment')
    const two = bundle().comments.issueComments.map(c => ({ ...c, author: 'x[bot]' }))
    document.body.innerHTML = conversationHtml(two, NOW)
    expect(document.querySelector('details.bots summary .chev + span')?.textContent).toBe('2 bot comments')
  })

  it('assembles the overview panel with the sevsum linking to layers, description, and conversation, and no point cards', () => {
    document.body.innerHTML = renderOverview(bundle(), { paths, now: NOW })
    const panel = document.querySelector('section.panel#overview')
    expect(panel?.querySelector('.panel-h h2')?.textContent).toBe('Overview')
    expect([...(panel?.querySelectorAll('.sevsum > a') ?? [])].map(a => a.getAttribute('href'))).toEqual([
      '#layer-run-path',
      '#layer-other',
      '#layer-other',
    ])
    expect(panel?.querySelector('.findings')).toBeNull()
    expect(panel?.querySelector('details.pr-conversation summary .chev + span')?.textContent).toBe(
      'Conversation · 2'
    )
    expect(panel?.querySelector('details.pr-desc summary .chev + span')?.textContent).toBe(
      'PR description (from GitHub)'
    )
    setHost({ kind: 'gitlab', label: 'GitLab', webBase: 'https://gitlab.example.com' })
    try {
      document.body.innerHTML = renderOverview(bundle(), { paths, now: NOW })
      expect(document.querySelector('details.pr-desc summary .chev + span')?.textContent).toBe(
        'PR description (from GitLab)'
      )
    } finally {
      setHost(undefined)
    }
    expect(panel?.querySelector('details.pr-desc summary > .chev')?.getAttribute('aria-hidden')).toBe('true')
    expect(panel?.querySelector('details.pr-desc')?.hasAttribute('open')).toBe(false)
    expect(panel?.querySelector('details.pr-desc summary .cmd')).toBeNull()
    expect(panel?.querySelector('details.pr-desc a.loc')?.getAttribute('href')).toBe('#line:src/app.ts:4')
    const noBody = bundle()
    noBody.pr = { ...noBody.pr, body: '  ' }
    document.body.innerHTML = renderOverview(noBody, { paths, now: NOW })
    expect(document.querySelector('.pr-desc.muted')?.textContent).toBe('No PR description.')
    document.body.innerHTML = renderOverview(bundle({ artifact: undefined }), { paths, now: NOW })
    expect(document.querySelector('.summary')).toBeNull()
    expect(document.querySelector('.sevsum')).toBeNull()
  })
})

describe('empty state', () => {
  it('shows the skill command with one filled copy command, a live drop zone, and no callout', () => {
    document.body.innerHTML = renderEmptyState(
      bundle({
        status: 'missing',
        artifact: undefined,
        skillCommand: '/pr-review-canvas 42',
        chat: { enabled: false, acpx: false },
      })
    )
    expect(document.querySelector('#generate-start')).toBeNull()
    expect(document.querySelector('.cmdbox code')?.textContent).toBe('/pr-review-canvas 42')
    const copy = document.querySelector('.cmdbox .cmd.fill')
    expect(copy?.textContent).toBe('copy')
    expect(copy?.getAttribute('data-copy')).toBe('/pr-review-canvas 42')
    expect(document.querySelectorAll('.cmd.fill').length).toBe(1)
    expect(document.querySelector('.drop input')?.hasAttribute('disabled')).toBe(false)
    expect(document.querySelector('.callout')).toBeNull()
  })

  it('makes generate the filled command when an agent can run, and keeps the skill command to copy', () => {
    document.body.innerHTML = renderEmptyState(
      bundle({ status: 'missing', artifact: undefined, skillCommand: '/pr-review-canvas 42' })
    )
    const fills = document.querySelectorAll('.cmd.fill')
    expect(fills.length).toBe(1)
    expect(fills[0]?.id).toBe('generate-start')
    expect(document.querySelector('[data-copy]')?.getAttribute('data-copy')).toBe('/pr-review-canvas 42')
    expect(document.querySelector('.hint')?.textContent).toMatch(/^Or run this/)
  })

  it('renders the shared-canvas callout in both states', () => {
    const shared = {
      url: 'https://github.com/x.zip',
      name: 'pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip',
      namesHead: true,
      downloadable: true,
    }
    expect(sharedCanvasCalloutHtml(bundle({ sharedCanvas: shared }))).toBe('')
    const failed = sharedCanvasCalloutHtml(
      bundle({ sharedCanvas: { ...shared, downloadable: false, reason: 'auth-required' } })
    )
    expect(failed).toContain('callout warn')
    expect(failed).toContain('auth-required')
    expect(failed).toContain('id="fetch-shared"')
    expect(sharedCanvasCalloutHtml(bundle({ sharedCanvas: { ...shared, downloadable: false } }))).toContain(
      '(unknown)'
    )
    expect(sharedCanvasCalloutHtml(bundle())).toBe('')
  })
  it('keeps the stale screen readable when the bundle names no older commit', () => {
    const stale = renderStaleState(bundle({ status: 'stale' }))
    expect(stale).toContain('Canvas is outdated')
    expect(stale).toContain('<p class="hint"></p>')
  })

  it('offers the drop zone on the stale screen of a pull request', () => {
    const stale = renderStaleState(
      bundle({
        status: 'stale',
        stale: {
          canvasHeadSha: 'a'.repeat(40),
          currentHeadSha: 'b'.repeat(40),
          relation: 'ancestor',
          commitsBehind: 3,
        },
      })
    )
    expect(stale).toContain('3 commits behind the head bbbbbbb')
    expect(stale).toContain('id="view-stale"')
    expect(stale).toContain('Drop a canvas zip here')
  })

  it('names the branch review on its own empty screen', () => {
    expect(
      renderEmptyState(
        bundle({
          status: 'missing',
          artifact: undefined,
          local: 'branch',
          skillCommand: '/pr-review-canvas branch',
        })
      )
    ).toContain('No review canvas for this branch yet')
  })

  it('leaves the canvas transfer out of a local review and says whose work it is', () => {
    const local = renderEmptyState(
      bundle({
        status: 'missing',
        artifact: undefined,
        local: 'uncommitted',
        skillCommand: '/pr-review-canvas uncommitted',
      })
    )
    expect(local).toContain('No review canvas for your uncommitted work yet')
    expect(local).toContain('/pr-review-canvas uncommitted')
    expect(local).not.toContain('drop')

    const stale = renderStaleState(
      bundle({
        status: 'stale',
        local: 'uncommitted',
        stale: { canvasHeadSha: 'a'.repeat(40), currentHeadSha: 'b'.repeat(40), relation: 'unrelated' },
      })
    )
    expect(stale).toContain('your work has moved on to bbbbbbb')
    expect(stale).not.toContain('drop')
    expect(
      staleBarHtml(
        { canvasHeadSha: 'a'.repeat(40), currentHeadSha: 'b'.repeat(40), relation: 'unrelated' },
        'uncommitted'
      )
    ).toContain('your work has moved on')
  })
})

describe('chat shell', () => {
  it('renders the live pane, or nothing when chat is off', () => {
    document.body.innerHTML = renderChatShell({ enabled: true })
    const aside = document.querySelector('aside.chat')
    expect(aside?.querySelector('.chat-h h2')?.textContent).toBe('AI Chat')
    expect(aside?.querySelector('.handle')?.getAttribute('aria-label')).toBe('Resize AI Chat')
    expect(aside?.querySelector('.transcript .empty')?.textContent).toMatch(/^Ask AI Chat about/)
    expect(aside?.querySelector('#thread-title')?.textContent).toBe('New thread')
    expect(aside?.querySelector('#side-tab-threads')).toBeNull()
    expect(aside?.querySelector('#thread-switch #thread-title')?.textContent).toBe('New thread')
    expect(aside?.querySelector('.ctx-line')?.textContent).toBe('Context: whole PR go to code clear')
    expect(aside?.querySelector('textarea')?.hasAttribute('disabled')).toBe(false)
    expect(aside?.querySelector('.chat-composer .cmd.fill')?.textContent).toBe('send')
    expect(aside?.querySelectorAll('button:disabled').length).toBe(0)
    expect(renderChatShell({ enabled: false })).toBe('')
  })
})

describe('the reading level control', () => {
  it('offers the three levels and says what the chosen one hides', () => {
    document.body.innerHTML = foldLevelControlHtml('light', { total: 40, hidden: 0 })
    const select = document.querySelector('select')
    expect([...(select?.options ?? [])].map(o => o.value)).toEqual(['light', 'moderate', 'aggressive'])
    expect(select?.value).toBe('light')
    expect(document.querySelector('label')?.getAttribute('for')).toBe(select?.id)
    expect(document.querySelector('.fold-hint')?.textContent).toBe(
      'hides imports, whitespace, moved and generated code'
    )
  })

  it('names what each level adds and how much of the diff it hides', () => {
    // A level that hides nothing beyond the renderer's own folds shows no count.
    expect(foldLevelHint('light', { total: 40, hidden: 0 })).toBe(
      'hides imports, whitespace, moved and generated code'
    )
    expect(foldLevelHint('moderate', { total: 40, hidden: 12 })).toBe(
      'also hides tests, helpers, wiring, and boilerplate · 12 of 40 lines hidden'
    )
    expect(foldLevelHint('aggressive', { total: 40, hidden: 30 })).toBe(
      'shows only the code to judge · 30 of 40 lines hidden'
    )
  })

  it('draws a control beside it on the same row, with that control hint under its own', () => {
    document.body.innerHTML = foldLevelControlHtml(
      'light',
      { total: 40, hidden: 0 },
      { control: '<button id="beside"></button>', hint: '<span id="beside-hint"></span>' }
    )
    expect(document.querySelector('.reading-row #beside')).not.toBeNull()
    expect(document.querySelector('.fold-hint + #beside-hint')).not.toBeNull()
  })

  it('follows a level chosen with the keyboard', () => {
    document.body.innerHTML = foldLevelControlHtml('light', { total: 40, hidden: 0 })
    refreshFoldLevel(document.body, 'aggressive', { total: 40, hidden: 30 })

    expect(document.querySelector('select')?.value).toBe('aggressive')
    expect(document.querySelector('.fold-hint')?.textContent).toContain('only the code to judge')
  })
})

describe('the hosted viewer', () => {
  const stale = /** @type {const} */ ({
    canvasHeadSha: 'a'.repeat(40),
    currentHeadSha: 'b'.repeat(40),
    relation: 'ancestor',
    commitsBehind: 3,
  })
  beforeEach(() => setViewer(true))
  afterEach(() => setViewer(false))

  it('keeps refresh, settings, and help in the header, and drops generate and export', () => {
    document.body.innerHTML = renderHeader(bundle({ chat: { enabled: false, acpx: false } }), {
      host: 'viewer',
      theme: 'auto',
      skin: 'terminal',
      now: NOW,
    })
    expect(document.querySelector('#regenerate')).toBeNull()
    expect(document.querySelector('#export-zip')).toBeNull()
    expect(document.querySelector('#settings')?.getAttribute('title')).not.toContain('AI Chat')
    expect(document.querySelector('#refresh')).not.toBeNull()
    expect(document.querySelector('[data-act="help"]')).not.toBeNull()
  })

  it('tells a reader with no canvas that the author generates it, and offers no drop zone', () => {
    document.body.innerHTML = renderEmptyState(
      bundle({
        status: 'missing',
        artifact: undefined,
        skillCommand: 'pr-review open 42',
        chat: { enabled: false, acpx: false },
      })
    )
    expect(document.querySelector('.hint')?.textContent).toMatch(/^The author generates one/)
    expect(document.querySelector('[data-copy]')?.getAttribute('data-copy')).toBe('pr-review open 42')
    expect(document.querySelector('.drop')).toBeNull()
    expect(document.querySelector('#generate-start')).toBeNull()
  })

  it('shows an outdated canvas without a command to generate one', () => {
    const screen = renderStaleState(bundle({ status: 'stale', stale, chat: { enabled: false, acpx: false } }))
    expect(screen).toContain('id="view-stale"')
    expect(screen).not.toContain('id="stale-generate"')
    expect(screen).not.toContain('Drop a canvas zip here')
    const carried = { canvasHeadSha: 'a'.repeat(40), currentHeadSha: 'b'.repeat(40) }
    expect(staleBarHtml(stale, undefined)).not.toContain('stale-generate')
    expect(carriedOverBarHtml(carried)).not.toContain('regenerate anyway')
    setViewer(false)
    expect(staleBarHtml(stale, undefined)).toContain('stale-generate')
    expect(carriedOverBarHtml(carried)).toContain('regenerate anyway')
  })
})
