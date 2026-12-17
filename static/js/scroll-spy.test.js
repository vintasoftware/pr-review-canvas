// @ts-check
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initScrollSpy, markRailCurrent, showRailCurrent } from './scroll-spy.js'

/** @type {{ stop: () => void } | undefined} */
let spy
/** @type {Record<string, number>} */
let tops
/** @type {() => void} */
let resized

const selected = () =>
  Array.from(document.querySelectorAll('.rail a[aria-current]'), a => a.getAttribute('href'))

beforeEach(() => {
  vi.useFakeTimers()
  tops = { overview: 40, 'layer-auth': 600, 'layer-storage': 1400, 'layer-other': 2200 }
  document.body.innerHTML = `<nav class="rail">
    <a href="#overview" aria-current="location">Overview</a>
    <a href="#layer-auth">Auth</a><a href="#layer-storage">Storage</a>
    <a href="#layer-other">Other</a></nav>
    <main><section id="overview"></section><pr-layer><section id="layer-auth"></section></pr-layer>
    <pr-layer><section id="layer-storage"></section></pr-layer>
    <pr-layer><section id="layer-other"></section></pr-layer></main>`
  for (const section of document.querySelectorAll('main section')) {
    vi.spyOn(section, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(240, tops[section.id], 800, 400)
    )
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(/** @type {() => void} */ callback) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  spy?.stop()
  spy = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

function scroll() {
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(20)
}

/**
 * Whether the browser draws `el`, as jsdom, which lays nothing out, cannot say.
 * @param {Element | null} el
 * @param {boolean} shown
 */
function drawn(el, shown) {
  if (el === null) {
    throw new Error('missing element')
  }
  const rects = shown ? [new DOMRect()] : []
  vi.spyOn(el, 'getClientRects').mockReturnValue(/** @type {DOMRectList} */ (/** @type {unknown} */ (rects)))
}

describe('initScrollSpy', () => {
  it('follows scrolling down, jumping over layers, and returning to Overview', () => {
    spy = initScrollSpy(document.body)
    expect(selected()).toEqual(['#overview'])
    tops = { overview: -700, 'layer-auth': -140, 'layer-storage': 660, 'layer-other': 1460 }
    scroll()
    expect(selected()).toEqual(['#layer-auth'])
    tops = { overview: -2200, 'layer-auth': -1640, 'layer-storage': -840, 'layer-other': -40 }
    scroll()
    expect(selected()).toEqual(['#layer-other'])
    tops = { overview: 40, 'layer-auth': 600, 'layer-storage': 1400, 'layer-other': 2200 }
    scroll()
    expect(selected()).toEqual(['#overview'])
  })

  it('never marks a hidden section, so one layer at a time marks the layer that shows', () => {
    // Nothing reaches the upper third, so the first section that shows is the one marked.
    for (const id of ['overview', 'layer-auth']) {
      const hidden = document.getElementById(id)
      if (hidden !== null) {
        hidden.hidden = true
      }
    }
    spy = initScrollSpy(document.body)
    expect(selected()).toEqual(['#layer-storage'])
    tops = { overview: 0, 'layer-auth': 0, 'layer-storage': -900, 'layer-other': 100 }
    scroll()
    expect(selected()).toEqual(['#layer-other'])
  })

  it('reads the initial scroll position without changing the URL or focus', () => {
    tops = { overview: -1200, 'layer-auth': -640, 'layer-storage': 160, 'layer-other': 960 }
    const hash = window.location.hash
    const focus = document.activeElement
    spy = initScrollSpy(document.body)
    expect(selected()).toEqual(['#layer-storage'])
    expect(window.location.hash).toBe(hash)
    expect(document.activeElement).toBe(focus)
  })

  it('updates after content changes size and after the viewport resizes', () => {
    spy = initScrollSpy(document.body)
    tops['layer-auth'] = 100
    resized()
    vi.advanceTimersByTime(20)
    expect(selected()).toEqual(['#layer-auth'])
    tops['layer-auth'] = 600
    window.dispatchEvent(new Event('resize'))
    vi.advanceTimersByTime(20)
    expect(selected()).toEqual(['#overview'])
  })

  it('follows the page whatever the rail lists, marking nothing while it lists no link to the section read', () => {
    // The Files index lists the overview and no layer: reading a layer marks nothing.
    const rail = document.querySelector('nav.rail')
    if (rail === null) {
      throw new Error('missing rail')
    }
    rail.innerHTML =
      '<a href="#overview" aria-current="location">Overview</a><a href="#file:src/a.ts">a.ts</a>'
    spy = initScrollSpy(document.body)
    expect(selected()).toEqual(['#overview'])
    tops = { overview: -700, 'layer-auth': -140, 'layer-storage': 660, 'layer-other': 1460 }
    scroll()
    expect(selected()).toEqual([])
    // Back to the layers, the same scrollspy marks the layer being read.
    rail.innerHTML = '<a href="#overview">Overview</a><a href="#layer-auth">Auth</a>'
    scroll()
    expect(selected()).toEqual(['#layer-auth'])
  })

  it('marks nothing on a page with no section', () => {
    document.body.innerHTML = '<nav class="rail"><a href="#overview">Overview</a></nav><main></main>'
    spy = initScrollSpy(document.body)
    scroll()
    expect(selected()).toEqual([])
  })

  it('finds the current links after the sidebar is redrawn', () => {
    spy = initScrollSpy(document.body)
    const rail = document.querySelector('.rail')
    if (rail === null) {
      throw new Error('missing rail')
    }
    rail.innerHTML = '<a href="#overview">Overview</a><a href="#layer-auth">Auth</a>'
    tops['layer-auth'] = 100
    scroll()
    expect(selected()).toEqual(['#layer-auth'])
  })

  it('cancels a pending update and removes listeners when stopped', () => {
    spy = initScrollSpy(document.body)
    tops['layer-auth'] = 100
    window.dispatchEvent(new Event('scroll'))
    spy.stop()
    scroll()
    window.dispatchEvent(new Event('resize'))
    vi.advanceTimersByTime(20)
    expect(selected()).toEqual(['#overview'])
  })

  it('brings the current chip into the middle of a strip that scrolls sideways, and leaves a rail that does not', () => {
    document.body.innerHTML = `<nav class="rail"><ul class="tree">
      <li><a href="#overview">Overview</a></li><li><a href="#layer-auth">Auth</a></li></ul></nav>`
    const strip = document.querySelector('.tree')
    const chip = document.querySelector('a[href="#layer-auth"]')
    if (!(strip instanceof HTMLElement && chip instanceof HTMLElement)) {
      throw new Error('missing strip')
    }
    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 40))
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue(new DOMRect(900, 0, 200, 40))
    drawn(chip.closest('li'), true)
    // A rail that fits its box is a column: nothing scrolls.
    markRailCurrent(document, 'layer-auth')
    expect(strip.scrollLeft).toBe(0)
    Object.defineProperty(strip, 'scrollWidth', { value: 1400 })
    Object.defineProperty(strip, 'clientWidth', { value: 400 })
    showRailCurrent(chip)
    expect(strip.scrollLeft).toBe(800)
    showRailCurrent(null)
    expect(strip.scrollLeft).toBe(800)
  })

  it('marks the file at the top of the screen in a rail that lists files, past a card that takes no room', () => {
    document.body.innerHTML = `<nav class="rail"><a href="#overview">Overview</a>
      <a class="mk" href="#file-a"></a><a class="mk" href="#file-b"></a><a class="mk" href="#file-c"></a></nav>
      <main><section id="overview"></section><pr-layer><section id="layer-auth">
      <article class="file" id="file-a"></article><details><article class="file" id="file-c"></article></details>
      <article class="file" id="file-b"></article></section></pr-layer></main>`
    tops = { overview: -900, 'layer-auth': 40, 'file-a': 120, 'file-c': 0, 'file-b': 700 }
    for (const el of document.querySelectorAll('main section, article')) {
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => new DOMRect(240, tops[el.id], 800, 400))
      // A card in a closed group takes no room.
      const rects = el.id === 'file-c' ? [] : [new DOMRect()]
      vi.spyOn(el, 'getClientRects').mockReturnValue(
        /** @type {DOMRectList} */ (/** @type {unknown} */ (rects))
      )
    }
    spy = initScrollSpy(document.body)
    expect(selected()).toEqual(['#file-a'])
    // A card nearly gone above the screen is no longer the one read.
    tops = { ...tops, 'file-a': -340, 'file-b': 60 }
    scroll()
    expect(selected()).toEqual(['#file-b'])
    // The layer's opening, before its first card, marks no file.
    tops = { ...tops, 'layer-auth': 200, 'file-a': 500, 'file-b': 900 }
    scroll()
    expect(selected()).toEqual([])
  })

  it('marks the card a link landed on while it shows, though the page cannot bring it to the top', () => {
    document.body.innerHTML = `<nav class="rail"><a href="#overview">Overview</a>
      <a class="mk" href="#file-a"></a><a class="mk" href="#file-b"></a></nav>
      <main><section id="overview"></section><pr-layer><section id="layer-auth">
      <article class="file" id="file-a"></article></section></pr-layer>
      <pr-layer><section id="layer-other"><article class="file" id="file-b" tabindex="-1"></article>
      </section></pr-layer></main>`
    tops = { overview: -900, 'layer-auth': -200, 'file-a': 120, 'layer-other': 600, 'file-b': 700 }
    for (const el of document.querySelectorAll('main section, article')) {
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => new DOMRect(240, tops[el.id], 800, 400))
      drawn(el, true)
    }
    spy = initScrollSpy(document.body)
    expect(selected()).toEqual(['#file-a'])
    // The last card, low on the screen at the end of the page, takes the focus a link moves to it.
    const landed = document.querySelector('#file-b')
    if (landed instanceof HTMLElement) landed.focus()
    vi.advanceTimersByTime(20)
    expect(selected()).toEqual(['#file-b'])
    // Once the reader scrolls it off the screen, the card at the top is read again.
    tops = { ...tops, 'layer-other': 1000, 'file-b': 1100 }
    scroll()
    expect(selected()).toEqual(['#file-a'])
  })

  it('scrolls a list that scrolls up and down only when the current row is out of its view', () => {
    document.body.innerHTML = `<nav class="rail"><ul class="tree"><li class="grp"><ul class="rail-files">
      <li class="file-row"><a class="mk" href="#file-a"></a></li></ul></li></ul></nav>`
    const list = document.querySelector('.rail-files')
    const nav = document.querySelector('nav.rail')
    const row = document.querySelector('.file-row')
    const mark = document.querySelector('.mk')
    if (!(list instanceof HTMLElement && nav instanceof HTMLElement && row instanceof HTMLElement)) {
      throw new Error('missing list')
    }
    let rowTop = 150
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, rowTop, 240, 20))
    drawn(row, true)
    // The rail beside the page scrolls: a row in its view stays where it is.
    vi.spyOn(nav, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 240, 200))
    Object.defineProperty(nav, 'scrollHeight', { value: 1000 })
    Object.defineProperty(nav, 'clientHeight', { value: 200 })
    showRailCurrent(mark)
    expect(nav.scrollTop).toBe(0)
    // Out of view, the row comes to the middle.
    rowTop = 500
    showRailCurrent(mark)
    expect(nav.scrollTop).toBe(310)
    // The Files list on a narrow screen scrolls on its own, and the page's rail does not.
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 100))
    Object.defineProperty(list, 'scrollHeight', { value: 600 })
    Object.defineProperty(list, 'clientHeight', { value: 100 })
    rowTop = 140
    showRailCurrent(mark)
    expect(list.scrollTop).toBe(100)
    expect(nav.scrollTop).toBe(310)
    // A row the rail does not draw, as inside a folded folder, has no place: nothing scrolls to it.
    drawn(row, false)
    rowTop = 900
    showRailCurrent(mark)
    expect(list.scrollTop).toBe(100)
  })

  it('handles a screen without review sections', () => {
    document.body.innerHTML = '<main>No canvas yet</main>'
    spy = initScrollSpy(document.body)
    scroll()
    expect(selected()).toEqual([])
  })
})
