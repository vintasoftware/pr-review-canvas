import { expect, test } from './fixtures.js'

test.beforeEach(async ({ page }, testInfo) => {
  // Every test in this file sets its own explicit viewport(s) before navigation.
  test.skip(testInfo.project.name !== 'desktop', 'each test sets its own viewport')
  await page.route('**/api/prs/42', async route => {
    const response = await route.fetch()
    const bundle = await response.json()
    bundle.chat.enabled = true
    await route.fulfill({ response, json: bundle })
  })
  await page.route('**/api/prs/42/chat/threads', route =>
    route.fulfill({ json: { threads: [], activeThread: null } })
  )
})

test('floats on smaller screens and preserves drafts across minimizing and resizing', async ({
  page,
  reviewUrl,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto(reviewUrl)
  const launcher = page.getByRole('button', { name: 'AI Chat', exact: true })
  const dialog = page.locator('#chat-dialog')
  await expect(page.locator('.chat')).toBeHidden()
  await launcher.click()
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveCSS('position', 'fixed')
  expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(false)
  const bounds = await dialog.boundingBox()
  expect(bounds!.x + bounds!.width).toBe(1080)
  expect(bounds!.y + bounds!.height).toBe(780)
  await page.locator('#msg').fill('Keep my draft')
  await page.getByRole('button', { name: 'Minimize AI Chat' }).click()
  await expect(dialog).toBeHidden()
  await expect(launcher).toBeFocused()
  await launcher.click()
  await expect(page.locator('#msg')).toHaveValue('Keep my draft')
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.layout > .chat')).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(launcher).toBeHidden()
  await expect(page.locator('#msg')).toHaveValue('Keep my draft')
  await page.setViewportSize({ width: 390, height: 700 })
  await expect(dialog).toBeVisible()
  expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true)
  await expect(page.locator('#msg')).toHaveValue('Keep my draft')
})

test('opens a mobile modal with focus containment and Escape to minimize', async ({ page, reviewUrl }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.goto(reviewUrl)
  const launcher = page.getByRole('button', { name: 'AI Chat', exact: true })
  await launcher.click()
  const dialog = page.locator('#chat-dialog')
  expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true)
  await expect(page.locator('#msg')).toBeFocused()
  await page.locator('#chat-send').focus()
  await page.keyboard.press('Tab')
  expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true)
  const bounds = await dialog.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(700)
  await page.locator('#msg').fill('Mobile draft')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(launcher).toBeFocused()
  await launcher.click()
  await expect(page.locator('#msg')).toHaveValue('Mobile draft')
  await page.getByRole('button', { name: 'Minimize AI Chat' }).click()
  await expect(dialog).toBeHidden()
})

test('minimizes the docked chat on a wide screen and remembers it', async ({ page, reviewUrl }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(reviewUrl)
  const launcher = page.getByRole('button', { name: 'AI Chat', exact: true })
  const pane = page.locator('.layout > .chat')
  const layout = page.locator('.layout')
  await expect(pane).toBeVisible()
  await expect(launcher).toBeHidden()
  await page.locator('#msg').fill('Wide draft')

  await page.getByRole('button', { name: 'Minimize AI Chat' }).click()
  await expect(pane).toBeHidden()
  await expect(page.locator('#chat-dialog')).toBeHidden()
  await expect(layout).toHaveClass(/no-chat/)
  await expect(launcher).toBeVisible()
  await expect(launcher).toBeFocused()
  await launcher.click()
  await expect(pane).toBeVisible()
  await expect(layout).not.toHaveClass(/no-chat/)
  await expect(page.locator('#msg')).toHaveValue('Wide draft')

  // The canvas keeps the extra width across a reload.
  await page.getByRole('button', { name: 'Minimize AI Chat' }).click()
  await page.reload()
  await expect(page.locator('.layout > .chat')).toBeHidden()
  await expect(layout).toHaveClass(/no-chat/)
  await expect(launcher).toBeVisible()
  await launcher.click()
  await expect(page.locator('.layout > .chat')).toBeVisible()
  await expect(page.locator('#msg')).toBeFocused()
})

test.describe('with chatStartMinimized', () => {
  test.use({ settings: { chatStartMinimized: true } })

  test('starts the docked chat minimized on every load, even after the reader opened it', async ({
    page,
    reviewUrl,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto(reviewUrl)
    const launcher = page.getByRole('button', { name: 'AI Chat', exact: true })
    const pane = page.locator('.layout > .chat')
    const layout = page.locator('.layout')
    await expect(pane).toBeHidden()
    await expect(layout).toHaveClass(/no-chat/)
    await launcher.click()
    await expect(pane).toBeVisible()
    await expect(layout).not.toHaveClass(/no-chat/)

    await page.reload()
    await expect(pane).toBeHidden()
    await expect(layout).toHaveClass(/no-chat/)
    await expect(launcher).toBeVisible()
  })
})

test('leaves the canvas scrolled where it was across minimize and restore', async ({ page, reviewUrl }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(reviewUrl)
  const launcher = page.getByRole('button', { name: 'AI Chat', exact: true })
  const minimize = page.getByRole('button', { name: 'Minimize AI Chat' })
  await minimize.click()
  await launcher.click()
  await expect(page.locator('#msg')).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.evaluate(() => window.scrollTo(0, 600))
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled).toBeGreaterThan(0)
  await minimize.click()
  await launcher.click()
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
})

test('keeps the quick-question menu inside the window with the chat minimized', async ({
  page,
  reviewUrl,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(reviewUrl)
  await page.getByRole('button', { name: 'Minimize AI Chat' }).click()
  // With the chat gone the layer command sits near the right edge, where the menu used to spill.
  await page.getByRole('button', { name: 'Ask about this layer' }).hover()
  const menu = page.locator('#qq-menu')
  await expect(menu).toBeVisible()
  const box = (await menu.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(1600)
})
