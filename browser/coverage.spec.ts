import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures.js'

/**
 * The card of src/app.ts in the first layer. The fixture's coverage marks its added lines 2, 4
 * and 12; line 2 is an import the card folds away, and line 12 is in the other layer.
 */
async function appFile(page: Page): Promise<Locator> {
  const file = page.locator('article.file[data-path="src/app.ts"]').first()
  await file.scrollIntoViewIfNeeded()
  // Attached rather than visible: the dots may be switched off.
  await file.locator('#L-src_app_ts-new-4 .cov').waitFor({ state: 'attached' })
  return file
}

/** Runs the pill's switch and waits for its save, so a reload does not overtake it. */
async function saved(page: Page, act: () => Promise<void>) {
  const put = page.waitForResponse(
    response =>
      new URL(response.url()).pathname.endsWith('/api/settings') && response.request().method() === 'PUT'
  )
  await act()
  expect((await put).ok()).toBe(true)
}

test('marks only the gaps in the coverage by default', async ({ page, coverageUrl }) => {
  await page.goto(coverageUrl)
  const file = await appFile(page)
  await file.locator('tr.more.fold [data-act="show-fold"]').first().click()
  // Line 4 ran in part, so it is marked; line 2 is covered, so its dot and phrase stay hidden.
  await expect(file.locator('#L-src_app_ts-new-4 .cov')).toBeVisible()
  await expect(file.locator('#L-src_app_ts-new-2 .cov')).toBeHidden()
  await expect(file.locator('#L-src_app_ts-new-2 .cov-sr')).toBeHidden()
})

test.describe('with covered lines marked too', () => {
  test.use({ settings: { showCoveredLines: true } })

  test('marks the added lines tests ran, lists those tests, and hides the dots on request', async ({
    page,
    coverageUrl,
  }) => {
    await page.goto(coverageUrl)
    const file = await appFile(page)
    const dot = (line: number) => file.locator(`#L-src_app_ts-new-${line} .cov`)

    await expect(dot(4)).toHaveClass(/cov-p/)
    await expect(dot(4)).toHaveAttribute('title', /^Partly covered/)
    // The folded import line carries its dot too.
    await file.locator('tr.more.fold [data-act="show-fold"]').first().click()
    await expect(dot(2)).toBeVisible()
    await expect(dot(2)).toHaveClass(/cov-c/)
    await expect(dot(2)).toHaveAttribute('title', 'Covered by 2 tests: ran 3 times')
    // The dot sits at the right of the code, clear of the line number, and a screen reader hears
    // the state after the number.
    await expect(file.locator('#L-src_app_ts-new-2 td.code .cov')).toHaveCount(1)
    await expect(file.locator('#L-src_app_ts-new-2 td.ln').nth(1)).toContainText('2')
    await expect(file.locator('#L-src_app_ts-new-2 .cov-sr')).toContainText('covered by 2 tests')
    await page.screenshot({ path: test.info().outputPath('coverage-dots.png') })
    // A line longer than the card scrolls sideways, and its dot stays at the right of what shows.
    await file.locator('#L-src_app_ts-new-4 td.code').evaluate(cell => cell.append(` // ${'x'.repeat(400)}`))
    const shown = await file.locator('.diff-wrap').first().boundingBox()
    const at = await dot(4).boundingBox()
    expect(at !== null && shown !== null && at.x + at.width <= shown.x + shown.width).toBe(true)

    // A dot whose line has test names opens them; Escape closes the list.
    const popover = page.locator('#coverage-popover')
    await dot(2).click()
    await expect(popover).toBeVisible()
    await expect(popover.locator('.cov-pop-tests')).toContainText('tests/app.test.ts::runs b')
    await page.screenshot({ path: test.info().outputPath('coverage-popover.png') })
    await page.keyboard.press('Escape')
    await expect(popover).toBeHidden()

    // The header pill counts the lines, and switches the dots off and on, keeping the choice.
    const pill = page.locator('.cov-pill')
    await expect(pill).toHaveText('coverage 2/3')
    await saved(page, () => pill.click())
    await expect(pill).toHaveAttribute('aria-pressed', 'false')
    await expect(dot(2)).toBeHidden()
    await expect(file.locator('#L-src_app_ts-new-2 .cov-sr')).toBeHidden()
    await page.reload()
    await expect(page.locator('.cov-pill')).toHaveAttribute('aria-pressed', 'false')
    await appFile(page)
    await expect(dot(4)).toBeHidden()
    await saved(page, () => page.locator('.cov-pill').click())
    await expect(dot(4)).toBeVisible()
  })
})
