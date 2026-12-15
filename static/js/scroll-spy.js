// @ts-check
// The section being read: the scrollspy marks it in the rail, and a switch of view opens on it.

/** The overview and every layer section: the parts of the page the rail's layers link to. */
export const SECTION_SELECTOR = '#overview, pr-layer > section'

/**
 * The sections of the page, in page order.
 * @param {ParentNode} root
 * @returns {HTMLElement[]}
 */
export function pageSections(root) {
  return Array.from(root.querySelectorAll(SECTION_SELECTOR)).filter(
    /** @returns {el is HTMLElement} */ el => el instanceof HTMLElement
  )
}

/**
 * The section being read: the last one on screen whose top has passed the upper third of the
 * viewport, else the first one on screen. A hidden section (the page showing one layer at a time
 * hides the others) is never the one read. Undefined when none shows.
 * @param {ReadonlyArray<HTMLElement>} sections in page order
 * @param {number} height the viewport's height
 * @returns {HTMLElement | undefined}
 */
export function sectionRead(sections, height) {
  const shown = sections.filter(section => !section.hidden)
  let active = shown[0]
  for (const section of shown) {
    if (section.getBoundingClientRect().top > height / 3) {
      break
    }
    active = section
  }
  return active
}

/**
 * Marks the sidebar link for the section being read.
 * @param {ParentNode} root
 * @param {string} anchorId
 */
export function markRailCurrent(root, anchorId) {
  for (const link of root.querySelectorAll('nav.rail a[href]')) {
    if (link.getAttribute('href') === `#${anchorId}`) {
      if (link.getAttribute('aria-current') !== 'location') {
        link.setAttribute('aria-current', 'location')
        showRailCurrent(link)
      }
    } else {
      link.removeAttribute('aria-current')
    }
  }
}

/**
 * On a narrow screen the rail is a strip of chips that scrolls sideways: it brings the current
 * chip into the middle of the strip, so the reader sees where they are. The strip scrolls alone,
 * never the page, and a rail that does not scroll sideways is left as it is.
 * @param {Element | null | undefined} link the current rail link
 */
export function showRailCurrent(link) {
  const strip = link?.closest('.tree')
  if (
    !(link instanceof HTMLElement && strip instanceof HTMLElement) ||
    strip.scrollWidth <= strip.clientWidth
  ) {
    return
  }
  const box = strip.getBoundingClientRect()
  const chip = link.getBoundingClientRect()
  strip.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2
}

/**
 * Marks the section being read in the rail, as the reader scrolls. Section sizes can change as
 * diffs and diagrams load, so those changes also update the selection. It follows the page's
 * sections whatever the rail lists: a rail that lists no link to the section read marks nothing.
 * @param {HTMLElement} root
 */
export function initScrollSpy(root) {
  const sections = pageSections(root)
  let frame = 0
  const update = () => {
    frame = 0
    const active = sectionRead(sections, window.innerHeight)
    if (active !== undefined) {
      markRailCurrent(root, active.id)
    }
  }
  const schedule = () => {
    if (frame === 0) {
      frame = window.requestAnimationFrame(update)
    }
  }
  const observer = new ResizeObserver(schedule)
  for (const section of sections) {
    observer.observe(section)
  }
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  update()
  return {
    stop() {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    },
  }
}
