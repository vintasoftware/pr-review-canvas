// @ts-check
// @vitest-environment happy-dom
// Canvas links as navigation: a click on a link in the page, the fragment the page was opened
// with, and every later hashchange.
import { emptyState } from '../../src/contract/state.js'
import { toPatchMap } from '../../src/git/diff-collector.js'
import { SYNTHETIC_FILES, syntheticArtifact } from '../../src/testing/synthetic.js'
import { followLink, initDeepLinks, navigateLink } from './deep-link.js'
import { wireCardReveal } from './layers.js'
import { decodeHash } from './links.js'
import { renderMarkdown } from './markdown.js'

const NOW = new Date('2026-09-10T12:00:00.000Z')

/** A page with one rail item, one layer section, and one file card whose line 2 is folded away. */
function page() {
  document.body.innerHTML = `
    <nav class="rail"><ul class="tree">
      <li><a href="#overview" aria-current="location">Overview</a></li>
      <li><a href="#layer-auth">Auth</a></li>
    </ul></nav>
    <main>
      <section class="layer" id="layer-auth"></section>
      <article class="file" id="file-src_app_ts"><div class="file-body" hidden>
      <table class="diff" id="hunk-src_app_ts-1" data-key="src_app_ts"><tbody>
        <tr id="L-src_app_ts-new-1" class="ctx"></tr>
        <tr id="L-src_app_ts-new-2" class="add folded noise"></tr>
        <tr id="L-src_app_ts-new-3" class="add"></tr>
      </tbody></table></div></article>
    </main>`
  const root = document.body
  return root
}

/** @param {string} hash */
function setHash(hash) {
  window.location.hash = hash
}

/**
 * A click the delegated handler sees.
 * @param {Element | null} el
 * @param {MouseEventInit} [init]
 */
function click(el, init = {}) {
  const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
  el?.dispatchEvent(event)
  return event
}

beforeEach(() => {
  setHash('')
})

describe('decodeHash', () => {
  it('decodes a percent-encoded fragment and keeps a malformed one as written', () => {
    expect(decodeHash('#line:src/app%20one.ts:4')).toBe('#line:src/app one.ts:4')
    expect(decodeHash('#line:src/app.ts:4')).toBe('#line:src/app.ts:4')
    expect(decodeHash('#line:bad%ZZ.ts:4')).toBe('#line:bad%ZZ.ts:4')
    // A browser encodes the letter of `100%é.ts` and leaves its percent sign.
    expect(decodeHash('#line:100%%C3%A9.ts:4')).toBe('#line:100%é.ts:4')
    expect(decodeHash('#line:not-utf-8%E9.ts:4')).toBe('#line:not-utf-8%E9.ts:4')
  })
})

describe('followLink', () => {
  beforeEach(page)
  // The page opens a collapsed card on the way to a target; wireReview wires this for the app.
  /** @type {() => void} */
  let stopCardReveal = () => {}
  beforeEach(() => {
    stopCardReveal = wireCardReveal(document.body)
  })
  afterEach(() => stopCardReveal())

  it('opens the file body and lands on the row of a line link', () => {
    expect(followLink('#line:src/app.ts:3')).toBe(true)
    const row = document.querySelector('#L-src_app_ts-new-3')
    expect(row?.classList.contains('is-target')).toBe(true)
    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
  })

  it('ignores a line link whose sanitized key belongs to another file card', () => {
    document.body.innerHTML = `
      <article class="file" id="file-foo_bar" data-path="foo-bar" data-key="foo_bar">
        <table class="diff" data-key="foo_bar"><tbody><tr id="L-foo_bar-new-1"></tr></tbody></table>
      </article>`
    expect(followLink('#line:foo_bar:1')).toBe(false)
    expect(followLink('#line:foo-bar:1')).toBe(true)
  })

  it('shows a resolved point that something scrolls to, and only that one', () => {
    document.body.innerHTML =
      '<ol class="findings"><li class="finding is-handled is-resolved" data-point="p-1"><span class="p-title">A</span></li>' +
      '<li class="finding is-handled is-resolved" data-point="p-2"></li></ol>'
    document.querySelector('.p-title')?.dispatchEvent(new Event('reveal-code', { bubbles: true }))
    expect(document.querySelector('[data-point="p-1"]')?.hasAttribute('data-revealed')).toBe(true)
    expect(document.querySelector('[data-point="p-2"]')?.hasAttribute('data-revealed')).toBe(false)
  })

  it('moves the focus to where a link lands, as the browser does for a fragment', () => {
    const before = document.activeElement
    expect(followLink('#file:src/app.ts')).toBe(true)
    const card = document.querySelector('#file-src_app_ts')
    expect(document.activeElement).not.toBe(before)
    expect(document.activeElement).toBe(card)
    expect(card?.getAttribute('tabindex')).toBe('-1')
    expect(followLink('#line:src/app.ts:3')).toBe(true)
    expect(document.activeElement?.id).toBe('L-src_app_ts-new-3')
  })

  it('marks the rail item of a layer link', () => {
    expect(followLink('#layer:auth')).toBe(true)
    expect(document.querySelector('.rail a[aria-current]')?.getAttribute('href')).toBe('#layer-auth')
  })

  it('falls back to the nearest row when the line is folded as noise', () => {
    expect(followLink('#line:src/app.ts:2')).toBe(true)
    const row = document.querySelector('#L-src_app_ts-new-1')
    expect(row?.classList.contains('is-approx')).toBe(true)
    expect(row?.classList.contains('is-target')).toBe(true)
    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
  })

  it('lands on the rows of a file card the page holds without the card element', () => {
    document.body.innerHTML = `<table class="diff" data-key="src_app_ts"><tbody>
      <tr id="L-src_app_ts-new-3" class="add"></tr></tbody></table>`
    expect(followLink('#line:src/app.ts:3')).toBe(true)
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(true)
  })

  it('jumps to a layer on a page that has no rail', () => {
    document.body.innerHTML = '<section class="layer" id="layer-auth"></section>'
    expect(followLink('#layer:auth')).toBe(true)
  })

  it('answers false for a link that does not parse and for a target the page does not hold', () => {
    expect(followLink('#section-2')).toBe(false)
    expect(followLink('')).toBe(false)
    expect(followLink('#file:src/gone.ts')).toBe(false)
    expect(followLink('#line:src/gone.ts:1')).toBe(false)
    expect(followLink('#hunk:src/app.ts#9')).toBe(false)
  })

  it('keeps a percent escape that belongs to the path', () => {
    // sanitizeKey turns every character outside [A-Za-z0-9_-] into `_`.
    document.body.innerHTML = `<table class="diff" data-key="src_a_20b_ts"><tbody>
      <tr id="L-src_a_20b_ts-new-3" class="add"></tr></tbody></table>`
    expect(followLink('#line:src/a%20b.ts:3')).toBe(true)
    expect(document.querySelector('#L-src_a_20b_ts-new-3')?.classList.contains('is-target')).toBe(true)
  })

  it('reads a percent-encoded fragment', () => {
    expect(followLink('#line%3Asrc/app.ts%3A3')).toBe(true)
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(true)
  })
})

describe('initDeepLinks', () => {
  it('follows a click on a canvas link the markdown wrote and leaves the URL shareable', () => {
    const root = page()
    const note = document.createElement('div')
    note.innerHTML = renderMarkdown('See [line 3](#line:src/app.ts:3).')
    root.appendChild(note)
    const links = initDeepLinks(root)
    const anchor = note.querySelector('a[data-link]')
    expect(anchor?.getAttribute('data-link')).toBe('#line:src/app.ts:3')
    const event = click(anchor)
    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(true)
    expect(window.location.hash).toBe('#line:src/app.ts:3')
    links.stop()
  })

  it('leaves a rail link, a plain anchor, and a modified click to the browser', () => {
    const root = page()
    const links = initDeepLinks(root)
    const rail = document.querySelector('.rail a[href="#layer-auth"]')
    expect(click(rail).defaultPrevented).toBe(false)
    const note = document.createElement('div')
    note.innerHTML = '<a href="#line:src/app.ts:3" data-link="#line:src/app.ts:3">l</a>'
    root.appendChild(note)
    expect(click(note.querySelector('a'), { metaKey: true }).defaultPrevented).toBe(false)
    expect(click(note.querySelector('a'), { button: 1 }).defaultPrevented).toBe(false)
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(false)
    links.stop()
  })

  it('follows an anchor that carries the link in its href alone', () => {
    const root = page()
    const links = initDeepLinks(root)
    const note = document.createElement('div')
    note.innerHTML = '<a href="#layer:auth">auth</a>'
    root.appendChild(note)
    expect(click(note.querySelector('a')).defaultPrevented).toBe(true)
    expect(document.querySelector('#layer-auth')?.classList.contains('is-target')).toBe(true)
    links.stop()
  })

  it('ignores a click that lands on no element', () => {
    page()
    const links = initDeepLinks(document)
    expect(() => document.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))).not.toThrow()
    links.stop()
  })

  it('jumps to the fragment the page was opened with', () => {
    setHash('#line:src/app.ts:3')
    const root = page()
    const links = initDeepLinks(root)
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(true)
    links.stop()
  })

  it('skips the first jump when the caller asks it to, and jumps on demand', () => {
    setHash('#line:src/app.ts:3')
    const root = page()
    const links = initDeepLinks(root, { jumpOnInit: false })
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(false)
    expect(links.followHash()).toBe(true)
    expect(links.follow('#layer:auth')).toBe(true)
    links.stop()
  })

  it('jumps on a hashchange and does nothing for a hash that is not a canvas link', () => {
    const root = page()
    const links = initDeepLinks(root)
    setHash('#line:src/app.ts:3')
    window.dispatchEvent(new window.Event('hashchange'))
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(true)
    setHash('#not-a-canvas-link')
    expect(() => window.dispatchEvent(new window.Event('hashchange'))).not.toThrow()
    links.stop()
  })

  it('stops its listeners, so two renders never jump twice', () => {
    const root = page()
    const first = initDeepLinks(root)
    first.stop()
    const second = initDeepLinks(root)
    const note = document.createElement('div')
    note.innerHTML = '<a href="#line:src/app.ts:3" data-link="#line:src/app.ts:3">l</a>'
    root.appendChild(note)
    /** @type {Array<string | URL | null | undefined>} */
    const pushed = []
    const real = window.history.pushState.bind(window.history)
    window.history.pushState = (...args) => {
      pushed.push(args[2])
      real(...args)
    }
    click(note.querySelector('a'))
    window.history.pushState = real
    expect(pushed).toEqual(['#line:src/app.ts:3'])
    second.stop()
  })

  it('adds one entry for a link followed twice, also when the address escapes its path', () => {
    const root = page()
    const pushState = vi.spyOn(window.history, 'pushState')
    for (const href of ['#line:src/app.ts:3', '#file:src/a b.ts']) {
      navigateLink(href, root)
      navigateLink(href, root)
    }
    expect(window.location.hash).toBe('#file:src/a%20b.ts')
    expect(pushState).toHaveBeenCalledTimes(2)
    pushState.mockRestore()
  })

  it('keeps the jump when the page has no session history', () => {
    const root = page()
    const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {
      throw new Error('no history')
    })
    const links = initDeepLinks(root)
    const note = document.createElement('div')
    note.innerHTML = '<a href="#line:src/app.ts:3" data-link="#line:src/app.ts:3">l</a>'
    root.appendChild(note)
    expect(() => click(note.querySelector('a'))).not.toThrow()
    expect(document.querySelector('#L-src_app_ts-new-3')?.classList.contains('is-target')).toBe(true)
    links.stop()
    pushState.mockRestore()
  })
})

describe('a rendered review screen', () => {
  it('lands on the line of the URL fragment, drawing the card it is in', async () => {
    const { defineLayerElements, renderLayers, setRenderContext } = await import('./layers.js')
    const { renderRail } = await import('./rail.js')
    const artifact = syntheticArtifact()
    const state = emptyState(NOW.toISOString())
    setRenderContext({
      artifact,
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      files: artifact.files,
      patches: toPatchMap(SYNTHETIC_FILES),
      comments: [],
      state,
      now: NOW,
    })
    defineLayerElements()
    setHash('#line:src/app.ts:4')
    document.body.innerHTML = `${renderRail(artifact, state)}<main>${renderLayers(artifact, artifact.files, state, [])}</main>`
    const links = initDeepLinks(document.body)
    const row = document.querySelector('#L-src_app_ts-new-4')
    expect(row).not.toBeNull()
    expect(row?.classList.contains('is-target')).toBe(true)
    expect(links.follow('#layer:run-path')).toBe(true)
    expect(document.querySelector('.rail a[aria-current]')?.getAttribute('href')).toBe('#layer-run-path')
    links.stop()
  })
})
