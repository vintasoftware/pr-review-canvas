// @ts-check
// The section being read, and the file in it: the scrollspy marks them in the rail, and a switch
// of view opens on the section.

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
 * The file card being read in `section`: the first one shown that reaches the upper third of the
 * viewport and still shows below its top tenth, the card at the top of the screen, so a short card
 * a link brought there is the one read, not the next. Undefined while the section's own opening is
 * read. A card in a closed group, which takes no room, is never the one read.
 * @param {ParentNode} section
 * @param {number} height the viewport's height
 * @returns {Element | undefined}
 */
export function fileRead(section, height) {
  for (const card of section.querySelectorAll('article.file[id]')) {
    if (card.getClientRects().length === 0) {
      continue
    }
    const box = card.getBoundingClientRect()
    if (box.top > height / 3) {
      return undefined
    }
    if (box.bottom > height / 10) {
      return card
    }
  }
  return undefined
}

/**
 * The file card a link or a step landed on, which keeps the focus, while it shows below the top
 * tenth of the viewport. It is the one read even where it cannot reach the upper third, near the
 * end of the page.
 * @param {Document} doc
 * @param {number} height the viewport's height
 * @returns {Element | undefined}
 */
export function cardLanded(doc, height) {
  const el = doc.activeElement
  if (el === null || !el.matches('article.file[id]')) {
    return undefined
  }
  const box = el.getBoundingClientRect()
  return box.top < height && box.bottom > height / 10 ? el : undefined
}

/**
 * Marks the rail links to what is being read: a section, which the layers link to, and the file
 * card in it, which the Files index links to. A rail lists links to one or the other.
 * @param {ParentNode} root
 * @param {...string} anchorIds
 */
export function markRailCurrent(root, ...anchorIds) {
  const hrefs = new Set(anchorIds.map(id => `#${id}`))
  for (const link of root.querySelectorAll('nav.rail a[href]')) {
    if (hrefs.has(link.getAttribute('href') ?? '')) {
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
 * Keeps the current rail link where the reader sees it, scrolling the rail's list alone, never the
 * page. A list that scrolls up and down (the rail beside the page, or the Files list on a narrow
 * screen) is moved only when the link's row is out of its view, which it then centers. On a narrow
 * screen the layers are a strip of chips that scrolls sideways, which always brings the current
 * chip into its middle. A rail that does not scroll, or a row it does not draw, is left as it
 * is.
 * @param {Element | null | undefined} link the current rail link
 */
export function showRailCurrent(link) {
  if (!(link instanceof HTMLElement)) {
    return
  }
  const row = link.closest('li') ?? link
  // A row the rail does not draw, such as one a folded folder hides, has no place to show.
  if (row.getClientRects().length === 0) {
    return
  }
  for (const list of [link.closest('.rail-files'), link.closest('nav.rail')]) {
    if (list instanceof HTMLElement && list.scrollHeight > list.clientHeight) {
      const box = list.getBoundingClientRect()
      const item = row.getBoundingClientRect()
      if (item.top < box.top || item.bottom > box.bottom) {
        list.scrollTop += item.top - box.top - (box.height - item.height) / 2
      }
      return
    }
  }
  const strip = link.closest('.tree')
  if (!(strip instanceof HTMLElement) || strip.scrollWidth <= strip.clientWidth) {
    return
  }
  const box = strip.getBoundingClientRect()
  const chip = link.getBoundingClientRect()
  strip.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2
}

/**
 * Marks the section being read in the rail, and the file card being read in it, as the reader
 * scrolls, or the card a link landed on and the section that holds it. Section sizes can change as
 * diffs and diagrams load, so those changes also update the selection. It follows the page
 * whatever the rail lists: the layers mark the section, the Files index the file, and a rail that
 * lists no link to either marks nothing.
 * @param {HTMLElement} root
 */
export function initScrollSpy(root) {
  const sections = pageSections(root)
  let frame = 0
  const update = () => {
    frame = 0
    const landed = cardLanded(root.ownerDocument, window.innerHeight)
    const active = landed?.closest(SECTION_SELECTOR) ?? sectionRead(sections, window.innerHeight)
    if (active !== undefined) {
      const file = landed ?? fileRead(active, window.innerHeight)
      markRailCurrent(root, active.id, ...(file === undefined ? [] : [file.id]))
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
  // A link that lands where the page cannot scroll moves only the focus.
  root.addEventListener('focusin', schedule)
  update()
  return {
    stop() {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      root.removeEventListener('focusin', schedule)
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    },
  }
}
