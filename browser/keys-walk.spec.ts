import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.js'

// Random walks over the review page that check one rule: `d`, `r` and `R` change nothing off screen. The
// one exception is `r` with a point on screen in focus, which marks the file that holds the point's line.
// A walk's steps come from its seed, so a walk that fails takes the same steps again.

const STEPS = 40
// Of the first twelve seeds, the four that found the most when the keys still broke the rule.
const SEEDS = [2, 3, 4, 8]

/** The cards and points on screen, as the path of a write names them, and whether a point in focus is. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const shows = (el: Element | null) => {
      const box = el?.getBoundingClientRect()
      return box !== undefined && box.height > 0 && box.bottom > 0 && box.top < innerHeight
    }
    const inMain = (selector: string) => [...document.querySelectorAll<HTMLElement>(`main ${selector}`)]
    const cards = inMain('input[data-reviewed-id]').filter(box =>
      shows(box.closest('[id^="layer-"], [id^="file-"]'))
    )
    return {
      items: [
        ...cards.map(box => `/reviewed/${box.dataset['reviewedId']}`),
        ...inMain('[data-point]')
          .filter(shows)
          .map(point => `/points/${point.dataset['fingerprint']}/dismissed`),
      ],
      pointInFocus: shows(document.querySelector('.is-focused[data-point]')),
    }
  })

/**
 * Waits for what a step causes: the answer to a mark, which moves the focus on, then the late events of
 * a followed link and the diffs that came on screen, which take a frame.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => document.querySelector('label[aria-busy]') === null)
  await page.evaluate(
    () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  )
}

// A low window leaves more of the page off screen.
test.use({ viewport: { width: 1440, height: 500 } })

for (const [view, settings] of Object.entries({
  'all layers': { layerView: 'all' },
  'one layer': { layerView: 'one' },
  'one point': { layerView: 'one', readByPoints: true },
} as const)) {
  test.describe(view, () => {
    test.use({ settings })
    for (const seed of SEEDS) {
      test(`the keys change nothing off screen, seed ${seed}`, async ({ page, reviewUrl }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop', 'viewport is fixed')
        let random = seed
        const pick = <T>(from: readonly T[]): T => {
          random = (random * 48_271) % 2_147_483_647
          return from[random % from.length]!
        }
        const press = async (key: string) => {
          await page.keyboard.press(key)
          return key
        }
        const moves = {
          act: () => press(pick(['d', 'r', 'R'])),
          step: () => press(pick(['j', 'k', 'n', 'p', ']', '['])),
          scroll: async () => {
            const by = pick([-1500, -500, 500, 1500])
            await page.evaluate(top => window.scrollBy(0, top), by)
            return `scroll ${by}`
          },
          link: async () => {
            const link = pick(await page.locator(':is(nav, main) a[href^="#"]:visible').all())
            const href = await link.getAttribute('href')
            await link.click()
            return `link ${href}`
          },
          history: async () => {
            // Only the entry the walk starts on has no fragment, and back from it leaves the page.
            const back = pick([true, false]) && page.url() !== reviewUrl
            await (back ? page.goBack() : page.goForward())
            return back ? 'back' : 'forward'
          },
        }
        const writes: string[] = []
        page.on('request', request => {
          if (request.method() === 'PUT') writes.push(decodeURIComponent(new URL(request.url()).pathname))
        })
        const trail: string[] = []
        await page.goto(reviewUrl)
        await expect(page.locator('#layer-run-path')).toBeAttached()
        for (let step = 0; step < STEPS; step++) {
          const before = await onScreen(page)
          trail.push(await moves[pick(['act', 'act', 'step', 'scroll', 'link', 'history'] as const)]())
          await settle(page)
          const offScreen = writes
            .splice(0)
            .filter(path => !before.items.some(item => path.endsWith(item)))
            .filter(path => !(before.pointInFocus && path.includes('/file:')))
          expect(offScreen, `${view}, seed ${seed}: ${trail.join(', ')}`).toEqual([])
        }
      })
    }
  })
}
