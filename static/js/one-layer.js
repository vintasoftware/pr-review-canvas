// @ts-check
// One layer, or one attention point, at a time. With `layerView: one` the page shows the overview
// or a single layer section and hides the rest. The reader moves between layers by the rail and by
// the bar over and under each section, and the page scrolls through one layer only. Whatever brings
// something on screen (a rail link, a bar link,
// the j/k and n/p keys, a canvas link) shows the section that holds it first, so nothing the
// reader is sent to stays hidden. A review mark is the exception: it moves on to the next card
// only inside the layer on screen. With `points` the page shows one stop of the one-point view
// (`point-view.js`) the same way, under a page at its top, and a target no stop shows takes the
// page to its layers, with a note that says so. With `all` this module does nothing.
import { cssEscape } from './anchors.js'
import { toast } from './commands.js'
import { decodeHash, plainClick } from './deep-link.js'
import { focusLanding, landOn, scrollIntoViewSafe } from './dom.js'
import { layerAnchorId } from './keys.js'
import { getRenderContext, openCard, scrollToDrawn } from './layers.js'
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
/** @typedef {import('./point-steps.js').Stop} Stop */

/**
 * The state of a history entry that a stop or a one-layer step opened. Its scroll means nothing
 * while all the layers show, so back or forward to it there goes to what its fragment names. Every
 * other entry keeps the scroll the browser brings back.
 */
const STOP_ENTRY = { stop: true }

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
 * @param {{ view: PageView, layersView?: LayerView, win?: Window, onView?: (view: PageView) => void }} opts
 *   `layersView` defaults to `view` when that is a layer view
 */
export function initOneLayer(root, opts) {
  const win = opts.win ?? window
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
    win.history.replaceState(STOP_ENTRY, '', win.location.href)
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
    win.scrollTo({ top: 0 })
    if (target !== null && target.getBoundingClientRect().top >= win.innerHeight) {
      target.scrollIntoView({ block: 'center' })
    }
  }

  /**
   * In the one-layer view, shows a section with its bar at the top of the screen. A page with no
   * canvas has no bar, so the section goes there. False for a target that is not a section, and in
   * the other views.
   * @param {Element} el
   */
  const showAtTop = el => {
    if (view !== 'one' || !isPageSection(el)) {
      return false
    }
    el.dispatchEvent(new Event('reveal-code', { bubbles: true }))
    scrollToDrawn(root, root.querySelector('#stop-nav') ?? el, 'start')
    return true
  }

  /**
   * A step to a section in the one-layer view, from a link or a key: shows it as `showAtTop` does
   * and writes its history entry. A step to the section the URL names writes none, as the browser
   * does. False where `showAtTop` is false.
   * @param {Element | null} el
   */
  const openAtTop = el => {
    if (el === null || !showAtTop(el)) {
      return false
    }
    const fragment = `#${el.id}`
    if (fragment !== win.location.hash) {
      win.history.pushState(STOP_ENTRY, '', fragment)
    }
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
      const fragment = shownHash || win.location.hash
      const el = targetFor(fragment)
      const ctx = getRenderContext()
      const stop = el === null || ctx === null ? undefined : stopShowing(all, el, ctx.files)
      showPointStop(el?.id === 'overview' ? undefined : (stop ?? all[0]))
      return
    }
    clearStop(root)
    // The other views show no bar. One layer at a time replaces the bars when it shows the section.
    if (view !== 'one') removeStepBars(root)
    revealFragment(win.location.hash)
    if (view === 'all') {
      for (const section of pageSections(root)) {
        section.hidden = false
      }
      return
    }
    const section = sectionFor(shownHash) ?? sectionFor(win.location.hash) ?? pageSections(root)[0] ?? null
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
    const read = view === 'all' ? sectionRead(pageSections(root), win.innerHeight) : undefined
    const at = view === 'all' ? (read === undefined ? '' : `#${read.id}`) : shownHash
    const named = view === 'points' ? undefined : stopNamed(stops(), win.location.hash)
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
    const top = stopNamed(all, win.location.hash) ?? all[0]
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
      // A canvas with no stops shows its sections one at a time, as `one` does.
      if (view === 'points' && event.target instanceof Element && stops().length > 0) {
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
      } else if (view !== 'points') {
        revealFragment(href)
      } else if (followInPoints(href)) {
        event.preventDefault()
        win.history.pushState(STOP_ENTRY, '', href)
        return
      }
      // The focus goes to the target, as the browser moves it for a fragment. After a bar link, it
      // stays on the new bar.
      if (!fromBar && target !== null) {
        focusLanding(target)
      }
    },
    { signal: listeners.signal }
  )

  // Back and forward between plain fragments: what the fragment names opens. The scroll is
  // repeated here when the browser could not scroll to it, its section hidden, or when it brought
  // back a stop's scroll, which means nothing in the layers. In the one-layer view a section opens
  // under its bar at the top of the screen, as from its link.
  win.addEventListener(
    'hashchange',
    () => {
      const fragment = win.location.hash || '#overview'
      const wasPoints = view === 'points'
      if (wasPoints && followInPoints(fragment)) {
        return
      }
      const el = targetFor(fragment)
      if (el === null || (!wasPoints && showAtTop(el))) return
      if (wasPoints || sectionOf(root, el)?.hidden === true) {
        expandOpenPoint(el)
        scrollIntoViewSafe(el, 'start')
        // Showing its section landed on the section.
        landOn(el)
        return
      }
      revealFragment(win.location.hash)
      if (win.history.state?.stop === true) {
        el.scrollIntoView({ block: 'start' })
      }
    },
    { signal: listeners.signal }
  )

  // The reader lands where back and forward go. `hashchange` comes too late for it: it follows a
  // clicked link as well, after a key pressed right behind the click. A stop lands as it shows.
  win.addEventListener(
    'popstate',
    () => {
      const el = view === 'points' ? null : targetFor(win.location.hash || '#overview')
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
        win.history.replaceState(
          view === 'points' ? STOP_ENTRY : null,
          '',
          `${win.location.pathname}${win.location.search}${here}`
        )
      }
      const target = view === 'points' || here === undefined ? null : targetFor(here)
      if (view === 'one' && (target === null || isPageSection(target))) {
        const section = sectionFor(shownHash)
        if (section === null || !showAtTop(section)) win.scrollTo({ top: 0 })
      } else if (target !== null) {
        scrollIntoViewSafe(target, 'start')
        landOn(target)
      } else {
        win.scrollTo({ top: 0 })
        const top = view === 'all' ? elementForHash(root, '#overview') : null
        if (top !== null) landOn(top)
      }
    },
    /**
     * In the one-point view, shows the next or previous stop that `fits`, as its links do, and
     * returns what it shows to take the focus: null at either end, undefined in the other views,
     * whose keys walk the layers. With `here`, the stop on screen comes first when it fits, for a
     * reader not on it yet.
     * @param {1 | -1} direction
     * @param {(stop: Stop) => boolean} fits
     * @param {boolean} [here]
     * @returns {HTMLElement | null | undefined}
     */
    step(direction, fits, here = false) {
      const all = view === 'points' ? stops() : []
      if (all.length === 0) {
        return undefined
      }
      const at = all.findIndex(stop => `#${stop.id}` === shownHash)
      const shown = all[at]
      const next =
        here && shown !== undefined && fits(shown)
          ? shown
          : direction === 1
            ? all.find((stop, index) => index > at && fits(stop))
            : all.findLast((stop, index) => at >= 0 && index < at && fits(stop))
      if (next === undefined) {
        return null
      }
      if (next !== shown) {
        showPointStop(next)
        win.history.pushState(STOP_ENTRY, '', `#${next.id}`)
      }
      const target = stopTarget(root, next)
      showFromTop(target)
      return target
    },
    openAtTop,
    redraw,
    /** The layer view the settings now choose, which the rail's switch goes to. */
    setLayersView(/** @type {LayerView} */ next) {
      layersView = next
    },
    get view() {
      return view
    },
    get layersView() {
      return layersView
    },
  }
}
