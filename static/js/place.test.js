// @ts-check
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LAYER_VIEW, isLayerView, LAYER_VIEW_LABELS, LAYER_VIEWS } from './layer-views.js'
import { elementForHash, initPlace, keepPlace, sectionOf, showOnly } from './place.js'
import { pageSections } from './scroll-spy.js'

/** The page's watch on its own height, which place.js makes once: the test DOM lays nothing out. */
const resized = vi.hoisted(() => {
  /** @type {{ tell: () => void }} */
  const watch = { tell: () => {} }
  globalThis.ResizeObserver = class {
    /** @param {ResizeObserverCallback} tell */
    constructor(tell) {
      watch.tell = () => tell([], this)
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  return watch
})

/** @type {HTMLElement} */
let root
/** @type {ReturnType<typeof initPlace> | undefined} */
let place

const PAGE = `
    <header class="hdr"><button id="settings">settings</button></header>
    <nav class="rail"><ul>
      <li><a href="#overview" aria-current="location">Overview</a></li>
      <li><a href="#layer-auth">Auth</a></li>
      <li><a href="#layer-storage">Storage</a></li>
      <li><a href="#layer-other">Other</a></li>
    </ul></nav>
    <main id="main">
      <div class="stale-bar outdated-bar">outdated</div>
      <section class="panel" id="overview"><a href="#line:src/auth.ts:4" data-link="#line:src/auth.ts:4">line 4</a></section>
      <pr-layer><section class="layer" id="layer-auth"><article class="file" id="file-src_auth_ts"><table><tr id="src_auth_ts-new-4"><td>row</td></tr></table></article></section></pr-layer>
      <pr-layer><section class="layer" id="layer-storage"><div class="more-hunks"><a href="#layer-auth">2 more chunks in layer 1</a></div></section></pr-layer>
      <pr-layer><section class="panel" id="layer-other"><details></details></section></pr-layer>
    </main>`

beforeEach(() => {
  root = document.createElement('pr-app')
  root.innerHTML = PAGE
  document.body.replaceChildren(root)
})

afterEach(() => {
  place?.stop()
  place = undefined
  window.location.hash = ''
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** @param {string} id */
const section = id => {
  const el = root.querySelector(`#${id}`)
  if (!(el instanceof HTMLElement)) {
    throw new Error(`no #${id}`)
  }
  return el
}

const shownIds = () =>
  pageSections(root)
    .filter(s => !s.hidden)
    .map(s => s.id)

/** @param {Element | null} el */
const click = el => el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

/** @param {Element | null} el */
const reveal = el => el?.dispatchEvent(new Event('reveal-code', { bubbles: true }))

/**
 * Back or forward to an entry, as the browser tells of it.
 * @param {string} hash
 * @param {unknown} [state]
 */
const arriveAt = (hash, state = null) => {
  window.history.replaceState(state, '', hash === '' ? window.location.pathname : hash)
  window.dispatchEvent(new PopStateEvent('popstate', { state }))
}

/**
 * Puts an element at `at.top`, which a scroll of the page changes.
 * @param {HTMLElement} el
 * @param {{ top: number }} at
 */
const layOut = (el, at) => {
  el.scrollIntoView = vi.fn()
  vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, at.top, 100, 20))
  vi.spyOn(window, 'scrollBy').mockImplementation((...args) => void (at.top -= Number(args[1])))
}

describe('the layer views', () => {
  it('names two views, all by default, each with a label', () => {
    expect(LAYER_VIEWS).toEqual(['all', 'one'])
    expect(DEFAULT_LAYER_VIEW).toBe('all')
    expect(isLayerView('one')).toBe(true)
    expect(isLayerView('points')).toBe(false)
    expect(isLayerView('some')).toBe(false)
    expect(isLayerView(1)).toBe(false)
    expect(Object.keys(LAYER_VIEW_LABELS)).toEqual(['all', 'one'])
  })
})

describe('the sections of the page', () => {
  it('lists the overview and every layer in page order', () => {
    expect(pageSections(root).map(s => s.id)).toEqual([
      'overview',
      'layer-auth',
      'layer-storage',
      'layer-other',
    ])
  })

  it('finds the section that holds an element, and none for the header', () => {
    expect(sectionOf(root, root.querySelector('#src_auth_ts-new-4'))?.id).toBe('layer-auth')
    expect(sectionOf(root, section('layer-other'))?.id).toBe('layer-other')
    expect(sectionOf(root, root.querySelector('#settings'))).toBeNull()
    expect(sectionOf(root, null)).toBeNull()
    // An element of another tree is not on this page.
    const stray = document.createElement('section')
    stray.id = 'overview'
    document.body.appendChild(stray)
    expect(sectionOf(root, stray)).toBeNull()
  })

  it('shows one section and hides the rest', () => {
    showOnly(root, section('layer-storage'))
    expect(shownIds()).toEqual(['layer-storage'])
  })

  it('resolves a plain fragment to its element and leaves canvas links to the deep links', () => {
    expect(elementForHash(root, '#layer-auth')?.id).toBe('layer-auth')
    expect(elementForHash(root, 'overview')?.id).toBe('overview')
    expect(elementForHash(root, '#layer%2Dauth')?.id).toBe('layer-auth')
    expect(elementForHash(root, '#file:src/auth.ts')).toBeNull()
    expect(elementForHash(root, '#')).toBeNull()
    expect(elementForHash(root, '#nope')).toBeNull()
  })
})

describe('initPlace', () => {
  it('leaves every section on the page in the all view', () => {
    place = initPlace(root, { view: 'all' })
    expect(shownIds()).toHaveLength(4)
    // A target inside a layer changes nothing here.
    reveal(section('layer-auth'))
    expect(shownIds()).toHaveLength(4)
  })

  it('opens on the overview alone in the one view, and leaves the bar above the canvas', () => {
    place = initPlace(root, { view: 'one' })
    expect(shownIds()).toEqual(['overview'])
    expect(root.querySelector('.stale-bar')?.hasAttribute('hidden')).toBe(false)
  })

  it('opens on the layer the URL names', () => {
    window.location.hash = '#layer-storage'
    place = initPlace(root, { view: 'one' })
    expect(shownIds()).toEqual(['layer-storage'])
  })

  it('shows the layer that holds whatever is scrolled to', () => {
    place = initPlace(root, { view: 'one' })
    reveal(root.querySelector('#src_auth_ts-new-4'))
    expect(shownIds()).toEqual(['layer-auth'])
    // The overview again, the way `g o` gets there.
    reveal(section('overview'))
    expect(shownIds()).toEqual(['overview'])
    // A target outside every section, such as the chat pane, changes nothing.
    reveal(root.querySelector('#settings'))
    expect(shownIds()).toEqual(['overview'])
  })

  it('shows the layer a rail link or a "more chunks" link points at before the browser scrolls', () => {
    place = initPlace(root, { view: 'one' })
    click(root.querySelector('nav.rail a[href="#layer-storage"]'))
    expect(shownIds()).toEqual(['layer-storage'])
    click(root.querySelector('.more-hunks a'))
    expect(shownIds()).toEqual(['layer-auth'])
  })

  it('leaves a modified click, and one on no link, alone', () => {
    place = initPlace(root, { view: 'one' })
    root
      .querySelector('nav.rail a[href="#layer-storage"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    expect(shownIds()).toEqual(['overview'])
    click(root.querySelector('#settings'))
    expect(shownIds()).toEqual(['overview'])
  })

  it('follows the address to a hidden layer and scrolls to it, since the browser could not', () => {
    place = initPlace(root, { view: 'one' })
    const scrolled = vi.fn()
    section('layer-other').scrollIntoView = scrolled
    const pushState = vi.spyOn(window.history, 'pushState')
    arriveAt('#layer-other')
    expect(shownIds()).toEqual(['layer-other'])
    // This page has no canvas, so no bar over the layer: the layer itself goes to the top.
    expect(scrolled).toHaveBeenCalledWith({ block: 'start' })
    // Back and forward move along the history; they write no entry.
    expect(pushState).not.toHaveBeenCalled()
    arriveAt('')
    expect(shownIds()).toEqual(['overview'])
  })

  it('raises reveal-code on what a plain fragment names in the all view, when it opens, on a click, and on back or forward', () => {
    /** @type {string[]} */
    const revealed = []
    root.addEventListener('reveal-code', event => {
      if (event.target instanceof Element) revealed.push(event.target.id)
    })
    window.location.hash = '#layer-storage'
    place = initPlace(root, { view: 'all' })
    place.open()
    expect(revealed).toEqual(['layer-storage'])
    click(root.querySelector('.more-hunks a'))
    expect(revealed).toEqual(['layer-storage', 'layer-auth'])
    arriveAt('#layer-other')
    expect(revealed).toEqual(['layer-storage', 'layer-auth', 'layer-other'])
    // A fragment that names nothing on the page reveals nothing.
    arriveAt('#nowhere')
    expect(revealed).toHaveLength(3)
    expect(shownIds()).toHaveLength(4)
  })

  it('opens an open point a fragment names, on a click and on back or forward to a hidden layer', () => {
    document.documentElement.dataset['points'] = 'compact'
    section('layer-storage').insertAdjacentHTML(
      'beforeend',
      '<ol class="findings"><li class="finding" id="point-a" data-point="a"></li><li class="finding is-handled" id="point-b" data-point="b"></li></ol>'
    )
    section('overview').insertAdjacentHTML('beforeend', '<a href="#point-a">a</a><a href="#point-b">b</a>')
    place = initPlace(root, { view: 'one' })
    const [open, acted] = [section('point-a'), section('point-b')]
    click(root.querySelector('#overview a[href="#point-a"]'))
    click(root.querySelector('#overview a[href="#point-b"]'))
    expect(shownIds()).toEqual(['layer-storage'])
    expect(open.hasAttribute('data-expanded')).toBe(true)
    expect(acted.hasAttribute('data-expanded')).toBe(false)
    // Back to it from another layer, folded again by the reader.
    open.removeAttribute('data-expanded')
    showOnly(root, section('overview'))
    open.scrollIntoView = vi.fn()
    arriveAt('#point-a')
    expect(shownIds()).toEqual(['layer-storage'])
    expect(open.hasAttribute('data-expanded')).toBe(true)
    delete document.documentElement.dataset['points']
  })

  it('goes back to the place an entry was left at, and else to what its address names', () => {
    place = initPlace(root, { view: 'all' })
    const scrolled = vi.fn()
    section('layer-other').scrollIntoView = scrolled
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    vi.spyOn(section('layer-auth'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 900, 100, 100))
    arriveAt('#layer-other', { spot: { id: 'layer-auth', top: 40 } })
    expect(scrollBy).toHaveBeenCalledWith(0, 860)
    expect(scrolled).not.toHaveBeenCalled()
    // What the page no longer holds.
    arriveAt('#layer-other', { spot: { id: 'layer-gone', top: 40 } })
    expect(scrolled).toHaveBeenCalledWith({ block: 'start' })
  })

  it('puts what it went to back at its height when the page grows above it, until the reader moves', async () => {
    place = initPlace(root, { view: 'all' })
    const at = { top: 8 }
    layOut(section('layer-other'), at)
    const grow = () => {
      at.top += 300
      resized.tell()
    }
    place.follow('#layer-other')
    grow()
    expect(at.top).toBe(8)
    // A press lets go before its own handler runs.
    window.dispatchEvent(new Event('pointerdown'))
    grow()
    expect(at.top).toBe(308)

    // The browser's own scroll leaves the element where it is, and the page goes on holding it.
    at.top = 8
    place.follow('#layer-other')
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    window.dispatchEvent(new Event('scroll'))
    resized.tell()
    grow()
    expect(at.top).toBe(8)
    // The scrollbar moves it, and the hold ends.
    at.top = -492
    scrollY.mockReturnValue(800)
    window.dispatchEvent(new Event('scroll'))
    await new Promise(done => setTimeout(done))
    grow()
    expect(at.top).toBe(-192)
  })

  it('brings a page kept in memory back to where it was left, until the reader acts', () => {
    place = initPlace(root, { view: 'all' })
    const scrollY = vi.spyOn(window, 'scrollY', 'get')
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrolls = () => {
      scrollTo.mockClear()
      window.dispatchEvent(new Event('scroll'))
      return scrollTo.mock.calls
    }
    for (const act of ['pointerdown', 'keydown', 'wheel']) {
      scrollY.mockReturnValue(700)
      window.dispatchEvent(new Event('pagehide'))
      // Safari tells no scroll yet as it shows the page.
      scrollY.mockReturnValue(0)
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
      expect(scrolls()).toEqual([[0, 700]])
      expect(scrolls()).toEqual([[0, 700]])
      window.dispatchEvent(new Event(act))
      expect(scrolls(), act).toEqual([])
    }
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
    expect(scrolls()).toEqual([])
  })

  it('keeps the line through a change, or what the change left of it', () => {
    place = initPlace(root, { view: 'all' })
    const layer = section('layer-auth')
    layer.innerHTML =
      '<article class="file" id="file-a" data-key="a"><div class="file-h"><i></i></div><table data-key="a"><tr id="L-a-new-1"></tr><tr id="L-a-new-2"></tr></table></article>'
    const file = section('file-a')
    vi.spyOn(file, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 900))
    const line = section('L-a-new-2')
    const at = { top: 400 }
    layOut(line, at)
    keepPlace(root, () => (at.top = 100))
    expect(at.top).toBe(400)
    // The line before one that is folded away stands for it.
    const before = { top: 340 }
    window.dispatchEvent(new Event('keydown'))
    layOut(section('L-a-new-1'), before)
    vi.spyOn(line, 'checkVisibility').mockImplementation(() => at.top === 400)
    keepPlace(root, () => {
      at.top = 0
      before.top = 50
    })
    expect(before.top).toBe(400)
    // What the reader pressed stays under the pointer.
    const title = /** @type {HTMLElement} */ (layer.querySelector('i'))
    const pressed = { top: 20 }
    layOut(title, pressed)
    expect(keepPlace(root, () => (pressed.top = 90), title)).toBe(90)
    expect(pressed.top).toBe(20)
  })

  it('switches views on the open page, keeping the section being read, whatever the rail lists', () => {
    place = initPlace(root, { view: 'one' })
    // The URL still names where the reader was sent, not where they scrolled to since.
    window.location.hash = '#overview'
    place.setView('all')
    expect(shownIds()).toHaveLength(4)
    // The rail lists the files and no layer: the place is the section being read all the same.
    root.querySelector('nav.rail')?.replaceChildren()
    const tops = { overview: -2000, 'layer-auth': -900, 'layer-storage': 10, 'layer-other': 5000 }
    for (const [id, top] of Object.entries(tops)) {
      vi.spyOn(section(id), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 100, 100))
    }
    place.setView('one')
    expect(shownIds()).toEqual(['layer-storage'])
    // Setting the view it already has changes nothing.
    place.setView('one')
    expect(shownIds()).toEqual(['layer-storage'])
  })

  it('keeps the section on screen when the page is redrawn, whatever the URL says', () => {
    window.location.hash = '#layer-storage'
    place = initPlace(root, { view: 'one' })
    expect(shownIds()).toEqual(['layer-storage'])
    // Revealing code moves on to another layer without writing the URL.
    reveal(root.querySelector('#src_auth_ts-new-4'))
    root.innerHTML = PAGE
    expect(shownIds()).toHaveLength(4)
    place.redraw()
    expect(shownIds()).toEqual(['layer-auth'])
    // The listeners are on the element, so the new content is served by the same ones.
    reveal(root.querySelector('#src_auth_ts-new-4'))
    expect(shownIds()).toEqual(['layer-auth'])
  })

  it('stops listening when told to', () => {
    place = initPlace(root, { view: 'one' })
    place.stop()
    reveal(section('layer-auth'))
    expect(shownIds()).toEqual(['overview'])
  })

  it('does nothing on a screen without sections', () => {
    root.innerHTML = '<main id="main"><div class="empty">no canvas</div></main>'
    place = initPlace(root, { view: 'one' })
    place.redraw()
    expect(pageSections(root)).toEqual([])
    // A switch of view finds no section being read, and the URL names no place.
    window.location.hash = ''
    place.switchView('all')
    place.switchView('one')
    expect(window.location.hash).toBe('')
    // Its keys act on nothing, so a link followed from the keyboard moves the focus and rings nothing.
    root.innerHTML =
      '<nav class="rail"><a href="#empty-state">Overview</a></nav><section id="empty-state"></section>'
    click(root.querySelector('a'))
    expect(document.activeElement?.id).toBe('empty-state')
    expect(document.activeElement?.matches(':focus-visible')).toBe(true)
    expect(root.querySelector('.is-focused')).toBeNull()
  })
})
