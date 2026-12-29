// @ts-check
// The runtime of a scene frame. The page writes it into the frame ahead of the scene, so it runs
// before the scene's own markup and scripts. It tells the tour page how tall the scene is, gives the scene's
// scripts `window.scene`, and reports what its scripts throw. The frame has no origin and no
// network: it hears only its tour page, and tells it only its height and its errors.
;(() => {
  const root = document.documentElement
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  /**
   * A kit color as the scene draws it now, such as `rgb(86, 56, 168)`: the tokens are CSS, and a
   * canvas or a script needs the value the theme resolves them to.
   * @param {string} name `ink`, `good`, `bad`, `warn`, `blue`, `purple`, `muted`, `fg`, `paper`, `card`, `quiet`, `edge`, `line`, or `tint`
   */
  function color(name) {
    const probe = document.createElement('span')
    probe.style.color = `var(--${name.replace(/[^\w-]/g, '')})`
    probe.hidden = true
    ;(document.body ?? root).append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  }

  Object.defineProperty(window, 'scene', {
    value: Object.freeze({
      /** True when the reader asked for less motion: draw the end state and stop. */
      reducedMotion,
      color,
    }),
  })

  /** @param {number} height */
  function tell(height) {
    window.parent.postMessage({ scene: 'size', height }, '*')
  }

  // A script that throws leaves what the markup shows; the tour's preview says so.
  /** @param {unknown} reason */
  const told = reason =>
    window.parent.postMessage({ scene: 'error', message: String(reason).slice(0, 200) }, '*')
  window.addEventListener('error', event => told(event.message))
  window.addEventListener('unhandledrejection', event => told(event.reason))

  /** The frame is as wide as the stage and as tall as the scene: the page sizes it from this. */
  function fit() {
    const main = /** @type {HTMLElement | null} */ (document.querySelector('.scene-root'))
    if (main === null) return
    tell(Math.ceil(main.getBoundingClientRect().height))
  }

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return
    const data = /** @type {{ scene?: unknown, theme?: unknown } | null} */ (event.data)
    if (
      data?.scene === 'theme' &&
      (data.theme === 'light' || data.theme === 'dark' || data.theme === 'auto')
    ) {
      root.dataset['theme'] = data.theme
    }
  })

  // Text wraps with the frame's width and scripts may build the scene after it loads: fit on load
  // and whenever the scene changes size. Fitting can change the frame, so it runs after the
  // observer returns, on a timer: an animation frame never comes in a background tab or under a
  // headless screenshot's virtual time, and the frame would keep the height of a wider layout.
  let queued = false
  const refit = () => {
    if (queued) return
    queued = true
    setTimeout(() => {
      queued = false
      fit()
    }, 0)
  }
  window.addEventListener('load', () => {
    // The kit's CSS stops CSS motion for reduced motion; SVG's own animations it cannot, so they
    // jump to their end and hold there.
    if (reducedMotion) {
      for (const svg of document.querySelectorAll('svg')) {
        svg.setCurrentTime(3600)
        svg.pauseAnimations()
      }
    }
    fit()
    // A frame can be laid out before its fonts settle, and an observer's first callback can come
    // late; two timed fits make sure the page hears the height the scene ends at.
    setTimeout(fit, 100)
    setTimeout(fit, 600)
    const main = document.querySelector('.scene-root')
    if (main === null || typeof ResizeObserver !== 'function') return
    new ResizeObserver(refit).observe(main)
  })
})()
