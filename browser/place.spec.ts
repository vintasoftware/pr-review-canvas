import type { Locator, Page } from '@playwright/test'
import type { FakeGit, TestContext } from '../src/testing/fakes.js'
import { expect, test } from './fixtures.js'
import { longCanvas, middleLine, settle, staysAt, topOf, wheel } from './long-canvas.js'

// The reader's place is a line and its height on screen. A link or an address moves it; a refresh, a reload,
// Back, Forward and a change above it do not. place-walk.spec.ts mixes these steps at random. A test that can
// fail in Firefox or WebKit and pass in Chromium has the tag `@every-browser`. `wheelsUp` runs in
// Chromium alone: on a busy machine WebKit undoes a turn in which a file draws.

// oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function names.
test.beforeEach(({}, testInfo) => {
  test.skip(['tablet', 'mobile'].includes(testInfo.project.name), 'the page is the same there')
})

const open = async (page: Page, address: string) => {
  await page.goto('about:blank')
  await page.goto(address)
  await expect(page.locator('#layer-other')).toBeAttached()
  await settle(page)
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

/** Every way the page is left and comes back to the same entry. */
const COMES_BACK: Record<string, (page: Page) => Promise<unknown>> = {
  'a refresh': refreshed,
  'a reload': page => page.reload(),
  Back: async page => {
    await page.locator('nav.rail a[href="#overview"]').click()
    await settle(page)
    await page.goBack()
  },
  'Back from another page': async page => {
    await page.goto('about:blank')
    await page.goBack()
  },
}

/** The long canvas, with lines in `cc.ts` that wrap in split. */
const longLines = async (t: TestContext) => {
  await longCanvas(t)
  const { diffs } = (t.ctx.git as FakeGit).options
  for (const [range, diff] of Object.entries(diffs!))
    diffs![range] = diff.replaceAll(
      /^\+export const cc.*$/gm,
      line => `${line} // ${'some words '.repeat(12)}`
    )
}

/** Turns the wheel up, and expects the page to move by that alone, over files that draw on the way. */
const wheelsUp = async (page: Page, turns: number) => {
  await page.mouse.move(700, 450)
  for (let turn = 0; turn < turns; turn++) {
    const line = await middleLine(page)
    await page.mouse.wheel(0, -400)
    await settle(page)
    const moved = (await topOf(page, line.selector)) - line.top
    expect(Math.abs(moved - 400), `turn ${turn}: ${moved} px`).toBeLessThan(4)
  }
}

test.describe('with all the layers', () => {
  test.use({ settings: { layerView: 'all' } })

  test(
    'a target stays where a jump put it while the page above it grows',
    { tag: '@every-browser' },
    async ({ page, chatServer }) => {
      const { url } = await chatServer({ setup: longCanvas })
      await open(page, url)
      for (const go of [
        () => page.locator('nav.rail a[href="#layer-other"]').click(),
        () => open(page, `${url}#layer-other`),
      ]) {
        await go()
        await staysAt(page, '#layer-other', 8)
        // Where it is after each paint: the reader must not see it move and come back.
        const painted = await page.evaluate(async () => {
          const box = document.createElement('div')
          box.style.height = '300px'
          document.querySelector('#overview')!.prepend(box)
          const tops: number[] = []
          for (let frame = 0; frame < 10; frame++) {
            await new Promise(done => requestAnimationFrame(() => setTimeout(done)))
            tops.push(document.querySelector('#layer-other')!.getBoundingClientRect().top)
          }
          return tops
        })
        for (const top of painted) expect(Math.abs(top - 8)).toBeLessThan(4)
      }
    }
  )

  test('a line pressed after a jump or a reload does not move, and its box opens under it', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/cc.ts:120`)
    for (const go of [async () => {}, () => page.reload()]) {
      await go()
      await expect(page.locator('#L-src_cc_ts-new-120')).toBeInViewport()
      await settle(page)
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
    await settle(page)
    await wheel(page, 2500)
    const further = await middleLine(page)
    await page.goBack()
    await staysAt(page, left.selector, left.top)
    await page.goForward()
    await staysAt(page, further.selector, further.top)
  })

  test(
    'a reload right after a press keeps what it did, and Back the line left right after one',
    { tag: '@every-browser' },
    async ({ page, chatServer }) => {
      const { url } = await chatServer({ setup: longCanvas })
      await open(page, `${url}#layer-other`)
      const file = page.locator('#file-src_new_ts')
      await file.locator('.file-h .chev').click()
      await page.reload()
      await expect(page.locator('#layer-other')).toBeAttached()
      await settle(page)
      await expect(file.locator('.file-body')).toBeHidden()

      // The link draws its file, which is above the line that the reader leaves.
      await page.locator('nav.rail [data-view="files"]').click()
      await settle(page)
      await file.locator('.file-h .chev').click()
      const { selector, top } = await middleLine(page)
      await page.locator('nav.rail a[href="#file:src/aa.ts"]').click()
      await settle(page)
      await page.goBack()
      await settle(page)
      await staysAt(page, selector, top)
    }
  )

  test('after a reload, r marks the file at the top of the window, as before it', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#layer-second`)
    await wheel(page, 3000)
    // The next file goes across the middle of the window, where the line being read is.
    const next = await topOf(page, '#file-src_ed_ts')
    expect(next).toBeGreaterThan(100)
    expect(next).toBeLessThan(page.viewportSize()!.height / 2)
    await page.reload()
    await expect(page.locator('#layer-other')).toBeAttached()
    await settle(page)
    await page.keyboard.press('r')
    await expect(page.locator('#file-src_cc_ts')).toHaveClass(/is-reviewed/)
    await expect(page.locator('#file-src_ed_ts')).not.toHaveClass(/is-reviewed/)
  })

  test('the keys that scroll move the page at the first press, with a line of code in focus', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/bb.ts:30`)
    const scrolled = () => page.evaluate(() => window.scrollY)
    // First after the link, then after a reload.
    for (const [key, least] of [
      ['PageDown', 500],
      ['Space', 500],
      ['ArrowDown', 30],
    ] as const) {
      const before = await scrolled()
      await page.keyboard.press(key)
      await settle(page)
      expect((await scrolled()) - before, key).toBeGreaterThan(least)
      await page.reload()
      await expect(page.locator('#layer-other')).toBeAttached()
      await settle(page)
    }
  })

  // The start of a target is above the window also while the reader is inside it.
  for (const address of ['#line:src/bb.ts:30', '#layer-second']) {
    test(`after a reload and Back to ${address}, Tab goes on from the line, which shows no ring`, async ({
      page,
      chatServer,
    }) => {
      const { url } = await chatServer({ setup: longCanvas })
      for (const way of ['a reload', 'Back']) {
        await page.goto('about:blank')
        await open(page, `${url}${address}`)
        await wheel(page, 2000)
        const { selector, top } = await middleLine(page)
        await COMES_BACK[way]!(page)
        await settle(page)
        await staysAt(page, selector, top)
        const line = page.locator(selector)
        await expect(line).toBeFocused()
        // Only code can focus it: it is no stop of its own for Tab.
        await expect(line).toHaveAttribute('tabindex', '-1')
        await expect(line).toHaveCSS('outline-style', 'none')
        await expect(page.locator('.is-focused')).toHaveCount(0)
        await expect(line).not.toHaveClass(/is-target/)
        await page.keyboard.press('Tab')
        await settle(page)
        await staysAt(page, selector, top)
      }
    })
  }

  test('scrolling up over files that are not drawn yet moves the page by what the reader scrolled', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#layer-other`)
    // Over the end of two files that draw only then, each longer than three windows.
    await wheelsUp(page, 12)
  })

  test('a file whose points Hide comments hides keeps no room for them', async ({ page, chatServer }) => {
    const { url } = await chatServer({
      setup: async t => {
        await longCanvas(t)
        const { points } = t.ctx.fixtureArtifact!
        const last = points.at(-1)!
        for (let n = 1; n <= 6; n++)
          points.push({ ...last, id: `cc-${n}`, fingerprint: `cc-${n}`, path: 'src/cc.ts', line: n * 20 })
      },
    })
    await open(page, `${url}#file:src/ed.ts`)
    await page.keyboard.press('i')
    await settle(page)
    await wheelsUp(page, 4)
  })

  test(
    'a file folded with o, or by its mark, keeps its title in place',
    { tag: '@every-browser' },
    async ({ page, chatServer }) => {
      const { url } = await chatServer({ setup: longCanvas })
      const title = '#file-src_cc_ts .file-h'
      for (const fold of [
        () => page.keyboard.press('o'),
        () => page.locator('#file-src_cc_ts input[data-reviewed]').click(),
      ]) {
        // The title sticks to the top of the window over the middle of its file.
        await open(page, `${url}#line:src/cc.ts:120`)
        await staysAt(page, title, 0)
        await fold()
        await expect(page.locator('#file-src_cc_ts .file-body')).toBeHidden()
        await settle(page)
        // A mark goes on to the next file, which takes the place of this one under the top of the window.
        const marked = await page.locator('#file-src_cc_ts.is-reviewed').count()
        await staysAt(page, marked === 0 ? title : '#file-src_ed_ts', marked === 0 ? 0 : 8)
      }
    }
  )

  test('Back returns to what was on screen after a fold that made the page too short', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/ed.ts:61`)
    // With Other changes closed the file is near the end of the page, so its title comes down as it folds.
    await page.locator('#file-src_ed_ts .file-h .chev').click()
    await settle(page)
    const title = '#file-src_ed_ts .file-h'
    const top = await topOf(page, title)
    expect(top).toBeGreaterThan(100)
    // The link opens Other changes, and the page has room again.
    await page.locator('nav.rail a[href="#layer-other"]').click()
    await settle(page)
    await page.goBack()
    await settle(page)
    await staysAt(page, title, top)
  })

  test('a switch of layout keeps the line, also a removed one, which split puts on the row of another', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await page.setViewportSize({ width: 1920, height: 900 })
    await open(page, `${url}#line:src/ed.ts:61`)
    // Unified shows each removed line on a row of its own, with a number of the old side.
    const removed = '#L-src_ed_ts-old-62'
    await page.evaluate(line => {
      const { top } = document.querySelector(line)!.getBoundingClientRect()
      window.scrollBy(0, Math.round(top - window.innerHeight / 2))
    }, removed)
    await settle(page)
    const top = await topOf(page, removed)
    await page.keyboard.press('s')
    await expect(page.locator('#file-src_ed_ts table.split')).toBeVisible()
    await expect(page.locator(removed)).toHaveCount(0)
    await staysAt(page, '#file-src_ed_ts tr[data-old="62"]', top)
    // It counts for a reload in the new layout too, and the way back keeps the row's line.
    await page.reload()
    const both = '#L-src_ed_ts-new-62'
    await expect(page.locator(both)).toBeInViewport()
    await settle(page)
    await staysAt(page, both, top)
    await page.keyboard.press('s')
    await expect(page.locator(removed)).toBeVisible()
    await staysAt(page, both, top)
  })

  test('a reading level that folds the line away keeps the code around it in place', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, `${url}#line:src/app.ts:13`)
    await wheel(page, 100)
    const { selector, top } = await middleLine(page)
    await page.keyboard.press('i')
    await staysAt(page, selector, top)
    await page.keyboard.press('f')
    await settle(page)
    const seen = await page.evaluate(line => document.querySelector(line)!.checkVisibility(), selector)
    await staysAt(page, seen ? selector : `article.file:has(${selector}) .file-h`, seen ? top : 0)
  })

  test('two keys pressed fast both land, after files above have drawn', async ({ page, chatServer }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, url)
    for (const keys of [
      ['j', 'j'],
      ['j', 'k'],
      [']', ']'],
    ]) {
      for (const key of keys) await page.keyboard.press(key)
      await settle(page)
      const ring = await topOf(page, '.is-focused')
      expect(ring).toBeGreaterThan(-2)
      expect(ring).toBeLessThan(890)
    }
  })

  test(
    'an address typed in goes to what it names, once',
    { tag: '@every-browser' },
    async ({ page, chatServer }) => {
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
        await settle(page)
        await staysAt(page, target, top)
        expect(await page.evaluate(() => (history.state as { spot: { id: string } }).spot.id)).toBe(
          target.slice(1)
        )
      }
    }
  )
})

test.describe('one layer at a time', () => {
  test.use({ settings: { layerView: 'one' } })

  test(
    'the settings switch to all the layers keeps the line',
    { tag: '@every-browser' },
    async ({ page, chatServer }) => {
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
    }
  )

  test('a file with long lines has the height of its wrapped lines after a switch to split', async ({
    page,
    chatServer,
  }) => {
    await page.setViewportSize({ width: 1920, height: 900 })
    const { url } = await chatServer({
      setup: longLines,
    })
    // From another layer, so the file waits to be drawn.
    await open(page, `${url}#layer-other`)
    await page.keyboard.press('s')
    await settle(page)
    await page.evaluate(() => void (location.hash = '#file:src/ed.ts'))
    await settle(page)
    await wheelsUp(page, 4)
  })

  test('a narrower window counts the wrapped lines again, once, and keeps the line', async ({
    page,
    chatServer,
  }) => {
    await page.setViewportSize({ width: 1920, height: 900 })
    const { url } = await chatServer({ setup: longLines })
    await open(page, `${url}#layer-other`)
    await page.keyboard.press('s')
    await settle(page)
    await page.evaluate(() => void (location.hash = '#file:src/ed.ts'))
    await settle(page)
    await wheel(page, 400)
    const { selector, top } = await middleLine(page)
    await page.evaluate(() => {
      const w = window as Window & { counts?: number }
      w.counts = 0
      const waiting = document.querySelector('#file-src_cc_ts .diff-host')!
      new MutationObserver(() => w.counts!++).observe(waiting, { attributeFilter: ['style'] })
    })
    const counts = () => page.evaluate(() => (window as Window & { counts?: number }).counts)
    // A file that draws makes the page higher and no wider.
    await page.locator('#layer-second').evaluate(el => void (el.style.paddingBottom = '300px'))
    await settle(page)
    expect(await counts()).toBe(0)
    for (let width = 1900; width >= 1640; width -= 20) await page.setViewportSize({ width, height: 900 })
    await expect.poll(counts).toBe(1)
    await settle(page)
    expect(await counts()).toBe(1)
    await staysAt(page, selector, top)
    await wheelsUp(page, 5)
  })

  test('an address typed in shows its layer under the bar, as its link does', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer({ setup: longCanvas })
    await open(page, url)
    await page.evaluate(() => void (location.hash = '#layer-other'))
    await expect(page.locator('#layer-other')).toBeVisible()
    await staysAt(page, '#stop-nav', 0)
    await settle(page)
    await staysAt(page, '#stop-nav', 0)
  })

  test('a layer that the reader closed stays closed on Back and after a refresh', async ({
    page,
    chatServer,
  }) => {
    const { url } = await chatServer()
    await open(page, `${url}#layer-other`)
    const details = page.locator('#layer-other > details')
    await expect(details).toHaveAttribute('open')
    await details.locator(':scope > summary').click()
    await settle(page)
    for (const comeBack of [COMES_BACK['Back']!, refreshed]) {
      await comeBack(page)
      await settle(page)
      await expect(page.locator('#layer-other')).toBeVisible()
      await expect(details).not.toHaveAttribute('open')
    }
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

test.describe('with the comments hidden', () => {
  test.use({ settings: { layerView: 'all', hideInline: true } })

  test(
    'the page comes to rest after an address typed in',
    { tag: '@every-browser' },
    async ({ page, chatServer }) => {
      // Where the layers start depends on the width.
      await page.setViewportSize({ width: 1920, height: 900 })
      const { url } = await chatServer({ setup: longCanvas })
      await open(page, `${url}#layer-run-path`)
      await page.reload()
      await expect(page.locator('#layer-other')).toBeAttached()
      await settle(page)
      await wheel(page, -2500)
      for (const hash of ['#overview', '#layer-second']) {
        await page.evaluate(address => void (location.hash = address), hash)
        await settle(page)
      }
      await staysAt(page, '#layer-second', 8)
    }
  )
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
  // A stop stays under a page at its top, also for what is on screen further down in it.
  await page.evaluate(() => void (location.hash = '#file-src_gone_ts'))
  await expect(page.locator('#layer-other')).toHaveAttribute('data-lens', 'point')
  await settle(page)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await page.evaluate(() => void (location.hash = '#layer-second'))
  await expect(page.locator('#layer-second')).toHaveAttribute('data-lens', 'layer')
  await page.goBack()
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

for (const startCollapsed of [false, true]) {
  test.describe(startCollapsed ? 'with every file closed at first' : 'with every file open at first', () => {
    test.use({ settings: { layerView: 'all', startCollapsed } })
    for (const [name, comeBack] of Object.entries(COMES_BACK)) {
      test(`what a link or a press opened stays open, and what a press closed stays closed, after ${name}`, async ({
        page,
        chatServer,
      }) => {
        const { url } = await chatServer()
        await open(page, url)
        const other = page.locator('#layer-other > details')
        const file = page.locator('#file-src_new_name_ts')
        const title = '#file-src_new_name_ts .file-h'
        /** Presses a title, or a link, and expects the page to keep it as it is then, at its height. */
        const keeps = async (pressed: Locator, at: string, isOpen: () => Promise<boolean>) => {
          const id = at.split(' ')[0]!.slice(1)
          const was = await isOpen()
          await pressed.click()
          await expect.poll(isOpen).toBe(!was)
          const kept = () => page.evaluate(card => history.state?.open?.[card] as boolean | undefined, id)
          await expect.poll(kept).toBe(!was)
          await settle(page)
          const top = await topOf(page, at)
          await comeBack(page)
          await settle(page)
          expect(await isOpen()).toBe(!was)
          // Firefox and WebKit leave the title below the window when it closes at the end of the page.
          if (top < page.viewportSize()!.height) await staysAt(page, at, top)
        }
        const otherOpen = () => other.evaluate(el => (el as HTMLDetailsElement).open)
        const fileOpen = () => file.locator('.file-body').isVisible()
        // Other changes starts closed for everyone. Its link opens it, and its title closes and opens it again.
        await keeps(page.locator('nav.rail a[href="#layer-other"]'), '#layer-other', otherOpen)
        await keeps(other.locator(':scope > summary'), '#layer-other', otherOpen)
        await keeps(other.locator(':scope > summary'), '#layer-other', otherOpen)
        await keeps(file.locator('.file-h .chev'), title, fileOpen)
        await keeps(file.locator('.file-h .chev'), title, fileOpen)
      })
    }
  })
}
