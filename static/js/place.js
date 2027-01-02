// @ts-check
// Where the reader is, and the one way to move them: the section on screen, what the keys act on, and
// what the address says. `initPlace` follows every link, the keys that step between layers and stops, the
// address, and a switch of view. A key goes to a card or a point with `stepTo`, a command with `jumpTo` or
// `bringTo`. Each shows the section that holds the target first, so nothing the reader is sent to stays hidden.
//
// A place is an element and its distance from the top of the window, never a scroll in pixels: a file draws its
// diff when it comes on screen, which moves everything after it. `go` holds the element it went to at its height
// until the reader moves. The history entry keeps the place of the line being read, for Back, Forward and a reload.
// `keepPlace` keeps it through a change that folds, hides or draws again what is around it.
//
// With `layerView: one` the page shows the overview or a single layer section and hides the rest. The
// reader moves between layers by the rail and by the bar over and under each section, and the page
// scrolls through one layer only. A review mark moves on to the next card only inside the layer on
// screen. With `points` the page shows one stop of the one-point view (`point-view.js`) the same way,
// under a page at its top, and a target no stop shows takes the page to its layers, with a note that
// says so. With `all` every section shows.
import { cssEscape, drawCard, findRow, nearestRow, parseLineId } from './anchors.js'
import { toast } from './commands.js'
import { linkTarget } from './deep-link.js'
import { flash, plainClick } from './dom.js'
import { layerAnchorId } from './keys.js'
import { drawCardsOnScreen, getRenderContext, handOpened, openByHand, openCard } from './layers.js'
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
 * A place on the page: the id of an element, and its distance from the top of the window.
 * @typedef {{ id: string, top: number }} Spot
 */

/** What a history entry keeps: the reader's place, and what they opened and closed. */
const leftNow = () => ({ spot: spotOf(), open: handOpened() })

/**
 * Writes the history entry of the place the reader went to. When the address names that place already,
 * the entry on screen is replaced, as the browser does for a link, so Back has nothing extra to undo.
 * @param {string} fragment
 */
function writeEntry(fragment) {
  const { history, location } = window
  const named = new URL(fragment, location.href).href === location.href
  cancelSave()
  history[named ? 'replaceState' : 'pushState'](leftNow(), '', fragment)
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
  /** @type {FocusOptions & { focusVisible: boolean | undefined }} TypeScript does not list `focusVisible` yet. */
  const options = { preventScroll: true, focusVisible: ringed }
  el.focus(options)
  landOn(el, ringed)
}

/**
 * The element that stays at its height while what is above it draws, opens or closes, and the page's scroll
 * when it was last there. Null once the reader presses, types or scrolls.
 * @type {{ el: Element, top: number, y: number } | null}
 */
let held = null

/** What the reader does to the page, before it takes effect. */
const ACTS = ['pointerdown', 'keydown', 'wheel']

/** Two heights closer than this are the same: Firefox moves the page by up to a pixel after a scroll has ended. */
const SAME = 2

/** True from a scroll that the hold did not make until the page knows whose it was. */
let telling = false

// It reports after the layout and before the paint, so the reader never sees what is held move. A box that closes
// above the line being read moves it with no scroll, so that line's place is saved again.
const sizes = new ResizeObserver(() => {
  if (held === null) saveSoon()
  else keepHeld()
})

/**
 * Puts what is held back at its height. After a scroll of the browser's own, which makes up for a change above,
 * it is there already. After the reader's it is not, and the hold ends.
 */
function keepHeld() {
  if (held === null) return
  const top = drawnTop(held.el)
  const moved = top === null || Math.abs(top - held.top) >= SAME
  if (top === null || (telling && moved)) return letGo()
  telling = false
  if (moved) putAt(held.el, held.top)
  held.y = window.scrollY
}

/** Ends the hold. A press can come before the page has heard of the scroll that went before it. */
function letGo() {
  if (held !== null && Math.abs(window.scrollY - held.y) >= SAME) saveSoon()
  held = null
  telling = false
}

/**
 * Scrolls so that `el` is at `top`, by whole pixels: after a scroll by a fraction, WebKit's own anchoring moves
 * the page one pixel at a time for ever.
 * @param {Element} el
 * @param {number} top
 */
function putAt(el, top) {
  window.scrollBy(0, Math.round(el.getBoundingClientRect().top - top))
}

/**
 * The one way the page goes somewhere. Opens what hides `el`, scrolls, and scrolls again once the cards that come
 * on screen have drawn, which can move it. Then it holds `el` there.
 * @param {Element} el
 * @param {() => void} scroll
 * @param {{ openTarget?: boolean }} [opts] `openTarget: false` opens what is around the element, but not the
 *   element itself
 */
function go(el, scroll, { openTarget = true } = {}) {
  // What shows is left as it is: opening its layer again would leave the point's stop that is on screen.
  if (openTarget || drawnTop(el) === null) {
    el.dispatchEvent(new CustomEvent('reveal-code', { bubbles: true, detail: { openTarget } }))
  }
  do scroll()
  while (drawCardsOnScreen(document) > 0)
  letGo()
  // Where it is now: at the end of the page a scroll can stop before the height it was for.
  held = { el, top: el.getBoundingClientRect().top, y: window.scrollY }
  // Watching anew reports the height once more: a page drawn again can end a frame as high as it was, with
  // something above the place still to draw.
  sizes.disconnect()
  sizes.observe(document.body)
  saveSoon()
}

/** The timer of a save that is due, 0 for none. */
let due = 0

/** Saves the reader's place once the page has come to rest. WebKit refuses more than 100 writes in 10 seconds. */
function saveSoon() {
  window.clearTimeout(due)
  due = window.setTimeout(saveSpot, 150)
}

function cancelSave() {
  window.clearTimeout(due)
  due = 0
}

/** Keeps the reader's place in the entry on screen. A page with no canvas has none. */
function saveSpot() {
  cancelSave()
  const left = leftNow()
  if (left.spot !== null) window.history.replaceState(left, '')
}

/**
 * The element that stands for the reader's place: what is held, else the line, card, point or section that
 * starts nearest the middle of the window.
 * @returns {Element | undefined}
 */
function readingElement() {
  if (held !== null) return held.el
  const { innerHeight } = window
  const starts = [...document.querySelectorAll(`${SECTION_SELECTOR}, li.finding[id], article.file`)]
  const seen = starts.filter(el => {
    const top = drawnTop(el)
    return top !== null && top < innerHeight && el.getBoundingClientRect().bottom > 0
  })
  const lines = seen.flatMap(el =>
    el.matches('article.file') ? [...el.querySelectorAll('tr[id^="L-"]')] : []
  )
  const off = (/** @type {Element} */ el) => Math.abs(el.getBoundingClientRect().top - innerHeight / 2)
  let [near] = seen
  for (const el of [...seen, ...lines]) {
    if (near !== undefined && off(el) < off(near) && drawnTop(el) !== null) near = el
  }
  return near
}

/**
 * The place of `el`, by default the one the reader is on, told by the nearest id before it or around it.
 * @param {Element | undefined} [el]
 * @returns {Spot | null}
 */
function spotOf(el = readingElement()) {
  let named = el ?? null
  while (named !== null && named.id === '') named = named.previousElementSibling ?? named.parentElement
  if (el === undefined || named === null) return null
  // What is held counts where it belongs, also in the moment before a change above it is made up for.
  const off = el === held?.el ? held.top - el.getBoundingClientRect().top : 0
  return { id: named.id, top: named.getBoundingClientRect().top + off }
}

/**
 * Puts the element of a spot back at its height. A line is looked up by its number: in the split layout a removed
 * line shares the row, and the id, of the line that replaced it. When the line is gone, the nearest one of its
 * file stands for it, or the file's card. Returns what it put back, or null when the page has none of them.
 * @param {ParentNode} root
 * @param {Spot | null | undefined} spot
 */
function restore(root, spot) {
  if (spot === null || spot === undefined) return null
  const line = parseLineId(spot.id)
  /** @type {Element | null | undefined} */
  let el
  if (line === null) {
    el = root.querySelector(`#${cssEscape(spot.id)}`)
  } else {
    const cards = root.querySelectorAll(`article.file[data-key="${cssEscape(line.key)}"]`)
    cards.forEach(drawCard)
    el = nearestRow(root, line.key, line.side, line.line)?.row ?? cards[0]
  }
  if (!(el instanceof HTMLElement)) return null
  const target = el
  go(target, () => putAt(target, spot.top), { openTarget: false })
  return target
}

/**
 * Runs `change`, then puts the line being read back at its height, or `title` when it is on screen, so what the
 * reader pressed stays under the pointer. A line that the change folded away stands for the one shown before it,
 * or for its file or its layer, which then starts at the top of the window at the highest.
 * @template T
 * @param {ParentNode} root
 * @param {() => T} change
 * @param {Element | null} [title]
 * @returns {T}
 */
export function keepPlace(root, change, title = null) {
  const topNow = (/** @type {Element | null | undefined} */ el) => el?.getBoundingClientRect().top ?? 0
  const seen = title !== null && topNow(title) >= 0 && topNow(title) < window.innerHeight
  const at = seen ? title : readingElement()
  const top = topNow(at)
  const around = ['article.file', 'pr-layer > section'].map(holder => {
    const el = at?.closest(holder)
    return { el, top: Math.max(0, topNow(el)) }
  })
  const spot = spotOf(at)
  const result = change()
  // The layouts draw every line anew, and share rows in their own way, so it is looked up by its number.
  const line = spot === null ? null : parseLineId(spot.id)
  /** @type {Element | null} */
  let row = line === null ? null : findRow(root, line.key, line.side, line.line)
  while (row !== null && drawnTop(row) === null) row = row.previousElementSibling
  const places = [{ el: at, top }, { el: row, top: spot?.top ?? 0 }, ...around]
  const kept = places.find(({ el }) => el !== undefined && el !== null && drawnTop(el) !== null)
  if (kept?.el) {
    const { el, top: height } = kept
    go(el, () => putAt(el, height), { openTarget: false })
    // A section that starts above the window can grow there, between its start and what the reader sees.
    if (height < 0) letGo()
  }
  return result
}

/**
 * Goes to `el` as a link does, with the focus, and highlights it.
 * @param {HTMLElement} el
 */
export function jumpTo(el) {
  bringTo(el)
  flash(el)
  focusOn(el)
}

/**
 * Goes to `el` with the ring, as a key does. The scroll comes first, since it opens what hides `el`: a
 * hidden element cannot take the focus.
 * @param {HTMLElement} el
 * @param {ScrollLogicalPosition} [block] `start` for a card, `center` for a point
 * @param {{ openTarget?: boolean }} [opts] `openTarget: false` keeps a closed card closed
 */
export function stepTo(el, block = 'start', opts) {
  go(el, () => el.scrollIntoView({ block }), opts)
  focusOn(el, true)
}

/** Brings `el` to the middle of the screen, for a box that opens at it. @param {Element} el */
export const bringTo = el => go(el, () => el.scrollIntoView({ block: 'center' }))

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
 * `#line:`, …) names no element; `linkTarget` in deep-link.js finds what it stands for.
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
 * way while it is `all`. Made once for the app element; `redraw` runs after every render. The URL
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
   * @param {boolean} [open] false leaves a section closed that the reader closed
   */
  const showSection = (section, open = true) => {
    showOnly(root, section)
    if (open) openCard(section)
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
  }

  /** @param {HTMLElement | null} section @param {boolean} open */
  const show = (section, open) => {
    if (view !== 'all' && section !== null && section.hidden) {
      showSection(section, open)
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
   * What a fragment names, and where it goes on screen. A row goes to the middle, clear of its file's header,
   * which sticks to the top of the screen.
   * @param {string} fragment
   * @returns {{ el: HTMLElement, block: ScrollLogicalPosition } | null}
   */
  const find = fragment => {
    const link = linkTarget(fragment, root)
    if (link !== null) return link
    const el = targetFor(fragment)
    return el === null ? null : { el, block: el.matches('tr') ? 'center' : 'start' }
  }

  /**
   * Puts a target on screen where a link, a key, an address or a switch of view takes it, and shows an open point
   * whole, in a compact list too. A stop comes under a page at its top, and only a target further down in it, such
   * as the row of a point of the Other layer, is scrolled to from there. A section shown on its own comes under its
   * bar.
   * @param {{ el: HTMLElement, block: ScrollLogicalPosition }} target
   */
  const land = ({ el, block }) => {
    drawCard(el)
    expandOpenPoint(el)
    go(el, () => {
      if (inStops()) {
        window.scrollTo({ top: 0 })
        if (el.getBoundingClientRect().top >= window.innerHeight) el.scrollIntoView({ block: 'center' })
      } else {
        const bar = view === 'one' && isPageSection(el) ? root.querySelector('#stop-nav') : null
        ;(bar ?? el).scrollIntoView({ block })
      }
    })
  }

  /**
   * Goes to what a fragment names, as from a link or a key, and writes its history entry. The browser's own
   * scroll would stop at a place that the cards it brings on screen then push away as they draw. Null when
   * the fragment names nothing.
   * @param {string} fragment
   * @param {'ring' | 'focus' | 'none'} [focus] a key shows the ring on the target. A link highlights it, and
   *   after one of a bar the focus stays on the bar.
   */
  const follow = (fragment, focus = 'focus') => {
    // First, since `find` draws the target's file, which can move the line being left.
    if (due !== 0) saveSpot()
    const target = find(fragment)
    if (target === null) {
      return null
    }
    const { el } = target
    land(target)
    writeEntry(fragment)
    if (focus !== 'ring') flash(el)
    if (focus !== 'none') focusOn(el, focus === 'ring' ? true : undefined)
    return el
  }

  /**
   * Back, Forward, an address typed in, and a canvas that just opened: goes where the entry was left, or on a
   * first visit to what its address names. Either way that is highlighted. It takes the focus too, unless the
   * reader had scrolled on from it: then their line does, with no ring, or the next `Tab` would leave it.
   */
  const arrive = () => {
    letGo()
    const target = find(window.location.hash || '#overview')
    const el = target !== null && sectionOf(root, target.el) !== null ? target.el : null
    // One point at a time the address names the stop, which shows before the place in it is found.
    if (inStops() && el !== null) revealInPoints(el)
    const back = restore(root, window.history.state?.spot)
    if (target === null || el === null) return
    if (back === null) land(target)
    flash(el)
    // One point at a time a plain link lands on its stop.
    if (inStops() && linkTarget(window.location.hash, root) === null) return
    const { top } = el.getBoundingClientRect()
    if (back === null || (top > -SAME && top < window.innerHeight)) return focusOn(el)
    focusOn(back, false)
    // The line shows no ring, so `r` and the other keys must not act on its file: they go on from the target, or
    // from the card at the top of the screen while the target is off it.
    landOn(el, false)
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
        show(
          sectionOf(root, event.target),
          !(event instanceof CustomEvent && event.detail?.openTarget === false)
        )
      }
    },
    { signal: listeners.signal }
  )

  /** @param {Event} event */
  const onLink = event => {
    const link =
      event.target instanceof Element
        ? event.target.closest('a[data-link], a[href^="#"]:not([data-act]), .diagram-body [data-link]')
        : null
    // A modified click opens the link in a new tab and leaves this page where it is.
    if (link === null || !plainClick(/** @type {MouseEvent} */ (event))) {
      return
    }
    // The focus goes to the target, as the browser moves it for a fragment. After a bar link, it stays on the
    // new bar, and a stop lands as it shows.
    const stays = link.closest('nav.step-nav') !== null || (inStops() && !link.matches('[data-link]'))
    const fragment = link.getAttribute('data-link') ?? link.getAttribute('href') ?? ''
    if (follow(fragment, stays ? 'none' : 'focus') !== null) event.preventDefault()
  }
  root.addEventListener('click', onLink, { signal: listeners.signal })
  // The node of a diagram is no anchor, so the browser raises no click for Enter.
  root.addEventListener(
    'keydown',
    event => {
      const node = event.target instanceof Element ? event.target.closest('.diagram-body [data-link]') : null
      if (event.key === 'Enter' && node !== null) onLink(event)
    },
    { signal: listeners.signal }
  )

  // The browser raises `popstate` for Back, Forward and an address typed in, and `hashchange` after it. In between
  // Chromium scrolls to the fragment, which can end the hold as the reader's own scroll does, so what the reader
  // arrived at is held again there. To arrive twice instead would be wrong in Firefox: it then takes back what its
  // own anchoring does when a card above draws next.
  /** @type {typeof held} */
  let arrived = null
  window.history.scrollRestoration = 'manual'
  // For that, Safari 27 moves a page that it kept in memory, a moment after it shows it, to where it stood when its
  // address opened. So for a second the page goes back after every scroll to where it was left, until the reader
  // acts: nothing in it has changed, and a distance could start from a place that Safari has changed since. Only a
  // real Safari shows this, and it says 0 for the scroll of a page that it is about to show.
  let leftAt = 0
  window.addEventListener('pagehide', () => (leftAt = window.scrollY), { signal: listeners.signal })
  window.addEventListener(
    'pageshow',
    event => {
      if (!event.persisted) return
      const over = new AbortController()
      const { signal } = over
      window.addEventListener('scroll', () => window.scrollTo(0, leftAt), { signal })
      for (const type of ACTS) window.addEventListener(type, () => over.abort(), { capture: true, signal })
      window.setTimeout(() => over.abort(), 1000)
    },
    { signal: listeners.signal }
  )
  window.addEventListener(
    'popstate',
    () => {
      arrive()
      arrived = held
    },
    { signal: listeners.signal }
  )
  window.addEventListener(
    'hashchange',
    () => {
      if (arrived === null) return
      held = arrived
      telling = false
      keepHeld()
    },
    { signal: listeners.signal }
  )
  // What the reader does lets go before it takes effect, so what they act on does not move.
  for (const type of ACTS) {
    window.addEventListener(
      type,
      () => {
        letGo()
        arrived = null
      },
      { capture: true, passive: true, signal: listeners.signal }
    )
  }
  // Any other scroll is the scrollbar, a search in the page or a screen reader, or the browser's own after a change
  // of height, for which the observer runs later in the same frame. Reading the layout here instead would stop
  // WebKit's own anchoring.
  window.addEventListener(
    'scroll',
    () => {
      if (held === null) {
        saveSoon()
      } else if (!telling && Math.abs(window.scrollY - held.y) >= SAME) {
        telling = true
        window.setTimeout(() => {
          if (telling) letGo()
        })
      }
    },
    { passive: true, signal: listeners.signal }
  )
  // A reload can come before the save is due. In Chromium and Firefox `pagehide` is too late to write the entry.
  window.addEventListener(
    'beforeunload',
    () => {
      if (due !== 0) saveSpot()
    },
    { signal: listeners.signal }
  )
  sizes.observe(document.body)

  redraw()

  return {
    stop: () => {
      listeners.abort()
      sizes.disconnect()
      letGo()
      cancelSave()
    },
    setView,
    /** Where the reader is, for a refresh, which draws the page again. */
    left: leftNow,
    /**
     * A switch of view, from the rail, the settings or a bar. From one layer at a time to all of them the reader
     * stays on their line. Any other switch goes to the stop or the section they were on, or to `place`, as its
     * link does, and out of the stops and into them the URL says so.
     * @param {PageView} next
     * @param {string} [place]
     */
    switchView(next, place) {
      if (place === undefined && view === 'one' && next === 'all') {
        return keepPlace(root, () => setView(next))
      }
      // Out of the stops, the stop on screen; into them, where `setView` finds the reader.
      const from = place ?? (view === 'points' ? shownHash : undefined)
      setView(next, from)
      const here = view === 'points' ? shownHash : from
      if (here !== undefined && here !== '') {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${here}`)
      }
      const target = find(here ?? shownHash)
      if (target === null) return
      land(target)
      if (!inStops()) landOn(target.el)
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
        follow(`#${next.id}`, 'ring')
      }
      return all.length > 0
    },
    /**
     * A key's step to a section, which goes there as the section's link does.
     * @param {HTMLElement} el
     */
    openSection(el) {
      follow(`#${el.id}`, 'ring')
    },
    follow,
    /**
     * Puts the reader on a canvas that was just drawn: after a refresh where they were, which is `left`, else where
     * the address leads. Without one the page opens at its top, or on the first stop.
     * @param {ReturnType<typeof leftNow>} [left]
     */
    open(left) {
      openByHand(root, (left ?? window.history.state)?.open ?? {})
      if (restore(root, left?.spot) !== null) return
      if (window.location.hash !== '' || window.history.state?.spot) arrive()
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
