import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.js'

test('keeps a dismissed point expanded when its save completes', async ({ page, reviewUrl }) => {
  let releaseSave = () => {}
  const saveReleased = new Promise<void>(resolve => {
    releaseSave = resolve
  })
  await page.route('**/points/fp-1/dismissed', async route => {
    await saveReleased
    await route.continue()
  })
  try {
    await page.goto(reviewUrl)
    const card = page.locator('section.layer li.finding[data-fingerprint="fp-1"]')
    await card.locator('[data-act="point-dismiss"]').click()
    // The page shows the dismissal before the server answers.
    await expect(card).toHaveAttribute('data-status', 'dismissed')
    const toggle = card.locator('.p-toggle')
    await toggle.click()
    await expect(card.locator('.prose')).toBeVisible()

    releaseSave()
    await expect(page.locator('.toast')).toHaveText('attention point dismissed')
    await expect(card.locator('.prose')).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toHaveText('hide')
    await toggle.click()
    await expect(card.locator('.prose')).toBeHidden()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  } finally {
    releaseSave()
  }
})

test('dismisses a point everywhere, keeps it dismissed after reload, and restores it', async ({
  page,
  reviewUrl,
}) => {
  await page.clock.install()
  await page.goto(reviewUrl)
  const card = page.locator('section.layer li.finding[data-fingerprint="fp-1"]')
  const inline = page.locator('tr.ifind[data-fingerprint="fp-1"]')
  await expect(card).toBeVisible()
  await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
  await expect(inline).toBeVisible()
  await card.locator('[data-act="point-dismiss"]').click()
  // Both stay where they are, collapsed to the title and one line.
  for (const el of [card, inline]) {
    await expect(el).toHaveAttribute('data-status', 'dismissed')
    await expect(el.locator('.prose')).toBeHidden()
    await expect(el.locator('.p-summary')).toContainText('You dismissed this point')
  }
  await expect(page.locator('.toast')).toHaveText('attention point dismissed')
  await page.clock.runFor(5001)
  await expect(page.locator('.toast')).toBeHidden()

  await page.reload()
  await expect(page.locator('.point-statuses')).toContainText('1 dismissed')
  await expect(card).toHaveAttribute('data-status', 'dismissed')
  await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
  await expect(inline).toHaveAttribute('data-status', 'dismissed')

  // The overview's switch takes the points acted on off the page, and brings them back.
  const hide = page.locator('[data-act="toggle-handled"]')
  await hide.click()
  await expect(card).toBeHidden()
  await expect(inline).toBeHidden()
  await hide.click()
  await expect(card).toBeVisible()

  await card.locator('.p-toggle').click()
  await card.locator('[data-act="point-restore"]').click()
  await expect(card).toHaveAttribute('data-status', 'open')
  await expect(card.locator('.prose')).toBeVisible()
  await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
  await expect(inline.locator('.prose')).toBeVisible()
  await expect(page.locator('[data-act="toggle-handled"]')).toHaveCount(0)
})

test('collapses and reopens file and layer bodies', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  const layer = page.locator('section.layer[data-layer="run-path"]')
  const file = layer.locator('article.file[data-path="src/app.ts"]')
  const fileBody = file.locator(':scope > .file-body')
  const fileToggle = file.locator(':scope > .file-h > .chev')
  await expect(fileBody).toBeVisible()
  await file.scrollIntoViewIfNeeded()
  await expect(file.locator('tr.ifind[data-fingerprint="fp-1"]')).toBeVisible()
  await fileToggle.click()
  await expect(fileBody).toBeHidden()
  await fileToggle.click()
  await expect(fileBody).toBeVisible()
  const fileTitle = file.locator(':scope > .file-h > .path')
  await fileTitle.click()
  await expect(fileBody).toBeHidden()
  await expect(fileToggle).toHaveAttribute('aria-expanded', 'false')
  await fileTitle.click()
  await expect(fileBody).toBeVisible()
  // Double and triple clicks select the name to copy it, and leave the card open.
  const onName = { position: { x: 4, y: 4 } }
  await fileTitle.dblclick(onName)
  expect(await page.evaluate(() => window.getSelection()?.toString())).not.toBe('')
  await expect(fileBody).toBeVisible()
  await fileTitle.click({ ...onName, clickCount: 3 })
  await expect(fileBody).toBeVisible()
  await expect(fileToggle).toHaveAttribute('aria-expanded', 'true')

  const layerBody = layer.locator(':scope > .layer-body')
  const layerToggle = layer.locator(':scope > .layer-h > .chev')
  await layerToggle.click()
  await expect(layerBody).toBeHidden()
  await layerToggle.click()
  await expect(layerBody).toBeVisible()
  await expect(fileBody).toBeVisible()
})

test.describe('with startCollapsed', () => {
  test.use({ settings: { startCollapsed: true } })

  test('opens and closes file and layer bodies that start closed', async ({ page, reviewUrl }) => {
    await page.goto(reviewUrl)
    const layer = page.locator('section.layer[data-layer="run-path"]')
    const file = layer.locator('article.file[data-path="src/app.ts"]')
    const fileBody = file.locator(':scope > .file-body')
    const fileToggle = file.locator(':scope > .file-h > .chev')
    // The first layer starts open, with every file closed under its name.
    await expect(layer.locator(':scope > .layer-body')).toBeVisible()
    await expect(fileBody).toBeHidden()
    await file.scrollIntoViewIfNeeded()
    await fileToggle.click()
    await expect(fileBody).toBeVisible()
    await expect(file.locator('tr.ifind[data-fingerprint="fp-1"]')).toBeVisible()
    await fileToggle.click()
    await expect(fileBody).toBeHidden()
    await fileToggle.click()
    await expect(fileBody).toBeVisible()
    const fileTitle = file.locator(':scope > .file-h > .path')
    await fileTitle.click()
    await expect(fileBody).toBeHidden()
    await expect(fileToggle).toHaveAttribute('aria-expanded', 'false')
    await fileTitle.click()
    await expect(fileBody).toBeVisible()
    // At the end of this short page the browser's scroll anchoring would push the name up as the
    // card opens, so the reader would land on the end of the file; the name stays under the pointer.
    // Closing it there shrinks the page below the scroll, which the browser has to give back.
    await fileTitle.click()
    await expect(fileBody).toBeHidden()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const nameTop = () => fileTitle.evaluate(el => Math.round(el.getBoundingClientRect().top))
    const top = await nameTop()
    await fileTitle.click()
    await expect(fileBody).toBeVisible()
    expect(await nameTop()).toBe(top)
    // Double and triple clicks select the name to copy it, and leave the card as it was.
    await fileTitle.click()
    await expect(fileBody).toBeHidden()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const onName = { position: { x: 4, y: 4 } }
    await fileTitle.dblclick(onName)
    expect(await page.evaluate(() => window.getSelection()?.toString())).not.toBe('')
    await expect(fileBody).toBeHidden()
    await fileTitle.click({ ...onName, clickCount: 3 })
    await expect(fileBody).toBeHidden()
    await expect(fileToggle).toHaveAttribute('aria-expanded', 'false')
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await fileTitle.click()
    await expect(fileBody).toBeVisible()

    const layerBody = layer.locator(':scope > .layer-body')
    const layerToggle = layer.locator(':scope > .layer-h > .chev')
    await layerToggle.click()
    await expect(layerBody).toBeHidden()
    await layerToggle.click()
    await expect(layerBody).toBeVisible()
    await expect(fileBody).toBeVisible()
  })

  test('opens Other changes that the rail or a key goes to, with its files left closed', async ({
    page,
    reviewUrl,
  }) => {
    await page.goto(reviewUrl)
    const other = page.locator('#layer-other')
    const details = other.locator(':scope > details')
    const summary = details.locator(':scope > summary')
    const fileBody = other.locator('article.file[data-path="src/new.ts"] .file-body')
    await expect(details).not.toHaveAttribute('open')

    await page.locator('nav.rail a[href="#layer-other"]').click()
    await expect(page).toHaveURL(/#layer-other$/)
    await expect(details).toHaveAttribute('open')
    await expect(fileBody).toBeHidden()
    // The overview's own details stay closed on the way back to it.
    await summary.click()
    await expect(details).not.toHaveAttribute('open')
    await page.locator('nav.rail a[href="#overview"]').click()
    await expect(page.locator('#overview > details.pr-desc')).not.toHaveAttribute('open')
    // Back returns to the layer as the reader left it: closed.
    await page.goBack()
    await expect(page).toHaveURL(/#layer-other$/)
    await expect(summary).toBeInViewport()
    await expect(details).not.toHaveAttribute('open')

    // j leads to it from the overview, and opens it.
    await page.locator('nav.rail a[href="#overview"]').click()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('j')
    await expect(page).toHaveURL(/#layer-run-path$/)
    await page.keyboard.press('j')
    await expect(page).toHaveURL(/#layer-other$/)
    await expect(details).toHaveAttribute('open')
    await expect(fileBody).toBeHidden()
  })
})

test('hidden takes priority over component display rules', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  await expect(page.locator('section.layer').first()).toBeVisible()
  const displays = await page.evaluate(() => {
    const host = document.createElement('div')
    host.innerHTML = `
      <div class="layout" hidden>grid</div>
      <div class="layer-ctl" hidden>flex</div>
      <span class="lv" hidden>inline flex</span>
      <ol class="findings"><li hidden>finding</li></ol>
      <table><tbody><tr class="noise shown" hidden><td>row</td></tr></tbody></table>`
    document.body.appendChild(host)
    const samples = [...host.querySelectorAll('[hidden]')]
    const hidden = samples.map(el => getComputedStyle(el).display)
    for (const el of samples) {
      el.removeAttribute('hidden')
    }
    const shown = samples.map(el => getComputedStyle(el).display)
    host.remove()
    return { hidden, shown }
  })
  expect(displays).toEqual({
    hidden: ['none', 'none', 'none', 'none', 'none'],
    shown: ['grid', 'flex', 'inline-flex', 'grid', 'table-row'],
  })
})

test('a toast stays up while the pointer rests on it, also for a message that arrives there', async ({
  page,
  reviewUrl,
}) => {
  await page.clock.install()
  await page.goto(reviewUrl)
  await page.locator('#fold-level').selectOption('moderate')
  const box = page.locator('.toast')
  await expect(box).toHaveText('hiding code: moderate')
  await box.hover()
  // The next message replaces this one under the resting pointer, which fires no new pointerenter.
  await page.locator('body').press('f')
  await expect(box).toHaveText('hiding code: aggressive')
  await page.clock.runFor(6000)
  await expect(box).toHaveText('hiding code: aggressive')
  // Once the pointer leaves, it has five seconds.
  await page.mouse.move(0, 400)
  await page.clock.runFor(5001)
  await expect(box).toBeHidden()
  // A click clears it at once.
  await page.locator('body').press('f')
  await expect(box).toHaveText('hiding code: light')
  await box.click()
  await expect(box).toBeHidden()
})

/** Saves the corner notifications show in, as the reader does. */
async function chooseToastCorner(page: Page, corner: string) {
  await page.locator('#settings').click()
  await page.locator('#set-toast-corner').selectOption(corner)
  await page.locator('[data-act="settings-save"]').click()
  await expect(page.locator('#settings-dialog')).toBeHidden()
}

test('notifications show at the top right until the settings dialog moves them, at once and after a reload', async ({
  page,
  chatServer,
}) => {
  const { url } = await chatServer()
  await page.goto(url)
  await page.locator('article.file').first().waitFor()
  const box = page.locator('pr-app > .toast')
  /** The toast's distances from the window's edges, once its entrance is over. */
  const edges = () =>
    box.evaluate(async el => {
      await Promise.all(el.getAnimations().map(a => a.finished))
      const at = el.getBoundingClientRect()
      const { clientWidth, clientHeight } = document.documentElement
      return { top: at.top, right: clientWidth - at.right, bottom: clientHeight - at.bottom, left: at.left }
    })
  const topRight = { top: 8, right: 16 }
  const bottomLeft = { bottom: 32, left: 8 }

  await page.keyboard.press('f')
  await expect(box).toBeVisible()
  expect(await edges()).toMatchObject(topRight)
  // It covers the settings button.
  await box.click()

  await chooseToastCorner(page, 'bottom-left')
  await page.keyboard.press('f')
  await expect(box).toBeVisible()
  expect(await edges()).toMatchObject(bottomLeft)

  await page.reload()
  await page.locator('article.file').first().waitFor()
  await page.keyboard.press('f')
  await expect(box).toBeVisible()
  expect(await edges()).toMatchObject(bottomLeft)

  // A dialog keeps its own at the top right.
  await page.locator('#settings').click()
  await expect(page.locator('#settings-dialog')).toBeVisible()
  await page.evaluate(async () => {
    const { toast } = await import('/static/js/commands.js' as string)
    toast(document.body, 'in the dialog')
  })
  const inDialog = page.locator('#settings-dialog > .toast')
  await expect(inDialog).toHaveText('in the dialog')
  await expect(inDialog).toHaveCSS('top', '8px')
  await expect(inDialog).toHaveCSS('right', '16px')
  await page.keyboard.press('Escape')

  await chooseToastCorner(page, 'top-right')
  await page.keyboard.press('f')
  await expect(box).toBeVisible()
  expect(await edges()).toMatchObject(topRight)
})

test("at the bottom left, a toast keeps off the next file's reviewed checkbox, the code, and AI Chat", async ({
  page,
  chatServer,
}) => {
  const { url } = await chatServer()
  await page.goto(url)
  const files = page.locator('#layer-run-path article.file')
  await files.first().waitFor()
  await chooseToastCorner(page, 'bottom-left')
  // The file header reaches the window's right edge: the side pane is minimized, or floats.
  const minimize = page.locator('#chat-minimize')
  if (await minimize.isVisible()) await minimize.click()
  // Files long enough that the next one's header comes to the top of the window.
  await page.addStyleTag({ content: 'article.file { padding-bottom: 1200px }' })
  await files.first().evaluate(file => {
    window.scrollTo({ top: file.getBoundingClientRect().top + window.scrollY + 60, behavior: 'instant' })
  })
  const box = page.locator('pr-app > .toast')
  // The mouse, not `click()`, which would wait for a toast to get out of its way.
  for (const index of [0, 1]) {
    const spot = (await files.nth(index).locator('.file-h label.chk').boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(files.nth(index).locator('.file-h input')).toBeChecked()
    await expect(box).toHaveText('file marked reviewed')
  }

  // Longer than the rail is wide, and unsaved, since the server refuses it.
  await page.route('**/api/appearance', route =>
    route.fulfill({ status: 400, json: { error: { code: 'SETTINGS_INVALID', message: 'Cannot save' } } })
  )
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.locator('#theme-toggle').click()
  await expect(box).toHaveText('could not save the theme to settings.yml')
  await expect(box).toBeInViewport({ ratio: 1 })
  const at = (await box.boundingBox())!
  const launcher = (await page.locator('.chat-launcher').boundingBox())!
  expect(at.x + at.width).toBeLessThan(launcher.x)
  // AI Chat names the file of a question it could not send, and a file name has no space to wrap at.
  await page.evaluate(async () => {
    const { toast } = await import('/static/js/commands.js' as string)
    toast(
      document.querySelector('pr-app'),
      'Your question in “src/RefillRequestConfirmation.test.tsx” was not sent'
    )
  })
  await expect(box).toContainText('was not sent')
  expect(await box.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  // At this width the rail is a strip over the page, and nothing is beside it to keep off.
  if (page.viewportSize()!.width <= 1000) return
  const main = (await page.locator('main').boundingBox())!
  expect(at.x + at.width).toBeLessThanOrEqual(main.x)
})

test('draws every point whole, with no density switch, without compactPoints', async ({
  page,
  reviewUrl,
}) => {
  // A browser that chose a density before still gets whole points while the setting is off.
  await page.addInitScript(() => localStorage.setItem('pr-review.points-density', 'compact'))
  await page.goto(`${reviewUrl}?skin=github`)
  const layer = page.locator('section.layer[data-layer="run-path"]')
  const card = layer.locator('li.finding[data-fingerprint="fp-1"]')
  await expect(card.locator('.prose')).toBeVisible()
  await expect(card.locator('.tbtns')).toBeVisible()
  // The switch and the toggle are in the page; only the CSS keeps them off it.
  await expect(card.locator('.p-toggle')).toHaveCSS('display', 'none')
  await expect(layer.locator('[data-act="points-density"]')).toHaveCSS('display', 'none')
})

test.describe('with compactPoints', () => {
  test.use({ settings: { compactPoints: true } })

  test('lists each point as one line, opens one from its title, and remembers show details', async ({
    page,
    reviewUrl,
  }) => {
    await page.goto(reviewUrl)
    const card = page.locator('section.layer li.finding[data-fingerprint="fp-1"]')
    await expect(card.locator('.f-title .p-title')).toBeVisible()
    await expect(card.locator('.prose')).toBeHidden()
    await expect(card.locator('.tbtns')).toBeHidden()
    // The point stays whole on its line in the diff.
    await page.locator('#file-src_app_ts').scrollIntoViewIfNeeded()
    await expect(page.locator('tr.ifind[data-fingerprint="fp-1"] .prose')).toBeVisible()
    await card.locator('.p-title').click()
    await expect(card.locator('.prose')).toBeVisible()
    await expect(card.locator('[data-act="point-dismiss"]')).toBeVisible()
    await card.locator('.p-title').click()
    await expect(card.locator('.prose')).toBeHidden()
    // Selecting the title to copy it leaves the point as it was.
    await card.locator('.p-title').dblclick()
    await expect(card.locator('.prose')).toBeHidden()
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    // A point acted on keeps its one-line summary in the compact list.
    await card.locator('.p-title').click()
    await card.locator('[data-act="point-dismiss"]').click()
    await expect(card).toHaveAttribute('data-status', 'dismissed')
    await expect(card.locator('.p-summary')).toBeVisible()
    await expect(card.locator('.prose')).toBeHidden()
    await card.locator('.p-toggle').click()
    await card.locator('[data-act="point-restore"]').click()
    await expect(card).toHaveAttribute('data-status', 'open')
    await expect(card.locator('.prose')).toBeHidden()

    const density = page.locator('section.layer[data-layer="run-path"] [data-act="points-density"]')
    await expect(density).toHaveText('show details', { useInnerText: true })
    await density.click()
    await expect(card.locator('.prose')).toBeVisible()
    await expect(card.locator('.p-toggle')).toBeHidden()
    await expect(density).toHaveText('compact', { useInnerText: true })
    await page.reload()
    await expect(card.locator('.prose')).toBeVisible()
    await expect(density).toHaveText('compact', { useInnerText: true })
  })
})
