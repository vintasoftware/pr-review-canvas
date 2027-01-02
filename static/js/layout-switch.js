// @ts-check
// The reader's switch between the unified and split layouts of the diffs. The choice is saved in
// the settings file; the page draws split only while the diff column is wide enough for two sides.
import { chosenDiffLayout, drawnDiffLayout, nextDiffLayout, SPLIT_MIN_WIDTH } from './diff-layouts.js'

/** @typedef {import('./diff-layouts.js').DiffLayout} DiffLayout */

/** What the layout button and the `s` key say while the column is too narrow for split. */
export const TOO_NARROW = `split needs a diff column at least ${SPLIT_MIN_WIDTH}px wide`

const TOGGLE_ID = 'diff-layout-toggle'

/** @param {DiffLayout} drawn */
const toggleLabel = drawn => `layout: ${drawn}`

/**
 * The header's layout button, beside skin and theme: it names the layout on screen and switches to
 * the other. `initLayoutSwitch` paints it once the page knows how wide the diff column is.
 */
export function diffLayoutToggleHtml() {
  const drawn = drawnDiffLayout()
  return `<button class="cmd" type="button" id="${TOGGLE_ID}" data-act="diff-layout" data-layout="${drawn}">${toggleLabel(drawn)}</button>`
}

/**
 * @param {ParentNode} root
 * @param {boolean} fits
 */
function paintToggle(root, fits) {
  const button = root.querySelector(`#${TOGGLE_ID}`)
  if (!(button instanceof HTMLButtonElement)) {
    return
  }
  const drawn = drawnDiffLayout()
  button.textContent = toggleLabel(drawn)
  button.setAttribute('data-layout', drawn)
  button.disabled = !fits
  button.title = fits
    ? `Diff layout: ${drawn}. Switch to ${nextDiffLayout(drawn)} (s); the choice is saved`
    : `Diff layout: ${drawn}; ${TOO_NARROW}`
}

/** @param {Element} el */
function contentWidth(el) {
  const style = getComputedStyle(el)
  return el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
}

/**
 * Keeps the drawn layout at what the reader chose and the column allows, calling `relayout` with
 * the layout to draw whenever that changes: on a new choice, or when the column crosses the width
 * split needs, as when AI Chat opens.
 * Lines wrap in split, so `rewrap` runs there once the width has changed and the page has come to rest.
 * @param {ParentNode} root
 * @param {(layout: DiffLayout) => void} relayout
 * @param {() => void} rewrap
 */
export function initLayoutSwitch(root, relayout, rewrap) {
  const main = root.querySelector('main')
  const width = () => (main === null ? 0 : contentWidth(main))
  const fits = () => width() >= SPLIT_MIN_WIDTH
  const apply = () => {
    const wide = fits()
    const next = wide ? chosenDiffLayout() : 'unified'
    if (next !== drawnDiffLayout()) {
      relayout(next)
      wrapped = width()
    }
    paintToggle(root, wide)
  }
  /** The width the lines were last wrapped for. */
  let wrapped = width()
  let timer = 0
  const wait = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = 0
      wrapped = width()
      rewrap()
    }, 200)
  }
  // Not under a reader who is scrolling. It reads no width: a layout read here stops WebKit's own anchoring.
  const onScroll = () => void (timer !== 0 && wait())
  window.addEventListener('scroll', onScroll, { passive: true })
  const resized = () => {
    apply()
    window.clearTimeout(timer)
    timer = 0
    // `main` also changes its height, with every file that draws.
    if (drawnDiffLayout() === 'split' && width() !== wrapped) wait()
  }
  const observer = main === null || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resized)
  if (main !== null) observer?.observe(main)
  apply()
  return {
    apply,
    fits,
    stop() {
      observer?.disconnect()
      window.clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
    },
  }
}
