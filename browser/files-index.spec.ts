import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures.js'

/** Whether an element's top is on screen. */
async function onScreen(page: Page, el: Locator) {
  const box = await el.boundingBox()
  const height = page.viewportSize()?.height ?? 0
  return box !== null && box.y >= -1 && box.y < height
}

const files = (page: Page) => page.locator('nav.rail .rail-files')
const fileRow = (page: Page, path: string) =>
  page.locator(`nav.rail .rail-files a.fl[href="#file:${path}"]`).locator('xpath=..')

test('the Files index lists the changed files over the same layers, and goes to each file and its parts', async ({
  page,
  reviewUrl,
}, testInfo) => {
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  await expect(page.locator('nav.rail .rail-view [data-view="files"]')).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(files(page)).toBeVisible()
  await expect(page.locator('nav.rail .layers')).toHaveCount(0)
  // The page stays grouped by layer: the Files index only changes the rail.
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await expect(page.locator('#layer-other')).toBeVisible()
  if (testInfo.project.name !== 'mobile') {
    await expect(page.locator('nav.rail .rail-files .dir-row')).toHaveText(['assets/', 'bin/', 'src/'])
  }
  // A file goes to its first card; a mark goes to that layer's part of it, here in Other changes.
  await fileRow(page, 'src/gone.ts').locator('a.fl').click()
  await expect(page).toHaveURL(/#file:src\/gone\.ts$/)
  await expect.poll(() => onScreen(page, page.locator('#file-src_gone_ts'))).toBe(true)
  await fileRow(page, 'src/app.ts').locator('a.mk.other').click()
  await expect(page).toHaveURL(/#file-src_app_ts-other$/)
  await expect(page.locator('#file-src_app_ts-other .file-body')).toBeVisible()
  await expect.poll(() => onScreen(page, page.locator('#file-src_app_ts-other'))).toBe(true)
  // A file with no chunk on the canvas, a binary one here, is listed with nothing to go to.
  await expect(
    page.locator('nav.rail .rail-files span.fl[title="no chunk to show on this canvas"]')
  ).toHaveCount(2)

  // Marking a part reviewed shows on the file's mark, and the file is reviewed once every part
  // in a semantic layer is.
  await page.locator('input[data-reviewed-id="layer:run-path/file:src_app_ts"]').check()
  await expect(fileRow(page, 'src/app.ts')).toHaveClass('file-row is-reviewed')
  await expect(fileRow(page, 'src/app.ts').locator('a.mk').first()).toHaveClass('mk on')

  // Back to the layers: the rail lists them again and marks the one being read.
  await page.locator('nav.rail .rail-view [data-view="layers"]').click()
  await expect(files(page)).toHaveCount(0)
  await expect(page.locator('nav.rail a[aria-current="location"]')).toHaveCount(1)
})

test.describe('one layer at a time', () => {
  test.use({ settings: { layerView: 'one' } })

  test('a file in the Files index shows the layer that holds it', async ({ page, reviewUrl }) => {
    await page.goto(reviewUrl)
    await page.locator('nav.rail .rail-view [data-view="files"]').click()
    await expect(page.locator('#overview')).toBeVisible()
    await expect(page.locator('#layer-other')).toBeHidden()
    await fileRow(page, 'src/new.ts').locator('a.fl').click()
    await expect(page.locator('#layer-other')).toBeVisible()
    await expect(page.locator('#overview')).toBeHidden()
    await expect(page.locator('#file-src_new_ts .file-body')).toBeVisible()
    // The rail stays on the files as the page moves between layers.
    await fileRow(page, 'src/app.ts').locator('a.mk').first().click()
    await expect(page.locator('#layer-run-path')).toBeVisible()
    await expect(page.locator('#layer-other')).toBeHidden()
    await expect(files(page)).toBeVisible()
  })
})

test.describe('reading by attention points', () => {
  test.use({ settings: { readByPoints: true } })

  test('the Files index takes the page out of the points into its layers, and back', async ({
    page,
    reviewUrl,
  }) => {
    await page.goto(reviewUrl)
    await expect(page.locator('[data-lens]')).toHaveCount(1)
    await expect(page.locator('nav.rail .rail-view button')).toHaveText([
      'Attention points',
      'Layers',
      'Files',
    ])
    await page.locator('nav.rail .rail-view [data-view="files"]').click()
    await expect(page.locator('[data-lens]')).toHaveCount(0)
    await expect(files(page)).toBeVisible()
    await expect(page.locator('#layer-other')).toBeVisible()
    // A file's open points show as the level that asks most of the reader.
    await expect(fileRow(page, 'src/app.ts').locator('.lv.decide')).toHaveAttribute(
      'aria-label',
      '2 open attention points'
    )
    await page.locator('nav.rail .rail-view [data-view="points"]').click()
    await expect(page.locator('[data-lens]')).toHaveCount(1)
    await expect(files(page)).toHaveCount(0)
    await expect(page.locator('nav.rail .rail-points')).toBeVisible()
  })

  test('back from the Files index, the points open in the layer being read', async ({
    page,
    reviewUrl,
  }, testInfo) => {
    // On a phone the switch is at the top of the page: reaching it scrolls back to the overview,
    // from which the points open on the stop the URL names.
    test.skip(testInfo.project.name === 'mobile')
    await page.goto(`${reviewUrl}#point-p-1`)
    await expect(page.locator('#layer-run-path')).toHaveAttribute('data-lens', 'point')
    await page.locator('nav.rail .rail-view [data-view="files"]').click()
    // The reader goes on to a file of Other changes: the rail marks no layer as being read.
    await fileRow(page, 'src/gone.ts').locator('a.fl').click()
    await expect.poll(() => onScreen(page, page.locator('#file-src_gone_ts'))).toBe(true)
    await page.locator('nav.rail .rail-view [data-view="points"]').click()
    await expect(page.locator('#layer-other')).toHaveAttribute('data-lens', /.+/)
    await expect(page.locator('#layer-run-path')).toBeHidden()
  })
})

test('on a phone the Files index is a flat list of paths, the folders a path repeats grayed out', async ({
  page,
  reviewUrl,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile')
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  await expect(page.locator('nav.rail .rail-files .dir-row').first()).toBeHidden()
  const app = fileRow(page, 'src/app.ts')
  await expect(app.locator('.fp')).toHaveText('src/app.ts')
  await expect(app.locator('.same')).toHaveText('src/')
  await expect(app.locator('.same')).toBeVisible()
  // The first file of a folder shows its folders in full.
  await expect(fileRow(page, 'src/app.test.ts').locator('.same')).toHaveCount(0)
  await expect(fileRow(page, 'src/app.test.ts').locator('.dirs')).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)
})
