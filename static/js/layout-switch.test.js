// @ts-check
// @vitest-environment happy-dom
import {
  chosenDiffLayout,
  diffColumns,
  drawnDiffLayout,
  isDiffLayout,
  setChosenDiffLayout,
  setDrawnDiffLayout,
  SPLIT_MIN_WIDTH,
} from './diff-layouts.js'
import { diffLayoutToggleHtml, initLayoutSwitch, TOO_NARROW } from './layout-switch.js'

/** @param {number} width */
function page(width) {
  document.body.innerHTML = `${diffLayoutToggleHtml()}<main></main>`
  const main = document.querySelector('main')
  if (main === null) throw new Error('no main')
  Object.defineProperty(main, 'clientWidth', { configurable: true, value: width })
  return main
}

const button = () => /** @type {HTMLButtonElement} */ (document.querySelector('#diff-layout-toggle'))

afterEach(() => {
  setChosenDiffLayout('unified')
  setDrawnDiffLayout('unified')
})

describe('diff layouts', () => {
  it('knows its values', () => {
    expect([isDiffLayout('split'), isDiffLayout('unified'), isDiffLayout('side'), isDiffLayout(1)]).toEqual([
      true,
      true,
      false,
      false,
    ])
  })

  it('counts the columns of the drawn layout', () => {
    expect(diffColumns()).toBe(4)
    setDrawnDiffLayout('split')
    expect(diffColumns()).toBe(6)
  })
})

describe('initLayoutSwitch', () => {
  it('draws the chosen layout where it fits, and names it on the button', () => {
    page(SPLIT_MIN_WIDTH)
    setChosenDiffLayout('split')
    const relayout = vi.fn(layout => setDrawnDiffLayout(layout))
    const sw = initLayoutSwitch(document, relayout, () => {})
    expect(relayout).toHaveBeenCalledWith('split')
    expect([button().textContent, button().getAttribute('data-layout'), button().disabled]).toEqual([
      'layout: split',
      'split',
      false,
    ])
    expect(button().title).toBe('Diff layout: split. Switch to unified (s); the choice is saved')
    expect(sw.fits()).toBe(true)
    // Nothing to draw again while the layout holds.
    sw.apply()
    expect(relayout).toHaveBeenCalledTimes(1)
    sw.stop()
  })

  it('wraps the lines again in split alone, once, when a new width has rested', () => {
    vi.useFakeTimers()
    let resized = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        /** @param {() => void} tell */
        constructor(tell) {
          resized = tell
        }
        observe() {}
        disconnect() {}
      }
    )
    const main = page(1200)
    /** @param {number} value */
    const resize = value => {
      Object.defineProperty(main, 'clientWidth', { configurable: true, value })
      resized()
    }
    setChosenDiffLayout('split')
    const rewrap = vi.fn()
    const sw = initLayoutSwitch(document, layout => setDrawnDiffLayout(layout), rewrap)
    // A change of height alone.
    resize(1200)
    vi.advanceTimersByTime(1000)
    expect(rewrap).not.toHaveBeenCalled()
    for (const width of [1150, 1100, 1050]) {
      resize(width)
      vi.advanceTimersByTime(100)
    }
    // The reader scrolls.
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(150)
    expect(rewrap).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(rewrap).toHaveBeenCalledTimes(1)
    // No line wraps in unified.
    setChosenDiffLayout('unified')
    sw.apply()
    resize(1000)
    vi.advanceTimersByTime(1000)
    setChosenDiffLayout('split')
    sw.apply()
    // The page goes away first.
    resize(950)
    sw.stop()
    vi.advanceTimersByTime(1000)
    expect(rewrap).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('falls back to unified in a narrow column and disables the button, saying why', () => {
    const main = page(SPLIT_MIN_WIDTH)
    setChosenDiffLayout('split')
    const relayout = vi.fn(layout => setDrawnDiffLayout(layout))
    const sw = initLayoutSwitch(document, relayout, () => {})
    Object.defineProperty(main, 'clientWidth', { configurable: true, value: SPLIT_MIN_WIDTH - 1 })
    sw.apply()
    expect(relayout).toHaveBeenLastCalledWith('unified')
    expect(chosenDiffLayout()).toBe('split')
    expect(button().disabled).toBe(true)
    expect(button().title).toBe(`Diff layout: unified; ${TOO_NARROW}`)
    expect(button().textContent).toBe('layout: unified')
    // Wide again, split comes back on its own.
    Object.defineProperty(main, 'clientWidth', { configurable: true, value: SPLIT_MIN_WIDTH })
    sw.apply()
    expect(drawnDiffLayout()).toBe('split')
    expect(button().disabled).toBe(false)
    sw.stop()
  })
})
