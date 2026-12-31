// @ts-check
// Where the reader is, and the one way to move them: the section on screen, what the keys act on, and
// what the address says. A link or a command goes to its target with `jumpTo`, a key with `stepTo`,
// `step` or `openSection`, and a canvas opens on its address with `open`. `initPlace` follows the rail,
// the bars, back and forward, and a switch of view. Each shows the section that holds the target first, so
// nothing the reader is sent to stays hidden.
//
// With `layerView: one` the page shows the overview or a single layer section and hides the rest. The
// reader moves between layers by the rail and by the bar over and under each section, and the page
// scrolls through one layer only. A review mark moves on to the next card only inside the layer on
// screen. With `points` the page shows one stop of the one-point view (`point-view.js`) the same way,
// under a page at its top, and a target no stop shows takes the page to its layers, with a note that
// says so. With `all` every section shows.
import { cssEscape } from './anchors.js'
import { toast } from './commands.js'
import { flash, plainClick, scrollIntoViewSafe } from './dom.js'
import { layerAnchorId } from './keys.js'
import { getRenderContext, openCard, scrollToDrawn } from './layers.js'
import { decodeHash } from './links.js'
import { readingItem } from './nav.js'
import {
  clearStop,
  layerNavHtml,
  placeStepBars,
  removeStepBars,
  showStop,
  stopShowing,
  stopTarget,
} from './point-view.js'
import { expandOpenPoint } from './points.js'
import { stopsOf } from './point-steps.js'
import { markRailCurrent, pageSections, SECTION_SELECTOR, sectionRead } from './scroll-spy.js'

/** @typedef {import('./layer-views.js').LayerView} LayerView */
/** @typedef {import('./layer-views.js').PageView} PageView */
/** @typedef {import('./nav.js').NavItem} NavItem */
/** @typedef {import('./point-steps.js').Stop} Stop */

/**
 * The state of a history entry that a stop or a one-layer step opened. Its scroll means nothing
 * while all the layers show, so back or forward to it there goes to what its fragment names. Every
 * other entry keeps the scroll the browser brings back.
 */
const STOP_ENTRY = { stop: true }

/**
 * Writes the history entry of the place the reader goes to. When the address names that place already,
 * the entry on screen is replaced, as the browser does for a link, so Back has nothing extra to undo. It
 * is not left as it was, since the view can have changed since, and `state` says whether Back to it
 * restores its scroll. A plain entry is written before the page scrolls, so Back restores the position
 * being left.
 * @param {string} fragment
 * @param {typeof STOP_ENTRY | null} [state]
 */
export function writeEntry(fragment, state = null) {
  const { history, location } = window
  const named = new URL(fragment, location.href).href === location.href
  history[named ? 'replaceState' : 'pushState'](state, '', fragment)
}

/** How far below the top of the screen a card's top may sit and still be the one being read. */
const READING_SLACK = 16

/**
 * What the keys act on: a card, an attention point, a point's row in the diff, or a line. One for the
 * page, since a link in the chat or in a diagram moves it too.
 * @type {HTMLElement | null}
 */
let focusedEl = null

/**
 * The element last focused, while it is still on the page, shown or not: where a step between
 * points goes on from. What a key acts on is `keyTarget`.
 */
export const lastFocused = () => (focusedEl?.isConnected === true ? focusedEl : null)

/**
 * Makes `el` what the keys act on, in place of what they acted on before. The keyboard focus stays
 * where it is.
 * @param {HTMLElement} el
 * @param {boolean} [ringed] whether it shows the ring: by default when it has the focus from the
 *   keyboard, and not after a click
 */
function landOn(el, ringed = el.matches(':focus-visible')) {
  // A page with no canvas has no keys to act on anything, so it shows no ring.
  if (document.querySelector(SECTION_SELECTOR) === null) {
    return
  }
  for (const marked of document.querySelectorAll('.is-focused')) {
    marked.classList.remove('is-focused')
  }
  focusedEl = el
  el.classList.toggle('is-focused', ringed)
}

/**
 * Lands on `el` with the keyboard focus, as the browser moves it for a plain fragment, so a screen
 * reader reads where the reader went. An element that takes no focus of its own takes it from code only.
 * @param {HTMLElement} el
 * @param {boolean} [ringed]
 */
export function focusOn(el, ringed) {
  if (!el.hasAttribute('tabindex')) {
    el.tabIndex = -1
  }
  el.focus({ preventScroll: true })
  landOn(el, ringed)
}

/**
 * Brings the section that holds `el` on screen, scrolls to `el` and lands on it.
 * @param {HTMLElement} el
 */
function goTo(el) {
  scrollIntoViewSafe(el, 'start')
  // After the scroll: showing its section landed on the section.
  landOn(el)
}

/**
 * Goes to `el` as a link does, with the focus, and highlights it.
 * @param {HTMLElement} el
 * @param {ScrollLogicalPosition} [block]
 */
export function jumpTo(el, block) {
  scrollIntoViewSafe(el, block)
  flash(el)
  focusOn(el)
}

/**
 * Goes to `el` with the ring, as a key does and as a canvas opens on its address. The scroll comes first,
 * since it opens what hides `el`: a hidden element cannot take the focus.
 * @param {HTMLElement} root
 * @param {HTMLElement} el
 * @param {ScrollLogicalPosition} [block] `start` for a card, `center` for a point
 * @param {{ openTarget?: boolean }} [reveal] `openTarget: false` keeps a closed card closed
 */
export function stepTo(root, el, block = 'start', reveal) {
  scrollToDrawn(root, el, block, reveal)
  focusOn(el, true)
}

/**
 * The height of the outdated-canvas bar, which sticks to the top of the screen over the cards.
 * @param {ParentNode} root
 */
export function stickyTop(root) {
  return root.querySelector('.outdated-bar')?.getBoundingClientRect().height ?? 0
}

/**
 * An element's top in viewport pixels, or null when it is not drawn: hidden, in a closed details,
 * whose content keeps its size, or on a page without layout.
 * @param {Element} el
 */
function drawnTop(el) {
  const rect = el.getBoundingClientRect()
  return (rect.width === 0 && rect.height === 0) || !el.checkVisibility() ? null : rect.top
}

/**
 * The element, or when it is not drawn the nearest one around it that is and has an id, such as its card.
 * @param {Element | null} el
 */
function drawnAround(el) {
  let node = el
  while (node !== null && drawnTop(node) === null) {
    node = node.parentElement?.closest('[id]') ?? null
  }
  return node
}

/**
 * The card at the top of the screen, or null on a page without layout.
 * @param {ParentNode} root
 * @param {ReadonlyArray<NavItem>} order
 */
export function readingCard(root, order) {
  const card = (/** @type {NavItem} */ item) => root.querySelector(`#${cssEscape(item.id)}`)
  const reading = readingItem(
    order,
    item => {
      const el = card(item)
      return el === null ? null : drawnTop(el)
    },
    stickyTop(root) + READING_SLACK
  )
  return reading === null ? null : card(reading)
}

/**
 * Where the item in focus shows: the item, or what holds it when it is not drawn. A point shows in
 * two places, its card and its row in the diff. Null once the reader has scrolled both away, or on
 * to a card inside the item.
 * @param {ParentNode} root
 * @param {ReadonlyArray<NavItem>} order
 * @returns {Element | null}
 */
export function focusOnScreen(root, order) {
  const card = readingCard(root, order)
  if (card === null) {
    return lastFocused()
  }
  const line = stickyTop(root) + READING_SLACK
  const el = drawnAround(lastFocused())
  const point = el?.closest('[data-point]')?.getAttribute('data-point') ?? ''
  const row = drawnAround(root.querySelector(`tr[data-point="${cssEscape(point)}"]`))
  const shown = [el, row].find(place => {
    if (place === null || (place !== card && place.contains(card))) return false
    const { top, bottom } = place.getBoundingClientRect()
    return bottom > line && top < window.innerHeight
  })
  return shown ?? null
}

/**
 * What the keys act on and the layers and files step from: the item in focus where it shows, else
 * the card at the top of the screen.
 * @param {ParentNode} root
 * @param {ReadonlyArray<NavItem>} order
 */
export const keyTarget = (root, order) => focusOnScreen(root, order) ?? readingCard(root, order)

/**
 * True for an element in a section the page is not showing, whatever else hides it inside that
 * section, such as its closed layer. It hides nothing for good: `reveal-code` on anything inside
 * it shows the section.
 * @param {Element} el
 */
export function inHiddenSection(el) {
  return el.closest(SECTION_SELECTOR)?.hasAttribute('hidden') === true
}

/**
 * True for the overview or a layer section, the elements one layer at a time shows and hides.
 * @param {Element} el
 */
export function isPageSection(el) {
  return el.matches(SECTION_SELECTOR)
}

/**
 * The section that holds an element, itself when it is one, or null for an element outside every
 * section, such as the header or the chat pane.
 * @param {ParentNode} root
 * @param {EventTarget | null} target
 * @returns {HTMLElement | null}
 */
export function sectionOf(root, target) {
  if (!(target instanceof Element)) {
    return null
  }
  const section = target.closest(SECTION_SELECTOR)
  return section instanceof HTMLElement && root.contains(section) ? section : null
}

/**
 * Shows one section and hides the others. The `hidden` attribute does the hiding, so the styles
 * of a section never fight it and the scrollspy skips what is hidden.
 * @param {ParentNode} root
 * @param {HTMLElement} section
 */
export function showOnly(root, section) {
  for (const other of pageSections(root)) {
    other.hidden = other !== section
  }
}

/**
 * The element a plain fragment names, `#layer-auth` or `#overview`. A canvas link (`#file:`,
 * `#line:`, …) names no element and is deep-link.js's to follow; it reveals its target on the way.
 * @param {ParentNode} root
 * @param {string} hash
 * @returns {HTMLElement | null}
 */
export function elementForHash(root, hash) {
  const id = decodeHash(hash.startsWith('#') ? hash.slice(1) : hash)
  const el = id === '' ? null : root.querySelector(`#${cssEscape(id)}`)
  return el instanceof HTMLElement ? el : null
}

/**
 * Keeps one section on screen at a time while the view is `one` or `points`, and gets out of the
 * way while it is `all`. Made once for the app element; `redraw` runs after every render, before
 * the deep links follow the URL, so a link into a layer lands on a layer that is showing. The URL
 * names the section on the first draw; after that the section last shown is the reader's place.
 * It owns the view on screen, and the layer view the settings choose, which the rail's switch
 * goes to from the one-point view; `onView` hears of every change of view.
 * @param {HTMLElement} root
 * @param {{ view: PageView, layersView?: LayerView, onView?: (view: PageView) => void }} opts
 *   `layersView` defaults to `view` when that is a layer view
 */
export function initPlace(root, opts) {
  let view = opts.view
  /** @type {LayerView} */
  let layersView = opts.layersView ?? (view === 'points' ? 'all' : view)
  /**
   * The fragment of the section or stop on screen while one shows at a time, empty before the
   * first draw. A fragment and not the element, since a render replaces the sections.
   */
  let shownHash = ''
  const listeners = new AbortController()

  /** The stops of the canvas on the page, none before the first render. */
  const stops = () => {
    const ctx = getRenderContext()
    return ctx === null ? [] : stopsOf(ctx.artifact)
  }

  /** True while the page reads stop by stop. A canvas with no stops shows one section at a time, as `one` does. */
  const inStops = () => view === 'points' && stops().length > 0

  /** @param {ReadonlyArray<Stop>} all @param {string} fragment */
  const stopNamed = (all, fragment) => all.find(stop => stop.id === decodeHash(fragment.replace(/^#/, '')))

  /**
   * What a fragment names in every view: the element with that id, or what a stop shows, so a
   * point of the Other layer, which has no card, names its row in the diff.
   * @param {string} fragment
   */
  const targetFor = fragment => {
    const stop = stopNamed(stops(), fragment)
    return stop === undefined ? elementForHash(root, fragment) : stopTarget(root, stop)
  }

  /**
   * In the one-layer view, puts the layer bar around `section`. It reads each layer's reviewed mark
   * from the page, so the mark is current without a render.
   * @param {HTMLElement} section
   */
  const showLayerBars = section => {
    const ctx = getRenderContext()
    if (view !== 'one' || ctx === null) {
      return
    }
    const { artifact } = ctx
    /** @param {import('./point-steps.js').Layer} layer */
    const reviewed = layer =>
      root.querySelector(`#${cssEscape(layerAnchorId(layer.key))}`)?.classList.contains('is-reviewed') ===
      true
    const index = artifact.layers.findIndex(layer => layerAnchorId(layer.key) === section.id)
    // The rail is "Review layers", so the bar's name says what it does.
    placeStepBars(section, layerNavHtml(artifact, index, reviewed), 'Previous and next layer')
  }

  /**
   * Shows `section`, or a stop in it, in place of what showed before, which the keys then no longer
   * act on. The first draw replaces nothing.
   * @param {HTMLElement} section
   */
  const showSection = section => {
    showOnly(root, section)
    openCard(section)
    if (shownHash !== '') landOn(section)
    shownHash = `#${section.id}`
    showLayerBars(section)
  }

  /**
   * Shows a stop of the one-point view, or the overview for none.
   * @param {Stop | undefined} stop
   */
  const showPointStop = stop => {
    const ctx = getRenderContext()
    const section =
      stop === undefined ? elementForHash(root, '#overview') : sectionOf(root, stopTarget(root, stop))
    if (ctx === null || section === null) {
      return
    }
    showSection(section)
    shownHash = stop === undefined ? '#overview' : `#${stop.id}`
    showStop(root, section, stops(), stop, ctx.files, ctx.artifact)
    markRailCurrent(root, shownHash.slice(1))
    window.history.replaceState(STOP_ENTRY, '', window.location.href)
  }

  /** @param {HTMLElement | null} section */
  const show = section => {
    if (view !== 'all' && section !== null && section.hidden) {
      showSection(section)
    }
  }

  /** @param {string} fragment */
  const sectionFor = fragment => sectionOf(root, targetFor(fragment))

  /**
   * In the one-point view, the stop that shows `target`, the overview for a target in it, or the
   * layers for a target of a layer no stop shows.
   * @param {Element} target
   */
  const revealInPoints = target => {
    const section = sectionOf(root, target)
    const ctx = getRenderContext()
    if (section === null || ctx === null) {
      return
    }
    const all = stops()
    const current = stopNamed(all, shownHash)
    const stop = section.id === 'overview' ? undefined : stopShowing(all, target, ctx.files, current)
    if (section.id !== 'overview' && stop === undefined) {
      setView(layersView, `#${section.id}`)
      // The view changed under the reader, so the page says why.
      toast(root, 'no stop shows this, so it opens in the layers', { tone: 'note' })
    } else if (stop !== current) {
      showPointStop(stop)
    }
  }

  /**
   * A stop takes the place of the one before under a page at its top, whether a link, a key or
   * back and forward brought it. Only a point's row further down, which stands for a point of the
   * Other layer, is scrolled to from there.
   * @param {HTMLElement | null} target what the stop's fragment names
   */
  const showFromTop = target => {
    window.scrollTo({ top: 0 })
    if (target !== null && target.getBoundingClientRect().top >= window.innerHeight) {
      target.scrollIntoView({ block: 'center' })
    }
  }

  /**
   * Where the page shows one section at a time, shows a section with its bar at the top of the screen,
   * or the section itself without a bar, as on a canvas with no stops. False for a target that is not a
   * section, and where all the layers or a stop show.
   * @param {Element} el
   */
  const showAtTop = el => {
    if (view === 'all' || inStops() || !isPageSection(el)) {
      return false
    }
    el.dispatchEvent(new Event('reveal-code', { bubbles: true }))
    scrollToDrawn(root, root.querySelector('#stop-nav') ?? el, 'start')
    return true
  }

  /**
   * A step to a section shown on its own, from a link or a key: shows it as `showAtTop` does
   * and writes its history entry. False where `showAtTop` is false.
   * @param {Element | null} el
   */
  const openAtTop = el => {
    if (el === null || !showAtTop(el)) {
      return false
    }
    writeEntry(`#${el.id}`, STOP_ENTRY)
    return true
  }

  /**
   * In the one-point view, puts on screen what `fragment` names, under a page at its top. False
   * when it names nothing, or something that took the page to its layers.
   * @param {string} fragment
   */
  const followInPoints = fragment => {
    const el = targetFor(fragment)
    if (el !== null) {
      revealInPoints(el)
    }
    if (el === null || view !== 'points') {
      return false
    }
    showFromTop(el)
    return true
  }

  /**
   * A plain fragment, such as a rail link or the `#layer-…` that `j` and `k` leave in the URL, is
   * one the browser scrolls to on its own, so nothing raises `reveal-code` on its target: it is
   * raised here, which shows the target's section and opens the layer or file it names. An open
   * point it names shows whole, in a compact list too.
   * @param {string} fragment
   */
  const revealFragment = fragment => {
    const el = targetFor(fragment)
    if (el === null) return
    el.dispatchEvent(new Event('reveal-code', { bubbles: true }))
    expandOpenPoint(el)
  }

  const redraw = () => {
    const all = view === 'points' ? stops() : []
    if (all.length > 0) {
      // The one-point view opens where the URL points, else on its first stop.
      const fragment = shownHash || window.location.hash
      const el = targetFor(fragment)
      const ctx = getRenderContext()
      const stop = el === null || ctx === null ? undefined : stopShowing(all, el, ctx.files)
      showPointStop(el?.id === 'overview' ? undefined : (stop ?? all[0]))
      return
    }
    clearStop(root)
    // The other views show no bar. One layer at a time replaces the bars when it shows the section.
    if (view !== 'one') removeStepBars(root)
    revealFragment(window.location.hash)
    if (view === 'all') {
      for (const section of pageSections(root)) {
        section.hidden = false
      }
      return
    }
    const section = sectionFor(shownHash) ?? sectionFor(window.location.hash) ?? pageSections(root)[0] ?? null
    if (section !== null) {
      showSection(section)
    }
  }

  /**
   * Where the reader is: the stop on screen, or in the layers the section being read (the one the
   * scrollspy marks while all show, whatever the rail lists), or the stop the URL names in it, for
   * a reader back from that stop.
   */
  const placeNow = () => {
    const read = view === 'all' ? sectionRead(pageSections(root), window.innerHeight) : undefined
    const at = view === 'all' ? (read === undefined ? '' : `#${read.id}`) : shownHash
    const named = view === 'points' ? undefined : stopNamed(stops(), window.location.hash)
    return named !== undefined && `#${layerAnchorId(named.layer.key)}` === at ? `#${named.id}` : at
  }

  /**
   * @param {PageView} next
   * @param {string} [place] where to open, as `#id`; by default where the reader is (`placeNow`):
   *   the section being read while all show, else the one on screen
   */
  const setView = (next, place) => {
    if (next === view) {
      return
    }
    const here = placeNow()
    // From the overview the points open on the stop the URL names, else on the first stop. On a
    // narrow screen a reader scrolls up past the overview to reach the switch.
    const all = stops()
    const top = stopNamed(all, window.location.hash) ?? all[0]
    shownHash = place ?? (next === 'points' && here === '#overview' ? `#${top?.id ?? 'overview'}` : here)
    view = next
    // The rail is drawn for the new view first, so the stop the redraw shows is the one it marks.
    opts.onView?.(view)
    redraw()
  }

  // Everything that scrolls to a target raises `reveal-code` on it first; a target inside a
  // hidden layer brings that layer on screen the same way it opens a code fold around it.
  root.addEventListener(
    'reveal-code',
    event => {
      if (inStops() && event.target instanceof Element) {
        revealInPoints(event.target)
      } else {
        show(sectionOf(root, event.target))
      }
    },
    { signal: listeners.signal }
  )

  // A rail link or a "more chunks in layer 4" link is a plain fragment: what it names opens here,
  // before the browser's own scroll runs. In the one-point view a stop takes the place of the one
  // before, under a page that stays at the top. In the one-layer view a section does, under its
  // bar at the top of the screen.
  root.addEventListener(
    'click',
    event => {
      const link =
        event.target instanceof Element ? event.target.closest('a[href^="#"]:not([data-act])') : null
      // A modified click opens the link in a new tab and leaves this page where it is.
      if (link === null || !plainClick(/** @type {MouseEvent} */ (event))) {
        return
      }
      const href = link.getAttribute('href') ?? ''
      const fromBar = link.closest('nav.step-nav') !== null
      const target = targetFor(href)
      if (openAtTop(target)) {
        event.preventDefault()
      } else if (!inStops()) {
        revealFragment(href)
      } else if (followInPoints(href)) {
        event.preventDefault()
        writeEntry(href, STOP_ENTRY)
        return
      }
      // The focus goes to the target, as the browser moves it for a fragment. After a bar link, it
      // stays on the new bar.
      if (!fromBar && target !== null) {
        focusOn(target)
      }
    },
    { signal: listeners.signal }
  )

  // Back and forward between plain fragments: what the fragment names opens. The scroll is
  // repeated here when the browser could not scroll to it, its section hidden, or when it brought
  // back a stop's scroll, which means nothing in the layers. In the one-layer view a section opens
  // under its bar at the top of the screen, as from its link.
  window.addEventListener(
    'hashchange',
    () => {
      const fragment = window.location.hash || '#overview'
      const wasPoints = inStops()
      if (wasPoints && followInPoints(fragment)) {
        return
      }
      const el = targetFor(fragment)
      if (el === null || (!wasPoints && showAtTop(el))) return
      if (wasPoints || sectionOf(root, el)?.hidden === true) {
        expandOpenPoint(el)
        goTo(el)
        return
      }
      revealFragment(window.location.hash)
      if (window.history.state?.stop === true) {
        el.scrollIntoView({ block: 'start' })
      }
    },
    { signal: listeners.signal }
  )

  // The reader lands where back and forward go. `hashchange` comes too late for it: it follows a
  // clicked link as well, after a key pressed right behind the click. A stop lands as it shows.
  window.addEventListener(
    'popstate',
    () => {
      const el = inStops() ? null : targetFor(window.location.hash || '#overview')
      if (el !== null) landOn(el)
    },
    { signal: listeners.signal }
  )

  redraw()

  return {
    stop: () => listeners.abort(),
    setView,
    /**
     * A switch of view, from the rail, the settings or a bar. `next` opens where the reader is, or on
     * `place`, and the URL says so. The one-point view opens at the page top. All the layers at once
     * open on that place. One layer at a time opens on a place inside a layer, such as a point's
     * card, and otherwise opens the section under its bar.
     * @param {PageView} next
     * @param {string} [place]
     */
    switchView(next, place) {
      // Out of the stops, the stop on screen; into them, where `setView` finds the reader.
      const from = place ?? (view === 'points' ? shownHash : undefined)
      setView(next, from)
      // Out of the stops the URL keeps the stop, which the layers show as its card or layer.
      const here = view === 'points' ? shownHash : from
      if (here !== undefined && here !== '') {
        window.history.replaceState(
          view === 'points' ? STOP_ENTRY : null,
          '',
          `${window.location.pathname}${window.location.search}${here}`
        )
      }
      const target = view === 'points' || here === undefined ? null : targetFor(here)
      if (view === 'one' && (target === null || isPageSection(target))) {
        const section = sectionFor(shownHash)
        if (section === null || !showAtTop(section)) window.scrollTo({ top: 0 })
      } else if (target !== null) {
        goTo(target)
      } else {
        window.scrollTo({ top: 0 })
        const top = view === 'all' ? elementForHash(root, '#overview') : null
        if (top !== null) landOn(top)
      }
    },
    /**
     * A key's step in the one-point view: goes to the next or previous stop that `fits`, as its links
     * do, or stays where it is at either end. False in the other views, whose keys walk the layers.
     * With `current`, the stop on screen comes first when it fits, for a reader not on it yet.
     * @param {1 | -1} direction
     * @param {(stop: Stop) => boolean} fits
     * @param {boolean} [current]
     */
    step(direction, fits, current = false) {
      const all = view === 'points' ? stops() : []
      const at = all.findIndex(stop => `#${stop.id}` === shownHash)
      const shown = all[at]
      const next =
        current && shown !== undefined && fits(shown)
          ? shown
          : direction === 1
            ? all.find((stop, index) => index > at && fits(stop))
            : all.findLast((stop, index) => at >= 0 && index < at && fits(stop))
      if (next !== undefined) {
        if (next !== shown) {
          showPointStop(next)
          writeEntry(`#${next.id}`, STOP_ENTRY)
        }
        const target = stopTarget(root, next)
        showFromTop(target)
        if (target !== null) focusOn(target, true)
      }
      return all.length > 0
    },
    /**
     * A key's step to a section, which goes there as the section's link does.
     * @param {HTMLElement} el
     */
    openSection(el) {
      const fragment = `#${el.id}`
      if (inStops()) {
        followInPoints(fragment)
        writeEntry(fragment, STOP_ENTRY)
        focusOn(el, true)
      } else if (openAtTop(el)) {
        focusOn(el, true)
      } else {
        writeEntry(fragment)
        stepTo(root, el)
      }
    },
    /**
     * Goes to what the address names on a canvas that was just opened: the browser looked for it before
     * the canvas was drawn. A layer shown alone, and a stop, are on screen already. `initDeepLinks`
     * follows a canvas link in the address.
     */
    open() {
      const el = targetFor(window.location.hash)
      if (el === null || sectionOf(root, el) === null) {
        return
      }
      if (inStops()) {
        showFromTop(el)
      } else if (view === 'all' || !isPageSection(el)) {
        // A row goes to the middle, clear of its file's header, which sticks to the top of the screen.
        stepTo(root, el, el.matches('tr') ? 'center' : 'start')
      }
    },
    redraw,
    /** The layer view the settings now choose, which the rail's switch goes to. */
    setLayersView(/** @type {LayerView} */ next) {
      layersView = next
    },
    get view() {
      return view
    },
    get inStops() {
      return inStops()
    },
    get layersView() {
      return layersView
    },
  }
}
