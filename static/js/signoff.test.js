// @ts-check
// @vitest-environment happy-dom
import { emptyState } from '../../src/contract/state.js'
import { RUN_PATH_MARKS, syntheticArtifact, withMarkdownTitles } from '../../src/testing/synthetic.js'
import { withMarks } from './progress.js'
import { composerBody } from './composer.js'
import { externalLink } from './dom.js'
import {
  setAuthorSignOffReason,
  signoffDisabledReason,
  FAILED_REASON,
  fillSignoffDialog,
  openSignoffDialog,
  SIGNOFF_DIALOG_ID,
  showSignoffError,
  showSignoffResult,
  signoffDialogHtml,
  signoffTitle,
} from './signoff.js'

const artifact = syntheticArtifact()
const BASE = emptyState('2026-09-10T12:00:00.000Z')

describe('signoffDisabledReason for approve', () => {
  it('names the one layer that is still open', () => {
    expect(signoffDisabledReason('APPROVE', artifact, BASE)).toBe('1 layer is not reviewed yet: Run path')
    // The reason is a tooltip, so it names the layer in its title's words.
    expect(signoffDisabledReason('APPROVE', withMarkdownTitles(artifact), BASE)).toBe(
      '1 layer is not reviewed yet: Run path'
    )
  })

  it('counts them when more than one is open', () => {
    const two = {
      ...artifact,
      layers: [...artifact.layers, { ...artifact.layers[0], id: 'layer-3', key: 'third', title: 'Third' }],
    }
    expect(signoffDisabledReason('APPROVE', /** @type {typeof artifact} */ (two), BASE)).toBe(
      '2 layers are not reviewed yet'
    )
  })

  it('clears once every layer that is not Other is reviewed', () => {
    const done = { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) }
    expect(signoffDisabledReason('APPROVE', artifact, done)).toBeNull()
  })
})

describe('signoffDisabledReason for the author', () => {
  const reason = 'You opened this pull request. Sign-off comes from another reviewer.'
  const done = { ...BASE, reviewed: withMarks({}, RUN_PATH_MARKS, true) }
  afterEach(() => setAuthorSignOffReason(null))

  it('leaves request changes on for a reader who did not open the pull request', () => {
    expect(signoffDisabledReason('REQUEST_CHANGES', artifact, BASE)).toBeNull()
  })

  it('comes before the unreviewed layers and stays once they are all reviewed', () => {
    setAuthorSignOffReason(reason)
    expect(signoffDisabledReason('APPROVE', artifact, BASE)).toBe(reason)
    expect(signoffDisabledReason('APPROVE', artifact, done)).toBe(reason)
    expect(signoffDisabledReason('REQUEST_CHANGES', artifact, done)).toBe(reason)
  })
})

describe('the sign-off dialog', () => {
  beforeEach(() => {
    document.body.innerHTML = '<pr-app id="root"></pr-app>'
  })

  /** @returns {HTMLElement} */
  function root() {
    const el = document.querySelector('#root')
    if (!(el instanceof HTMLElement)) {
      throw new Error('no root')
    }
    return el
  }

  it('names the event and asks for the body', () => {
    expect([signoffTitle('APPROVE'), signoffTitle('REQUEST_CHANGES')]).toEqual([
      'Approve on GitHub',
      'Request changes on GitHub',
    ])
    expect(signoffDialogHtml({ event: 'APPROVE' })).toContain(SIGNOFF_DIALOG_ID)
  })

  it('opens once, reuses the element, and switches to the other event', () => {
    const first = openSignoffDialog(root(), { event: 'APPROVE' })
    expect(first.getAttribute('data-event')).toBe('APPROVE')
    expect(first.querySelector('#signoff-h')?.textContent).toBe('Approve on GitHub')
    expect(composerBody(first)).toBe('')
    expect(first.querySelector('[data-act="signoff-post"]')?.hasAttribute('disabled')).toBe(true)
    const second = openSignoffDialog(root(), { event: 'REQUEST_CHANGES' })
    expect(second).toBe(first)
    expect(second.getAttribute('data-event')).toBe('REQUEST_CHANGES')
    expect(document.querySelectorAll('dialog').length).toBe(1)
    expect(second.querySelector('[data-act="signoff-post"]')?.hasAttribute('data-needs-post')).toBe(true)
  })

  it('shows the generated body and the commit it lands on', () => {
    const dialog = openSignoffDialog(root(), { event: 'APPROVE' })
    fillSignoffDialog(dialog, {
      headSha: 'a'.repeat(40),
      body: 'Reviewed 1 of 1 layer.',
      unreviewed: [],
      pending: 0,
    })
    expect(composerBody(dialog)).toBe('Reviewed 1 of 1 layer.')
    expect(dialog.querySelector('textarea')?.hasAttribute('aria-busy')).toBe(false)
    expect(dialog.querySelector('[data-act="signoff-post"]')?.hasAttribute('disabled')).toBe(false)
    expect(dialog.querySelector('.signoff-target')?.textContent).toBe('on commit aaaaaaa')
  })

  it('says what a review begun on GitHub sends too, next to the drafts kept here', () => {
    const dialog = openSignoffDialog(root(), { event: 'COMMENT' })
    const preview = { headSha: 'a'.repeat(40), body: 'x', unreviewed: [] }
    const url = 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001'
    fillSignoffDialog(dialog, { ...preview, pending: 1, hostReview: { comments: 2, url } })
    const note = dialog.querySelector('.signoff-pending')
    expect(note?.textContent).toBe(
      '1 pending comment will be posted with this review. Your review on GitHub already has 2 comments, which go out too. see it on GitHub'
    )
    expect(note?.querySelector('a')?.getAttribute('href')).toBe(url)
    expect(dialog.querySelector('[data-act="signoff-post"]')?.textContent).toBe(
      'post review · 3 pending comments'
    )
    fillSignoffDialog(dialog, { ...preview, pending: 0, hostReview: { comments: 1, url } })
    expect(note?.textContent).toBe(
      'Your review on GitHub already has 1 comment, which goes out too. see it on GitHub'
    )
    expect(note?.classList.contains('has-pending')).toBe(true)
  })

  it('shows the link to the review it posted, and clears it when reopened', () => {
    const dialog = openSignoffDialog(root(), { event: 'APPROVE' })
    showSignoffResult(
      dialog,
      { id: 7, state: 'APPROVED', url: 'https://github.com/acme/widgets/pull/42', submittedAt: null },
      'approved'
    )
    expect(dialog.querySelector('.signoff-result')?.textContent).toBe('approved · see it on GitHub')
    expect(dialog.querySelector('.signoff-result a')?.getAttribute('href')).toBe(
      'https://github.com/acme/widgets/pull/42'
    )
    openSignoffDialog(root(), { event: 'APPROVE' })
    expect(dialog.querySelector('.signoff-result')?.textContent).toBe('')
  })

  it('says inside itself when the body could not be read', () => {
    const dialog = openSignoffDialog(root(), { event: 'APPROVE' })
    showSignoffError(dialog, 'the server said no')
    expect(dialog.querySelector('.signoff-result')?.textContent).toBe('the server said no')
    expect(dialog.querySelector('[data-act="signoff-post"]')?.hasAttribute('disabled')).toBe(true)
  })

  it('stops saying the body is loading once the load has failed', () => {
    const dialog = openSignoffDialog(root(), { event: 'APPROVE' })
    const area = dialog.querySelector('textarea')
    expect(area?.getAttribute('aria-busy')).toBe('true')
    showSignoffError(dialog, 'the server said no')
    // The box kept announcing itself as busy with an error beside it, and the reason posting was
    // out of reach still named a load that was over.
    expect(area?.hasAttribute('aria-busy')).toBe(false)
    expect(area?.placeholder).toBe('')
    expect(dialog.querySelector('[data-act="signoff-post"]')?.getAttribute('data-disabled-reason')).toBe(
      FAILED_REASON
    )
  })

  it('leaves a body that did load alone when a later command fails', () => {
    const dialog = openSignoffDialog(root(), { event: 'APPROVE' })
    fillSignoffDialog(dialog, { headSha: 'b'.repeat(40), body: 'Reviewed.', unreviewed: [], pending: 0 })
    showSignoffError(dialog, 'the server said no')
    // Posting failed, not loading, so the body the reviewer may want to retry with stays put.
    expect(composerBody(dialog)).toBe('Reviewed.')
    expect(dialog.querySelector('[data-act="signoff-post"]')?.hasAttribute('disabled')).toBe(false)
  })

  it('keeps the space that stops the first line from running as a command', () => {
    const dialog = openSignoffDialog(root(), { event: 'COMMENT' })
    fillSignoffDialog(dialog, { headSha: 'b'.repeat(40), body: ' /approve\n', unreviewed: [], pending: 0 })
    expect(composerBody(dialog)).toBe(' /approve')
  })

  it('asks the reviewer to write the body when the server suggests none', () => {
    const dialog = openSignoffDialog(root(), { event: 'COMMENT' })
    fillSignoffDialog(dialog, { headSha: 'b'.repeat(40), body: '', unreviewed: [], pending: 0 })
    const area = dialog.querySelector('textarea')
    expect(area?.placeholder).toBe('write your review')
    fillSignoffDialog(dialog, { headSha: 'b'.repeat(40), body: 'Reviewed.', unreviewed: [], pending: 0 })
    expect(area?.placeholder).toBe('')
  })

  it('builds a link only for an http address', () => {
    expect(externalLink('javascript:alert(1)', 'x').hasAttribute('href')).toBe(false)
    const ok = externalLink('https://github.com/x', 'x')
    expect([ok.getAttribute('href'), ok.rel]).toEqual(['https://github.com/x', 'noopener noreferrer'])
  })
})

describe('a dialog the page stripped of its parts', () => {
  it('leaves what is missing alone instead of failing', () => {
    document.body.innerHTML = '<dialog id="signoff-dialog"></dialog>'
    const dialog = document.querySelector('#signoff-dialog')
    if (!(dialog instanceof HTMLDialogElement)) {
      throw new Error('no dialog')
    }
    expect(composerBody(dialog)).toBe('')
    expect(
      fillSignoffDialog(dialog, { headSha: 'a'.repeat(40), body: 'x', unreviewed: [], pending: 0 })
    ).toBe(dialog)
    expect(
      showSignoffResult(
        dialog,
        { id: 1, state: 'APPROVED', url: 'https://x.test', submittedAt: null },
        'approved'
      )
    ).toBeNull()
  })

  it('opens an element that has no showModal, and refuses one that is not a dialog', () => {
    document.body.innerHTML = '<div id="root"><dialog id="signoff-dialog"></dialog></div>'
    const root = document.querySelector('#root')
    const dialog = document.querySelector('#signoff-dialog')
    if (!(root instanceof HTMLElement && dialog instanceof HTMLDialogElement)) {
      throw new Error('no root')
    }
    Object.defineProperty(dialog, 'showModal', { value: undefined, configurable: true })
    expect(openSignoffDialog(root, { event: 'APPROVE' }).hasAttribute('open')).toBe(true)
    document.body.innerHTML = '<div id="root2"><p id="signoff-dialog"></p></div>'
    const other = document.querySelector('#root2')
    if (!(other instanceof HTMLElement)) {
      throw new Error('no root')
    }
    expect(() => openSignoffDialog(other, { event: 'APPROVE' })).toThrow('sign-off dialog did not render')
  })
})
