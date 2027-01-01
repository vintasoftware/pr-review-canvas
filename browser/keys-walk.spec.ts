import type { Page, Request } from '@playwright/test'
import { syntheticArtifact } from '../src/testing/synthetic.js'
import { expect, test } from './fixtures.js'

// Random walks over the review page that check one rule: `d`, `r` and `R` change nothing off screen.
// A walk's steps come from its seed, so a walk that fails takes the same steps again.

const STEPS = 40
// Picked out of the first twelve: all their walks fail on the code from before #216.
const SEEDS = [1, 3, 8, 9]

/** The status of each file of the canvas, by its key, as the marks of its chunks name it. */
const STATUS = Object.fromEntries(syntheticArtifact().files.map(f => [f.key, f.status]))

/** What the keys may change: the cards and points on screen, as `writeOf` names a write of them. */
const inReach = (page: Page) =>
  page.evaluate(status => {
    const shown = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(`main ${selector}`)].filter(el => {
        const { top, bottom } = el.getBoundingClientRect()
        // What a closed `details` hides keeps its size, so the size alone does not tell.
        return el.checkVisibility() && bottom > 0 && top < innerHeight
      })
    const marks = (card: HTMLElement) =>
      [...card.querySelectorAll<HTMLElement>('[data-hunks]')].flatMap(diff => {
        const { path } = diff.closest<HTMLElement>('article.file')!.dataset
        return diff.dataset['hunks']!.split(',').map(
          chunk => `${path}:${chunk.replace(/^\w+/, key => status[key]!)}`
        )
      })
    return [
      ...shown(':is(section.layer, article.file)').map(card => `/reviewed ${marks(card).join()}`),
      ...shown('[data-point]').map(point => `/points/${point.dataset['fingerprint']}/dismissed`),
      // `r` on a point marks the file that holds its line, which can be off screen.
      ...shown('#point-p-1.is-focused').map(() => '/reviewed src/app.ts:modified#1'),
    ]
  }, STATUS)

/** A write's path, with the marks it makes or takes back. */
const writeOf = (request: Request) => {
  const { marks } = request.postDataJSON() as { marks?: string[] }
  const path = decodeURIComponent(new URL(request.url()).pathname)
  return marks === undefined ? path : `${path} ${marks.join()}`
}

/**
 * Waits for what a step causes: the answer to a mark, which moves the focus on, then the late events of
 * a followed link and the diffs that came on screen, which take a frame.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => document.querySelector('[aria-busy]') === null)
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
          step: () => press(pick(['j', 'k', 'n', 'p', ']', '[', 'o'])),
          scroll: async () => {
            const by = pick([-1500, -500, 500, 1500])
            await page.evaluate(top => window.scrollBy(0, top), by)
            return `scroll ${by}`
          },
          link: async () => {
            const link = pick(await page.locator(':is(nav, main) a[href^="#"]:visible').all())
            const href = await link.getAttribute('href')
            // The scroll to the link can draw a diff, which moves where the link leads.
            await link.scrollIntoViewIfNeeded()
            await settle(page)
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
          if (request.method() === 'PUT') writes.push(writeOf(request))
        })
        const trail: string[] = []
        await page.goto(reviewUrl)
        await expect(page.locator('#layer-run-path')).toBeAttached()
        for (let step = 0; step < STEPS; step++) {
          const before = await inReach(page)
          trail.push(await moves[pick(['act', 'act', 'step', 'scroll', 'link', 'history'] as const)]())
          await settle(page)
          const offScreen = writes.splice(0).filter(write => !before.some(item => write.endsWith(item)))
          expect(offScreen, `${view}, seed ${seed}: ${trail.join(', ')}`).toEqual([])
        }
      })
    }
  })
}
