import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.js'
import { longCanvas, middleLine, nextFrame, placeKept, staysAt, topOf, wheel } from './long-canvas.js'

// The reader's place is a line and its height on screen. A link or an address moves it; a refresh, a reload,
// Back, Forward and a change above it do not. place-walk.spec.ts mixes these steps at random.

// oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function names.
test.beforeEach(({}, testInfo) => {
  test.skip(['tablet', 'mobile'].includes(testInfo.project.name), 'the page is the same there')
})

const open = async (page: Page, address: string) => {
  await page.goto('about:blank')
  await page.goto(address)
  await expect(page.locator('#layer-other')).toBeAttached()
  await placeKept(page)
}

/** Refreshes as the page does by itself, such as after a new canvas: the button is at the top of the page. */
const refreshed = async (page: Page) => {
  await page.evaluate(() => {
    document.querySelector('main')!.setAttribute('data-old', '')
    document.querySelector<HTMLElement>('#refresh')!.click()
  })
  await expect(page.locator('main[data-old]')).toHaveCount(0)
}

/** Presses the mouse on the `+` of a line where it is: Playwright's own click could scroll to it first. */
const pressPlus = async (page: Page, line: string) => {
  const row = (await page.locator(line).boundingBox())!
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2)
  const plus = (await page.locator(`${line} .plus`).boundingBox())!
  await page.mouse.click(plus.x + plus.width / 2, plus.y + plus.height / 2)
  await expect(page.locator('.composer-box')).toBeVisible()
}

test.describe('with all the layers', () => {
  test.use({ settings: { layerView: 'all' } })

  test('a target stays where a jump put it while the page above it grows', async ({ page, chatServer }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, url)
    for (const go of [
      () => page.locator('nav.rail a[href="#layer-other"]').click(),
      () => open(page, `${url}#layer-other`),
    ]) {
      await go()
      await staysAt(page, '#layer-other', 8)
      await page.evaluate(() => {
        const box = document.createElement('div')
        box.style.height = '300px'
        document.querySelector('#overview')!.prepend(box)
      })
      await nextFrame(page)
      await nextFrame(page)
      await staysAt(page, '#layer-other', 8)
    }
  })

  test('a line pressed after a jump or a reload does not move, and its box opens under it', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/cc.ts:120`)
    for (const go of [async () => {}, () => page.reload()]) {
      await go()
      await expect(page.locator('#L-src_cc_ts-new-120')).toBeInViewport()
      await placeKept(page)
      const line = '#L-src_cc_ts-new-106'
      const top = await topOf(page, line)
      await pressPlus(page, line)
      await staysAt(page, line, top)
      expect((await page.locator('.composer-box').boundingBox())!.y).toBeGreaterThan(top)
      await page.keyboard.press('Escape')
      await expect(page.locator('.composer-box')).toHaveCount(0)
    }
  })

  test('the line stays in place through a refresh and a reload, also when the address names another', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/bb.ts:30`)
    // The reader goes on from there, over a file that draws.
    await wheel(page, 3000)
    const { selector, top } = await middleLine(page)
    for (const again of [() => refreshed(page), () => page.reload(), () => refreshed(page)]) {
      await again()
      await expect(page.locator(selector)).toBeInViewport()
      await staysAt(page, selector, top)
    }
  })

  test('Back and Forward return to the line, after files above it have drawn', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/cc.ts:60`)
    await wheel(page, 300)
    const left = await middleLine(page)
    await page.locator('nav.rail a[href="#layer-run-path"]').click()
    await placeKept(page)
    await wheel(page, 2500)
    const further = await middleLine(page)
    await page.goBack()
    await staysAt(page, left.selector, left.top)
    await page.goForward()
    await staysAt(page, further.selector, further.top)
  })

  test('an address typed in goes to what it names, once', async ({ page, chatServer }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, url)
    for (const [hash, target, top] of [
      ['#point-p-9', '#point-p-9', 8],
      ['#line:src/cc.ts:120', '#L-src_cc_ts-new-120', 440],
      ['#layer-other', '#layer-other', 8],
      ['#line:src/bb.ts:90', '#L-src_bb_ts-new-90', 440],
    ] as const) {
      await page.evaluate(address => void (location.hash = address), hash)
      await expect(page.locator(target)).toBeInViewport()
      await staysAt(page, target, top)
      await placeKept(page)
      await staysAt(page, target, top)
      expect(await page.evaluate(() => (history.state as { spot: { id: string } }).spot.id)).toBe(
        target.slice(1)
      )
    }
  })
})

test.describe('one layer at a time', () => {
  test.use({ settings: { layerView: 'one' } })

  test('the settings switch to all the layers keeps the line', async ({ page, chatServer }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#layer-other`)
    // The button is at the top of the page.
    await wheel(page, -3000)
    const { selector, top } = await middleLine(page)
    await page.locator('#settings').click()
    await page.locator('#set-layer-view').selectOption('all')
    await page.locator('[data-act="settings-save"]').click()
    await expect(page.locator('#overview')).toBeVisible()
    await staysAt(page, selector, top)
  })

  test('Back to the address with no fragment shows the overview again', async ({ page, chatServer }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, url)
    await page.evaluate(() => void (location.hash = '#layer-second'))
    await expect(page.locator('#layer-second')).toBeVisible()
    await page.goBack()
    await expect(page.locator('#overview')).toBeVisible()
    await expect(page.locator('#layer-second')).toBeHidden()
  })
})

test('one point at a time, Back to the address with no fragment shows the first stop again', async ({
  page,
  chatServer,
}) => {
  const { url } = await chatServer({
    setup: async t => {
      await t.ctx.settings.write({ readByPoints: true })
      await longCanvas(t)
    },
  })
  await open(page, url)
  await page.evaluate(() => void (location.hash = '#layer-second'))
  await expect(page.locator('#layer-second')).toHaveAttribute('data-lens', 'layer')
  await page.goBack()
  await expect(page.locator('#layer-run-path')).toHaveAttribute('data-lens', 'layer')
  await page.keyboard.press('n')
  // A key writes its entry once: WebKit refuses more than 100 writes in 10 seconds.
  await page.evaluate(() => {
    const counted = window as Window & { writes?: number }
    for (const name of ['pushState', 'replaceState'] as const) {
      const write = history[name].bind(history)
      history[name] = (...args) => {
        counted.writes = (counted.writes ?? 0) + 1
        write(...args)
      }
    }
  })
  for (const key of ['n', 'n', 'p', 'p', 'n', 'n']) await page.keyboard.press(key)
  expect(await page.evaluate(() => (window as Window & { writes?: number }).writes)).toBe(6)
})
