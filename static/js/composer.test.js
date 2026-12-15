// @ts-check
// @vitest-environment happy-dom
import {
  applyCapabilityGating,
  closeComposers,
  concealForComposer,
  composerBody,
  composerHtml,
  composerInput,
  composerPendingInput,
  composerRowHtml,
  focusComposer,
  liftComposer,
  setDisabledReason,
  toggleMarkdownPreview,
} from './composer.js'
import { sendCommandsHtml } from './comment-link.js'
import { setDrawnDiffLayout } from './diff-layouts.js'
import { noPostingTitle, setHost, setViewer } from './host.js'

/** @param {string} html */
function mount(html) {
  document.body.innerHTML = html
  const box = document.querySelector('.composer-box')
  if (box === null) {
    throw new Error('no composer')
  }
  return box
}

/** @param {Element} box @param {string} text */
function type(box, text) {
  const area = box.querySelector('textarea')
  if (!(area instanceof HTMLTextAreaElement)) {
    throw new Error('no textarea')
  }
  area.value = text
  return area
}

describe('composerHtml', () => {
  it('carries its target as data attributes and leaves out what it has none of', () => {
    const box = mount(
      composerHtml({
        id: 'c1',
        label: 'Comment on src/app.ts:4',
        kind: 'inline',
        path: 'src/app.ts',
        line: 4,
        side: 'new',
      })
    )
    expect(box.getAttribute('data-kind')).toBe('inline')
    expect(box.getAttribute('data-path')).toBe('src/app.ts')
    expect(box.getAttribute('data-line')).toBe('4')
    expect(box.hasAttribute('data-start-line')).toBe(false)
    expect(box.querySelector('label')?.getAttribute('for')).toBe('c1-t')
    // With no review open, a comment on a diff line can go either way, so both commands are
    // there, with starting a review first.
    expect([...box.querySelectorAll('button')].map(b => b.getAttribute('data-act'))).toEqual([
      'markdown-toggle',
      'composer-queue',
      'composer-post',
      'composer-cancel',
    ])
    expect(box.querySelector('[data-act="composer-queue"]')?.textContent).toBe('start a review')
  })

  it('drops the single-comment command once a review is open', () => {
    const box = mount(
      composerHtml({
        id: 'c1',
        label: 'Comment on src/app.ts:4',
        kind: 'inline',
        path: 'src/app.ts',
        line: 4,
        side: 'new',
        pendingActive: true,
      })
    )
    // Posting one comment on its own would publish it while the review is still held back, so
    // the only way left is into the review.
    expect([...box.querySelectorAll('button')].map(b => b.getAttribute('data-act'))).toEqual([
      'markdown-toggle',
      'composer-queue',
      'composer-cancel',
    ])
    expect(box.querySelector('[data-act="composer-queue"]')?.textContent).toBe('add review comment')
  })

  it('keeps one command on a reply and a pull-request comment, which no review holds', () => {
    for (const kind of /** @type {const} */ (['reply', 'issue'])) {
      const box = mount(
        composerHtml({ id: `c-${kind}`, label: 'Reply', kind, inReplyToId: 7, pendingActive: true })
      )
      expect([...box.querySelectorAll('button')].map(b => b.getAttribute('data-act'))).toEqual([
        'markdown-toggle',
        'composer-post',
        'composer-cancel',
      ])
    }
  })

  it('lets a reply join the review in the viewer, where GitHub takes no single comment meanwhile', () => {
    setViewer(true)
    try {
      const box = mount(
        composerHtml({ id: 'c1', label: 'Reply', kind: 'reply', inReplyToId: 7, pendingActive: true })
      )
      expect([...box.querySelectorAll('button')].map(b => b.getAttribute('data-act'))).toEqual([
        'markdown-toggle',
        'composer-queue',
        'composer-cancel',
      ])
      const area = /** @type {HTMLTextAreaElement} */ (box.querySelector('textarea'))
      area.value = 'And c?'
      expect(composerPendingInput(box)).toEqual({ inReplyTo: 7, body: 'And c?' })
      // With no review open, a reply is posted as it is.
      const single = mount(composerHtml({ id: 'c2', label: 'Reply', kind: 'reply', inReplyToId: 7 }))
      expect(single.querySelector('[data-act="composer-queue"]')).toBeNull()
    } finally {
      setViewer(false)
    }
  })

  it("keeps the space that stops a proposed comment's first line from running as a command", () => {
    const box = mount(composerHtml({ id: 'c1', label: 'x', kind: 'issue', body: ' /approve\n' }))
    expect(composerBody(box)).toBe(' /approve')
  })

  it('escapes the draft and the label it is given', () => {
    const box = mount(
      composerHtml({ id: 'c1', label: '<b>x</b>', kind: 'issue', body: '<script>bad()</script>' })
    )
    expect(box.querySelector('script')).toBeNull()
    expect(composerBody(box)).toBe('<script>bad()</script>')
    expect(box.querySelector('label')?.textContent).toBe('<b>x</b>')
  })

  it('wraps itself in a diff row when it sits under a line', () => {
    document.body.innerHTML = `<table><tbody>${composerRowHtml({ id: 'c1', label: 'x', kind: 'inline', path: 'a.ts', line: 1, side: 'new' })}</tbody></table>`
    expect(document.querySelector('tr.composer .composer-box')).not.toBeNull()
    expect(document.querySelector('tr.composer')?.getAttribute('data-decoration')).toBe('composer')
  })
})

describe('composerInput', () => {
  it('builds an inline comment, with the range only when it spans lines', () => {
    const box = mount(
      composerHtml({
        id: 'c1',
        label: 'x',
        kind: 'inline',
        path: 'src/app.ts',
        line: 4,
        side: 'old',
        startLine: 2,
      })
    )
    type(box, '  look here  ')
    expect(composerInput(box)).toEqual({
      kind: 'inline',
      path: 'src/app.ts',
      line: 4,
      side: 'old',
      startLine: 2,
      body: '  look here',
    })
    const single = mount(
      composerHtml({
        id: 'c2',
        label: 'x',
        kind: 'inline',
        path: 'src/app.ts',
        line: 4,
        side: 'new',
        startLine: 4,
      })
    )
    type(single, 'one line')
    expect(composerInput(single)).toEqual({
      kind: 'inline',
      path: 'src/app.ts',
      line: 4,
      side: 'new',
      body: 'one line',
    })
  })

  it.each(['pointFingerprint', 'proposalFingerprint'])(
    'carries the source %s through editing',
    fingerprintKey => {
      const box = mount(
        composerHtml({
          id: 'c1',
          label: 'x',
          kind: 'inline',
          path: 'src/app.ts',
          line: 4,
          side: 'new',
          [fingerprintKey]: 'fp-1',
        })
      )
      type(box, 'body')
      expect(composerInput(box)).toMatchObject({ [fingerprintKey]: 'fp-1' })
    }
  )

  it('builds a reply and a PR-level comment', () => {
    const reply = mount(composerHtml({ id: 'c1', label: 'Reply', kind: 'reply', inReplyToId: 1001 }))
    type(reply, 'agreed')
    expect(composerInput(reply)).toEqual({ kind: 'reply', inReplyToId: 1001, body: 'agreed' })
    const issue = mount(composerHtml({ id: 'c2', label: 'Comment', kind: 'issue' }))
    type(issue, 'looks fine')
    expect(composerInput(issue)).toEqual({ kind: 'issue', body: 'looks fine' })
  })

  it('answers null for an empty box and for one that lost its target', () => {
    const empty = mount(composerHtml({ id: 'c1', label: 'x', kind: 'issue' }))
    expect(composerInput(empty)).toBeNull()
    const reply = mount(composerHtml({ id: 'c2', label: 'x', kind: 'reply', inReplyToId: 1 }))
    type(reply, 'hi')
    reply.setAttribute('data-in-reply-to', 'nope')
    expect(composerInput(reply)).toBeNull()
    const inline = mount(
      composerHtml({ id: 'c3', label: 'x', kind: 'inline', path: 'a.ts', line: 4, side: 'new' })
    )
    type(inline, 'hi')
    inline.removeAttribute('data-path')
    expect(composerInput(inline)).toBeNull()
  })

  it('reads an empty body from a box without a textarea', () => {
    document.body.innerHTML = '<div class="composer-box"></div>'
    const box = document.querySelector('.composer-box')
    expect(box === null ? '' : composerBody(box)).toBe('')
  })
})

describe('focusComposer and closeComposers', () => {
  it('focuses the box it just opened', () => {
    mount(composerHtml({ id: 'c1', label: 'x', kind: 'issue' }))
    expect(focusComposer(document, 'c1')).toBe(document.activeElement)
    expect(focusComposer(document, 'missing')).toBeNull()
  })

  it('removes every open box, row and all', () => {
    document.body.innerHTML =
      `<table><tbody>${composerRowHtml({ id: 'c1', label: 'x', kind: 'inline', path: 'a.ts', line: 1, side: 'new' })}</tbody></table>` +
      composerHtml({ id: 'c2', label: 'x', kind: 'issue' })
    expect(closeComposers(document)).toBe(2)
    expect(document.querySelectorAll('.composer-box').length).toBe(0)
    expect(document.querySelectorAll('tr.composer').length).toBe(0)
    expect(closeComposers(document)).toBe(0)
  })
})

describe('concealForComposer', () => {
  /** The markup a draft is drawn in: a body and its commands, with a box standing in for them. */
  function draft() {
    document.body.innerHTML =
      '<div class="cmt pending-cmt"><span class="av"></span>' +
      '<div class="prose">one</div>' +
      '<span class="tbtns"><button data-act="pending-edit">edit</button></span></div>'
    const host = document.querySelector('.pending-cmt')
    if (host === null) {
      throw new Error('no host')
    }
    host.insertAdjacentHTML(
      'beforeend',
      composerHtml({ id: 'c1', label: 'x', kind: 'inline', pendingId: 'p1' })
    )
    return host
  }

  it('hides what the box stands in for', () => {
    const host = draft()
    concealForComposer(host)
    expect(host.querySelector('.prose')?.hasAttribute('hidden')).toBe(true)
    expect(host.querySelector('.tbtns')?.hasAttribute('hidden')).toBe(true)
  })

  it('puts it back when the box closes, however it closed', () => {
    const host = draft()
    concealForComposer(host)
    expect(closeComposers(document)).toBe(1)
    expect(host.querySelector('.composer-box')).toBeNull()
    expect(host.querySelector('.prose')?.hasAttribute('hidden')).toBe(false)
    expect(host.querySelector('.tbtns')?.hasAttribute('hidden')).toBe(false)
  })

  it('leaves alone what was hidden for its own reasons', () => {
    const host = draft()
    // A closed box never concealed this, so closing must not reveal it.
    host.insertAdjacentHTML('beforeend', '<div class="extra" hidden>not mine</div>')
    concealForComposer(host)
    closeComposers(document)
    expect(host.querySelector('.extra')?.hasAttribute('hidden')).toBe(true)
  })
})

describe('liftComposer', () => {
  /** A diff with a line row, a thread, and a draft, as the diff is drawn again in a new layout. */
  const diff = (/** @type {string} */ extra = '') =>
    '<table class="diff" data-key="k"><tbody><tr id="L-k-new-4"><td class="ln">4</td></tr>' +
    '<tr class="thread" data-thread="7"><td><div class="thread-full"></div></td></tr>' +
    `<tr><td><div class="cmt pending-cmt" data-pending-id="p1"><div class="prose">one</div></div></td></tr>${extra}</tbody></table>`

  afterEach(() => setDrawnDiffLayout('unified'))

  it('puts a line box back under its line, text, focus and all, spanning the new columns', () => {
    document.body.innerHTML = diff(
      composerRowHtml({ id: 'c1', label: 'x', kind: 'inline', path: 'a.ts', line: 4, side: 'new' })
    )
    const area = type(document.querySelector('.composer-box') ?? document.body, 'kept')
    area.focus()
    const restore = liftComposer(document)
    expect(document.querySelector('.composer-box')).toBeNull()
    document.body.innerHTML = diff()
    setDrawnDiffLayout('split')
    restore()
    const row = document.querySelector('tr.composer')
    expect(row?.previousElementSibling?.id).toBe('L-k-new-4')
    expect(row?.querySelector('td')?.colSpan).toBe(6)
    expect(document.activeElement).toBe(area)
    expect(area.value).toBe('kept')
  })

  it('puts a reply back in its thread and an edit back over its draft, concealed again', () => {
    document.body.innerHTML = diff()
    document
      .querySelector('.thread-full')
      ?.insertAdjacentHTML('beforeend', composerHtml({ id: 'c1', label: 'x', kind: 'reply' }))
    let restore = liftComposer(document)
    document.body.innerHTML = diff()
    restore()
    expect(document.querySelector('tr.thread .composer-box')).not.toBeNull()

    document.body.innerHTML = diff()
    document
      .querySelector('.pending-cmt')
      ?.insertAdjacentHTML(
        'beforeend',
        composerHtml({ id: 'c2', label: 'x', kind: 'inline', pendingId: 'p1' })
      )
    restore = liftComposer(document)
    document.body.innerHTML = diff()
    restore()
    expect(document.querySelector('.pending-cmt .composer-box')).not.toBeNull()
    expect(document.querySelector('.pending-cmt .prose')?.hasAttribute('hidden')).toBe(true)
  })

  it('drops a box whose place is gone, and does nothing without one', () => {
    document.body.innerHTML = diff(
      composerRowHtml({ id: 'c0', label: 'x', kind: 'inline', path: 'a.ts', line: 4, side: 'old' })
    )
    const gone = liftComposer(document)
    document.body.innerHTML = diff()
    gone()
    expect(document.querySelector('.composer-box')).toBeNull()
    document.body.innerHTML = diff()
    document
      .querySelector('.thread-full')
      ?.insertAdjacentHTML('beforeend', composerHtml({ id: 'c1', label: 'x', kind: 'reply' }))
    const restore = liftComposer(document)
    document.body.innerHTML = '<table class="diff" data-key="k"><tbody></tbody></table>'
    restore()
    expect(document.querySelector('.composer-box')).toBeNull()
    // A box of no kind this knows how to place goes with the old diff.
    document.body.innerHTML = diff('<tr><td><div class="composer-box"><textarea></textarea></div></td></tr>')
    const stray = liftComposer(document)
    document.body.innerHTML = diff()
    stray()
    expect(document.querySelector('.composer-box')).toBeNull()
    // A PR-level box is not in a diff, so a redraw leaves it where it is.
    document.body.innerHTML = composerHtml({ id: 'c3', label: 'x', kind: 'issue' })
    liftComposer(document)()
    expect(document.querySelector('.composer-box')).not.toBeNull()
  })

  it('puts the box that resolves a point back under that point’s commands, and drops it with the point', () => {
    const point = (/** @type {string} */ inner = '') =>
      '<tr class="ifind" data-fingerprint="fp-1"><td><span class="tbtns">' +
      `<button data-act="point-settle" data-fingerprint="fp-1">resolve</button></span>${inner}</td></tr>`
    const box =
      '<div class="composer-box settle-box"><textarea></textarea>' +
      '<button data-act="settle-save" data-fingerprint="fp-1">resolve</button></div>'
    document.body.innerHTML = diff(point(box))
    const area = type(document.querySelector('.settle-box') ?? document.body, 'the spec says sum')
    let restore = liftComposer(document)
    expect(document.querySelector('.settle-box')).toBeNull()
    document.body.innerHTML = diff(point())
    restore()
    expect(document.querySelector('tr.ifind .tbtns')?.nextElementSibling?.querySelector('textarea')).toBe(
      area
    )
    expect(area.value).toBe('the spec says sum')

    restore = liftComposer(document)
    document.body.innerHTML = diff()
    restore()
    expect(document.querySelector('.settle-box')).toBeNull()
  })
})

describe('applyCapabilityGating', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<button data-needs-post>post</button><button>other</button><span data-needs-post>not a button</span>' +
      '<span class="capability-note"></span>'
  })

  it('disables what posts and says why when the token may not', () => {
    expect(
      applyCapabilityGating(document, {
        canComment: false,
        tokenKind: 'classic',
        login: 'octocat',
        reason: 'no repo scope',
      })
    ).toBe(true)
    const button = document.querySelector('button[data-needs-post]')
    expect(button?.hasAttribute('disabled')).toBe(true)
    expect(button?.getAttribute('title')).toBe('no repo scope')
  })

  it('falls back to a general reason and enables everything again', () => {
    applyCapabilityGating(document, { canComment: false, tokenKind: 'classic', login: null })
    expect(document.querySelector('button[data-needs-post]')?.getAttribute('title')).toBe(noPostingTitle())
    expect(
      applyCapabilityGating(document, { canComment: true, tokenKind: 'classic', login: 'octocat' })
    ).toBe(false)
    const button = document.querySelector('button[data-needs-post]')
    expect(button?.hasAttribute('disabled')).toBe(false)
    expect(button?.hasAttribute('title')).toBe(false)
  })

  it('leaves posting enabled for a token whose rights cannot be read', () => {
    applyCapabilityGating(document, { canComment: 'unknown', tokenKind: 'fine-grained', login: 'octocat' })
    expect(document.querySelector('button[data-needs-post]')?.hasAttribute('disabled')).toBe(false)
  })

  it('says in plain sight why posting is off, and takes the line back', () => {
    applyCapabilityGating(document, {
      canComment: false,
      tokenKind: 'classic',
      login: null,
      reason: 'no repo scope',
    })
    expect(document.querySelector('.capability-note')?.textContent).toBe(
      'Posting to GitHub is off: no repo scope'
    )
    applyCapabilityGating(document, { canComment: true, tokenKind: 'classic', login: 'octocat' })
    expect(document.querySelector('.capability-note')?.textContent).toBe('')
    // On GitLab the line names GitLab.
    setHost({ kind: 'gitlab', label: 'GitLab', webBase: 'https://gitlab.example.com' })
    try {
      applyCapabilityGating(document, {
        canComment: false,
        tokenKind: 'classic',
        login: null,
        reason: 'no api scope',
      })
      expect(document.querySelector('.capability-note')?.textContent).toBe(
        'Posting to GitLab is off: no api scope'
      )
    } finally {
      setHost(undefined)
    }
  })

  it('keeps a command that is disabled for a reason of its own disabled', () => {
    const button = document.querySelector('button[data-needs-post]')
    setDisabledReason(button, 'every layer must be read first')
    expect(button?.hasAttribute('disabled')).toBe(true)
    applyCapabilityGating(document, {
      canComment: false,
      tokenKind: 'classic',
      login: null,
      reason: 'no scope',
    })
    expect(button?.getAttribute('title')).toBe('no scope')
    // Posting becomes allowed, but the command's own reason still holds.
    applyCapabilityGating(document, { canComment: true, tokenKind: 'classic', login: 'octocat' })
    expect(button?.hasAttribute('disabled')).toBe(true)
    expect(button?.getAttribute('title')).toBe('every layer must be read first')
    setDisabledReason(button, null)
    expect(button?.hasAttribute('disabled')).toBe(false)
    expect(button?.hasAttribute('title')).toBe(false)
  })

  it('leaves a command alone while its request is running', () => {
    const button = document.querySelector('button[data-needs-post]')
    button?.setAttribute('aria-busy', 'true')
    if (button instanceof HTMLButtonElement) {
      button.disabled = true
    }
    applyCapabilityGating(document, { canComment: true, tokenKind: 'classic', login: 'octocat' })
    expect(button?.hasAttribute('disabled')).toBe(true)
  })

  it('gives a post command back its capitalized tooltip, with the host cased', () => {
    setHost({ kind: 'gitlab', label: 'GitLab', webBase: 'https://gitlab.example.com' })
    try {
      document.body.innerHTML = sendCommandsHtml({ kind: 'point', id: 'p1' })
      const post = document.querySelector('[data-act="point-post"]')
      expect(post?.textContent).toBe('post to gitlab')
      expect(post?.getAttribute('title')).toBe('Post to GitLab')
      applyCapabilityGating(document, {
        canComment: false,
        tokenKind: 'classic',
        login: null,
        reason: 'no scope',
      })
      expect(post?.getAttribute('title')).toBe('no scope')
      applyCapabilityGating(document, { canComment: true, tokenKind: 'classic', login: 'octocat' })
      expect(post?.getAttribute('title')).toBe('Post to GitLab')
    } finally {
      setHost(undefined)
    }
  })

  it('ignores an element that is not a command', () => {
    setDisabledReason(document.querySelector('span[data-needs-post]'), 'nope')
    expect(document.querySelector('span[data-needs-post]')?.hasAttribute('data-disabled-reason')).toBe(false)
  })
})

describe('Markdown preview', () => {
  it('renders a draft safely, reports an empty preview, and returns focus to the unchanged draft', () => {
    const box = mount(composerHtml({ id: 'preview', label: 'Comment', kind: 'issue' }))
    const textarea = type(box, '**hello** <script>bad()</script>')
    const button = box.querySelector('[data-act="markdown-toggle"]')
    if (!(button instanceof HTMLElement)) throw new Error('missing preview button')
    expect(button.textContent).toBe('preview')
    toggleMarkdownPreview(button)
    expect(textarea.hidden).toBe(true)
    expect(box.querySelector('.markdown-preview strong')?.textContent).toBe('hello')
    expect(box.querySelector('.markdown-preview script')).toBeNull()
    expect(button.textContent).toBe('write')
    toggleMarkdownPreview(button)
    expect(textarea.hidden).toBe(false)
    expect(button.textContent).toBe('preview')
    expect(document.activeElement).toBe(textarea)
    expect(textarea.value).toBe('**hello** <script>bad()</script>')
    textarea.value = '  '
    toggleMarkdownPreview(button)
    expect(box.querySelector('.markdown-preview')?.textContent).toBe('Nothing to preview.')
  })

  it('ignores a preview command after its editor has been removed', () => {
    const button = document.createElement('button')
    expect(() => toggleMarkdownPreview(button)).not.toThrow()
  })

  it('keeps capability restrictions when a local disabled reason changes', () => {
    const box = mount(composerHtml({ id: 'blocked', label: 'Comment', kind: 'issue' }))
    const button = box.querySelector('[data-act="composer-post"]')
    applyCapabilityGating(box, { canComment: false, tokenKind: 'classic', login: null, reason: 'no scope' })
    setDisabledReason(button, 'saving')
    expect(button?.getAttribute('title')).toBe('no scope')
    setDisabledReason(button, null)
    expect(button?.hasAttribute('disabled')).toBe(true)
    expect(button?.getAttribute('title')).toBe('no scope')
  })
})
