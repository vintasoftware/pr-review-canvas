// @ts-check
// @vitest-environment happy-dom
// What a canvas link names, and the links of the page as navigation.
import { emptyState } from '../../src/contract/state.js'
import { toPatchMap } from '../../src/git/diff-collector.js'
import { SYNTHETIC_FILES, syntheticArtifact } from '../../src/testing/synthetic.js'
import { linkTarget } from './deep-link.js'
import { wireCardReveal } from './layers.js'
import { decodeHash } from './links.js'
import { renderMarkdown } from './markdown.js'
import { initPlace } from './place.js'

const NOW = new Date('2026-09-10T12:00:00.000Z')

/** A page with one rail item, one layer section, and one file card whose line 2 is folded away. */
function page() {
  document.body.innerHTML = `
    <nav class="rail"><ul class="tree">
      <li><a href="#overview" aria-current="location">Overview</a></li>
      <li><a href="#layer-auth">Auth</a></li>
    </ul></nav>
    <main>
      <pr-layer><section class="layer" id="layer-auth"><article class="file" id="file-src_app_ts"><div class="file-body" hidden>
      <table class="diff" id="hunk-src_app_ts-1" data-key="src_app_ts"><tbody>
        <tr id="L-src_app_ts-new-1" class="ctx"></tr>
        <tr id="L-src_app_ts-new-2" class="add folded noise"></tr>
        <tr id="L-src_app_ts-new-3" class="add"></tr>
      </tbody></table></div></article></section></pr-layer>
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

describe('linkTarget', () => {
  beforeEach(page)

  const idOf = (/** @type {string} */ href) => linkTarget(href)?.el.id

  it('finds the row of a line and puts it in the middle, and a card or a layer at the top', () => {
    expect(linkTarget('#line:src/app.ts:3')).toEqual({
      el: document.querySelector('#L-src_app_ts-new-3'),
      block: 'center',
    })
    expect(linkTarget('#hunk:src/app.ts#1')).toMatchObject({ block: 'center' })
    expect(linkTarget('#file:src/app.ts')).toMatchObject({ block: 'start' })
    expect(linkTarget('#layer:auth')).toMatchObject({ block: 'start' })
  })

  it('ignores a line link whose sanitized key belongs to another file card', () => {
    document.body.innerHTML = `
      <article class="file" id="file-foo_bar" data-path="foo-bar" data-key="foo_bar">
        <table class="diff" data-key="foo_bar"><tbody><tr id="L-foo_bar-new-1"></tr></tbody></table>
      </article>`
    expect(linkTarget('#line:foo_bar:1')).toBeNull()
    expect(idOf('#line:foo-bar:1')).toBe('L-foo_bar-new-1')
  })

  it('falls back to the nearest row when the line is folded as noise', () => {
    expect(idOf('#line:src/app.ts:2')).toBe('L-src_app_ts-new-1')
    expect(document.querySelector('#L-src_app_ts-new-1')?.classList.contains('is-approx')).toBe(true)
  })

  it('finds the rows of a file card the page holds without the card element', () => {
    document.body.innerHTML = `<table class="diff" data-key="src_app_ts"><tbody>
      <tr id="L-src_app_ts-new-3" class="add"></tr></tbody></table>`
    expect(idOf('#line:src/app.ts:3')).toBe('L-src_app_ts-new-3')
  })

  it('finds nothing for a link that does not parse and for a target the page does not hold', () => {
    for (const href of ['#section-2', '', '#file:src/gone.ts', '#line:src/gone.ts:1', '#hunk:src/app.ts#9']) {
      expect(linkTarget(href)).toBeNull()
    }
  })

  it('keeps a percent escape that belongs to the path', () => {
    // sanitizeKey turns every character outside [A-Za-z0-9_-] into `_`.
    document.body.innerHTML = `<table class="diff" data-key="src_a_20b_ts"><tbody>
      <tr id="L-src_a_20b_ts-new-3" class="add"></tr></tbody></table>`
    expect(idOf('#line:src/a%20b.ts:3')).toBe('L-src_a_20b_ts-new-3')
  })

  it('reads a percent-encoded fragment', () => {
    expect(idOf('#line%3Asrc/app.ts%3A3')).toBe('L-src_app_ts-new-3')
  })
})

describe('the links of a page', () => {
  /** @type {ReturnType<typeof initPlace> | undefined} */
  let place
  /** @param {string} html */
  const withLink = html => {
    const root = page()
    const note = document.createElement('div')
    note.innerHTML = html
    root.appendChild(note)
    place = initPlace(root, { view: 'all' })
    return /** @type {HTMLAnchorElement} */ (note.querySelector('a'))
  }
  const row = () => document.querySelector('#L-src_app_ts-new-3')
  afterEach(() => place?.stop())

  it('follows a click on a canvas link the markdown wrote, with the focus, and leaves the URL shareable', () => {
    const stop = wireCardReveal(document.body)
    const anchor = withLink(renderMarkdown('See [line 3](#line:src/app.ts:3).'))
    expect(anchor.getAttribute('data-link')).toBe('#line:src/app.ts:3')
    expect(click(anchor).defaultPrevented).toBe(true)
    expect(row()?.classList.contains('is-target')).toBe(true)
    expect(document.activeElement).toBe(row())
    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
    expect(window.location.hash).toBe('#line:src/app.ts:3')
    stop()
  })

  it('follows an anchor that carries the link in its href alone', () => {
    expect(click(withLink('<a href="#layer:auth">auth</a>')).defaultPrevented).toBe(true)
    expect(document.activeElement?.id).toBe('layer-auth')
  })

  it('leaves a modified click, and a link that names nothing on the page, to the browser', () => {
    const anchor = withLink('<a href="#line:src/app.ts:3" data-link="#line:src/app.ts:3">l</a>')
    expect(click(anchor, { metaKey: true }).defaultPrevented).toBe(false)
    expect(click(anchor, { button: 1 }).defaultPrevented).toBe(false)
    expect(row()?.classList.contains('is-target')).toBe(false)
    place?.stop()
    expect(click(withLink('<a href="#main">skip</a>')).defaultPrevented).toBe(false)
  })

  it('goes to a link typed in the address', () => {
    withLink('')
    setHash('#line:src/app.ts:3')
    window.dispatchEvent(new window.PopStateEvent('popstate'))
    expect(row()?.classList.contains('is-target')).toBe(true)
    setHash('#not-a-canvas-link')
    expect(() => window.dispatchEvent(new window.PopStateEvent('popstate'))).not.toThrow()
  })

  it('adds one entry for a link followed twice, also when the address escapes its path', () => {
    withLink('')
    document.querySelector('article')?.setAttribute('id', 'file-src_a_b_ts')
    const pushState = vi.spyOn(window.history, 'pushState')
    for (const href of ['#layer:auth', '#file:src/a b.ts']) {
      place?.follow(href)
      place?.follow(href)
    }
    expect(window.location.hash).toBe('#file:src/a%20b.ts')
    expect(pushState).toHaveBeenCalledTimes(2)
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
    const place = initPlace(document.body, { view: 'all' })
    place.open()
    expect(document.querySelector('#L-src_app_ts-new-4')?.classList.contains('is-target')).toBe(true)
    place.stop()
  })
})
