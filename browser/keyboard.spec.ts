import type { Page } from '@playwright/test'
import { syntheticArtifact } from '../src/testing/synthetic.js'
import { expect, test } from './fixtures.js'

/** Where an element's top sits in the viewport, in CSS pixels. */
async function topOf(page: Page, selector: string): Promise<number> {
  return page.locator(selector).evaluate(el => el.getBoundingClientRect().top)
}

test('j and k bring the top of each layer to the top of the screen', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await page.keyboard.press('j')
  await expect(page.locator('#layer-run-path')).toBeFocused()
  // The layer is taller than the screen, so centering it would hide its heading above the fold.
  expect(await topOf(page, '#layer-run-path')).toBeGreaterThanOrEqual(0)
  expect(await topOf(page, '#layer-run-path')).toBeLessThan(80)
  await page.keyboard.press('n')
  await expect(page.locator('#file-src_app_ts')).toBeFocused()
  expect(await topOf(page, '#file-src_app_ts')).toBeGreaterThanOrEqual(0)
  expect(await topOf(page, '#file-src_app_ts')).toBeLessThan(80)
  await page.keyboard.press('k')
  await expect(page.locator('#layer-run-path')).toBeFocused()
  expect(await topOf(page, '#layer-run-path')).toBeLessThan(80)
})

test('after a scroll, the keys step from the card at the top of the screen', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await page.keyboard.press('j')
  await expect(page.locator('#layer-run-path')).toBeFocused()
  // The reader scrolls down to the first file with the wheel, leaving the layer's top behind.
  await page.locator('#file-src_app_ts').evaluate(el => el.scrollIntoView({ block: 'start' }))
  await expect.poll(() => topOf(page, '#layer-run-path')).toBeLessThan(0)
  // n steps from the file on screen, not from the layer the ring was left on.
  await page.keyboard.press('n')
  await expect(page.locator('#file-src_new_name_ts')).toBeFocused()
  // The focused card is on screen, so the next key steps from it.
  await page.keyboard.press('p')
  await expect(page.locator('#file-src_app_ts')).toBeFocused()
  expect(await topOf(page, '#file-src_app_ts')).toBeLessThan(80)
})

/** Presses `keys` and checks that they saved nothing. */
async function expectNoSave(page: Page, keys: string[]): Promise<void> {
  const saves: string[] = []
  page.on('request', request => {
    if (request.method() !== 'GET') saves.push(new URL(request.url()).pathname)
  })
  for (const key of keys) await page.keyboard.press(key)
  // i saves the settings, after anything the keys would save.
  await page.keyboard.press('i')
  await expect.poll(() => saves).toEqual([expect.stringMatching(/\/api\/settings$/)])
}

for (const layerView of ['all', 'one'] as const) {
  test.describe(layerView === 'all' ? 'all the layers at once' : 'one layer at a time', () => {
    test.use({ settings: { layerView } })

    test('d and r act on what is on screen, not on a point scrolled away', async ({ page, reviewUrl }) => {
      // Short enough for the second file to reach the top of the screen.
      await page.setViewportSize({ width: 1440, height: 400 })
      await page.goto(`${reviewUrl}#layer-run-path`)
      const point = page.locator('#point-p-1')
      await expect(point).toBeVisible()
      await page.keyboard.press(']')
      await expect(point).toBeFocused()
      await page.locator('#file-src_new_name_ts').evaluate(el => el.scrollIntoView({ block: 'start' }))
      await expect(point).not.toBeInViewport()
      await expect(page.locator('tr[data-point="p-1"]')).not.toBeInViewport()
      await page.keyboard.press('d')
      await page.keyboard.press('r')
      await expect(page.locator('#file-src_new_name_ts')).toHaveClass(/is-reviewed/)
      await expect(page.locator('#file-src_app_ts')).not.toHaveClass(/is-reviewed/)
      await expect(point).not.toHaveClass(/is-handled/)
    })

    test('d dismisses a point while only its row in the diff shows', async ({ page, reviewUrl }) => {
      await page.setViewportSize({ width: 1440, height: 400 })
      await page.goto(`${reviewUrl}#layer-run-path`)
      const point = page.locator('#point-p-1')
      await expect(point).toBeVisible()
      await page.keyboard.press(']')
      await expect(point).toBeFocused()
      const row = page.locator('tr[data-point="p-1"]')
      await row.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await expect(row).toBeInViewport()
      await expect(point).not.toBeInViewport()
      await page.keyboard.press('d')
      await expect(row).toHaveClass(/is-handled/)
    })

    test('d and r leave alone what the closed Other layer hides', async ({ page, reviewUrl }) => {
      await page.goto(reviewUrl)
      await expect(page.locator('#point-p-1')).toBeAttached()
      await page.keyboard.press(']')
      await page.keyboard.press(']')
      const row = page.locator('#layer-other tr[data-point="p-2"]')
      await expect(row).toBeFocused()
      await page.locator('#layer-other > details > summary').click()
      await expect(row).toBeHidden()
      await expectNoSave(page, ['d', 'r'])
    })
  })
}

test('with a point’s card scrolled off and its row on screen, ] goes to the next card and o opens the file it closed', async ({
  page,
  chatServer,
}) => {
  const artifact = syntheticArtifact()
  artifact.points.push({ ...artifact.points[0]!, id: 'p-4', fingerprint: 'fp-4', line: 5 })
  const { url } = await chatServer({
    setup: async t => {
      t.ctx.fixtureArtifact = artifact
    },
  })
  // Short enough for the page to stay where it is when a file closes, tall enough for the row.
  await page.setViewportSize({ width: 1440, height: 550 })
  await page.goto(url)
  const card = page.locator('#point-p-1')
  const next = page.locator('#point-p-4')
  await expect(next).toBeAttached()
  await page.keyboard.press(']')
  await expect(card).toBeFocused()
  await next.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await expect(page.locator('tr[data-point="p-1"]')).toBeInViewport()
  expect(await card.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(16)
  const body = page.locator('#file-src_app_ts .file-body')
  await page.keyboard.press('o')
  await expect(body).toBeHidden()
  await page.keyboard.press('o')
  await expect(body).toBeVisible()
  await page.keyboard.press(']')
  await expect(next).toBeFocused()
})

test('r marks the file at the top of the screen when nothing was ever in focus', async ({
  page,
  reviewUrl,
}) => {
  await page.setViewportSize({ width: 1440, height: 400 })
  await page.goto(reviewUrl)
  const file = page.locator('#file-src_new_name_ts')
  await expect(file).toBeAttached()
  await file.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await page.keyboard.press('r')
  await expect(file).toHaveClass(/is-reviewed/)
})

test('r and c do nothing right after d hid the point', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await page.keyboard.press(']')
  await page.keyboard.press(']')
  await page.keyboard.press('d')
  await page.locator('[data-act="toggle-handled"]').click()
  for (const key of ['g', 'o', ']']) await page.keyboard.press(key)
  const point = page.locator('#point-p-1')
  await expect(point).toBeFocused()
  const dismissed = page.waitForResponse(/\/dismissed$/)
  await page.keyboard.press('d')
  await dismissed
  await expect(point).toBeHidden()
  await expectNoSave(page, ['r', 'c'])
  await expect(page.locator('.composer-box')).toHaveCount(0)
})

test('d dismisses a point with its top scrolled off the screen', async ({ page, reviewUrl }) => {
  // Short enough to keep the point's row in the diff below the screen.
  await page.setViewportSize({ width: 1440, height: 200 })
  await page.goto(reviewUrl)
  const point = page.locator('#point-p-1')
  await expect(point).toBeAttached()
  await page.keyboard.press(']')
  await expect(point).toBeFocused()
  await point.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top + 30))
  await expect(page.locator('tr[data-point="p-1"]')).not.toBeInViewport()
  await page.keyboard.press('d')
  await expect(point).toHaveClass(/is-handled/)
})

test('in a card o closed, d leaves the point it hides alone, and o opens the card again', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await page.keyboard.press(']')
  await page.keyboard.press(']')
  const row = page.locator('#layer-other tr[data-point="p-2"]')
  await expect(row).toBeFocused()
  await page.keyboard.press('o')
  await expect(row).toBeHidden()
  await page.keyboard.press('d')
  await page.keyboard.press('o')
  await expect(row).toBeVisible()
  await expect(row).not.toHaveClass(/is-handled/)
})

test('[ steps back from the point in focus, also once its layer is closed', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  for (let i = 0; i < 3; i++) await page.keyboard.press(']')
  await expect(page.locator('tr[data-point="p-3"]')).toBeFocused()
  await page.locator('#layer-other > details > summary').click()
  await expect(page.locator('tr[data-point="p-3"]')).toBeHidden()
  await page.keyboard.press('[')
  await expect(page.locator('tr[data-point="p-2"]')).toBeFocused()
})

test('] brings a point of the closed Other layer into view', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await page.keyboard.press(']')
  await page.keyboard.press(']')
  const row = page.locator('#layer-other tr[data-point="p-2"]')
  await expect(row).toBeFocused()
  await expect(row).toBeInViewport()
})
