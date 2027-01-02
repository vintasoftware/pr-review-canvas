import type { Locator, Page } from '@playwright/test'
import { parseUnifiedDiff, toFileEntry } from '../src/git/diff-collector.js'
import type { FakeGit } from '../src/testing/fakes.js'
import { ACCENTED_DIFF, BASE_SHA, HEAD_SHA, syntheticArtifact } from '../src/testing/synthetic.js'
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
    await expect(page.locator('nav.rail .rail-files .dn')).toHaveText(['assets/', 'bin/', 'src/'])
  }
  // A file goes to its first card, which takes the focus and is marked as the file being read; a
  // mark goes to that layer's part of it, here in Other changes.
  await fileRow(page, 'src/app.ts').locator('a.fl').click()
  await expect(page).toHaveURL(/#file:src\/app\.ts$/)
  await expect(page.locator('#file-src_app_ts')).toBeFocused()
  await expect(page.locator('nav.rail .rail-files .mk[aria-current]')).toHaveAttribute(
    'href',
    '#file-src_app_ts'
  )
  await expect(page.locator('nav.rail .rail-files .fl[aria-current]')).toHaveAttribute(
    'href',
    '#file:src/app.ts'
  )
  // The skin marks the row, in both GitHub skins; the current mark keeps its ring, with no bar.
  for (const skin of ['github', 'olive']) {
    await page.evaluate(s => (document.documentElement.dataset['skin'] = s), skin)
    const ringed = page.locator('nav.rail .rail-files .mk[aria-current]')
    await expect(ringed).toHaveCSS('box-shadow', 'none')
    await expect(ringed).toHaveCSS('background-image', /^radial-gradient/)
  }
  await fileRow(page, 'src/gone.ts').locator('a.fl').click()
  await expect(page).toHaveURL(/#file:src\/gone\.ts$/)
  await expect.poll(() => onScreen(page, page.locator('#file-src_gone_ts'))).toBe(true)
  // A mark lands on its part as a file link does, from the keyboard too.
  await fileRow(page, 'src/app.ts').locator('a.mk.other').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#file-src_app_ts-other$/)
  await expect(page.locator('#file-src_app_ts-other')).toBeFocused()
  await expect(page.locator('#file-src_app_ts-other')).toHaveClass(/is-target/)
  await expect(page.locator('#file-src_app_ts-other .file-body')).toBeVisible()
  await expect.poll(() => onScreen(page, page.locator('#file-src_app_ts-other'))).toBe(true)
  await expect(page.locator('nav.rail .rail-files .mk[aria-current]')).toHaveAttribute(
    'href',
    '#file-src_app_ts-other'
  )
  // A file with no chunk on the canvas, a binary one here, is listed with nothing to go to.
  await expect(
    page.locator('nav.rail .rail-files span.fl .fp[title$=": no chunk to show on this canvas"]')
  ).toHaveCount(2)

  // Marking a part reviewed shows on the file's mark, and the file is reviewed once every part
  // in a semantic layer is.
  await page.locator('#file-src_app_ts input[data-reviewed]').check()
  await expect(fileRow(page, 'src/app.ts')).toHaveClass('file-row is-reviewed')
  await expect(fileRow(page, 'src/app.ts').locator('a.mk').first()).toHaveClass('mk on')
  // A part in Other changes marked reviewed is filled too, as its name says.
  await page.locator('#file-src_app_ts-other input[data-reviewed]').check()
  const other = fileRow(page, 'src/app.ts').locator('a.mk.other')
  await expect(other).toHaveAttribute('aria-label', 'src/app.ts, Other changes, ignored, reviewed')
  await expect(other).toHaveCSS('background-image', /^radial-gradient\(circle, rgb\(/)

  // Back to the layers: the rail lists them again and marks the one being read.
  await page.locator('nav.rail .rail-view [data-view="layers"]').click()
  await expect(files(page)).toHaveCount(0)
  await expect(page.locator('nav.rail a[aria-current="location"]')).toHaveCount(1)
})

test('a file whose name git quotes has its real name in the list, the card, an address and its mark', async ({
  page,
  chatServer,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop')
  const name = 'gestão 100%/relatório.md'
  const quoted = 'gest\\303\\243o 100%/relat\\303\\263rio.md'
  const { url, ctx } = await chatServer({
    setup: async t => {
      const diff = ACCENTED_DIFF.replaceAll('docs/relat\\303\\263rio.md', quoted)
      ;(t.ctx.git as FakeGit).options.diffs![`${BASE_SHA}..${HEAD_SHA}`] += diff
      const artifact = syntheticArtifact()
      const [entry] = parseUnifiedDiff(diff).map(toFileEntry)
      artifact.files.push(entry!)
      const hunks = entry!.hunks.map(h => h.id)
      artifact.layers[0]!.files.unshift({ path: entry!.path, hunks, isTest: false, annotations: [] })
      t.ctx.fixtureArtifact = artifact
    },
  })
  await page.goto(`${url}#line:${name}:1`)
  const card = page.locator('#layer-run-path article.file').first()
  await expect(card.locator('h3')).toHaveText(name)
  await expect(card.locator('tr.is-target')).toBeInViewport()
  await card.locator('input[data-reviewed]').check()
  await expect(card).toHaveClass(/is-reviewed/)
  await page.reload()
  await expect(card).toHaveClass(/is-reviewed/)
  expect(Object.keys((await ctx.state.read(42)).reviewed)).toEqual([`${name}:modified#1`])
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  await expect(fileRow(page, name)).toHaveClass('file-row is-reviewed')
})

test('a folder in the Files index folds its files, and stays folded as the review and the rail go on', async ({
  page,
  reviewUrl,
}, testInfo) => {
  // A phone lists the files without their folders.
  test.skip(testInfo.project.name === 'mobile')
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  const src = page.locator('nav.rail .rail-files button[data-dir="src/"]')
  await expect(src).toHaveAttribute('aria-expanded', 'true')
  await expect(fileRow(page, 'src/app.ts')).toBeVisible()
  await fileRow(page, 'src/app.ts').locator('a.fl').click()
  await expect(src).toHaveCSS('box-shadow', 'none')
  await src.click()
  await expect(src).toHaveAttribute('aria-expanded', 'false')
  await expect(fileRow(page, 'src/app.ts')).toBeHidden()
  await expect(fileRow(page, 'src/new.ts')).toBeHidden()
  // The folded folder holds the file being read, so it is marked in its place.
  await expect(src).toHaveCSS('box-shadow', /inset/)
  // A mark of progress draws the rail again; the folder stays folded, and keeps the keyboard.
  await src.focus()
  await page.locator('#file-src_app_ts input[data-reviewed]').check()
  // Once it is saved, the focus goes on to the next file, which would take the Enter key below.
  await expect(page.locator('#file-src_new_name_ts')).toBeFocused()
  await expect(src).toHaveAttribute('aria-expanded', 'false')
  await expect(fileRow(page, 'src/app.ts')).toBeHidden()
  await src.focus()
  await page.keyboard.press('Enter')
  await expect(src).toHaveAttribute('aria-expanded', 'true')
  await expect(src).toBeFocused()
  await expect(fileRow(page, 'src/app.ts')).toBeVisible()
  // A folder stays folded through a switch to the layers and back.
  await src.click()
  await page.locator('nav.rail .rail-view [data-view="layers"]').click()
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  await expect(src).toHaveAttribute('aria-expanded', 'false')
  // A screen made narrow lists every path without its folders, folded or not.
  await page.setViewportSize({ width: 800, height: 900 })
  await expect(fileRow(page, 'src/app.ts')).toBeVisible()
  await expect(page.locator('nav.rail .rail-files .dn:visible')).toHaveCount(0)
})

test('the keys walk the Files index as a tree, and then act on the file they opened', async ({
  page,
  reviewUrl,
}, testInfo) => {
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  const at = (href: string) => page.locator(`nav.rail .rail-files a[href="${href}"]`)
  await at('#file:src/app.test.ts').focus()
  await page.keyboard.press('ArrowDown')
  await expect(at('#file:src/app.ts')).toBeFocused()
  // Tab goes from a file to its other part's mark: the first mark goes where the file does.
  await page.keyboard.press('Tab')
  await expect(at('#file-src_app_ts-other')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(at('#file:src/app.ts')).toBeFocused()
  await page.keyboard.press('End')
  await expect(at('#file:src/new.ts')).toBeFocused()
  // A phone lists the files without their folders.
  if (testInfo.project.name !== 'mobile') {
    const src = page.locator('nav.rail .rail-files button[data-dir="src/"]')
    await page.keyboard.press('ArrowLeft')
    await expect(src).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(src).toHaveAttribute('aria-expanded', 'false')
    await expect(fileRow(page, 'src/app.ts')).toBeHidden()
    await page.keyboard.press('ArrowRight')
    await expect(fileRow(page, 'src/app.ts')).toBeVisible()
  }
  // The card a link lands on has the ring, whole on screen, and the keys act on it.
  await at('#file:src/new-name.ts').focus()
  await page.keyboard.press('Enter')
  const card = page.locator('#file-src_new_name_ts')
  await expect(card).toHaveClass(/is-focused/)
  expect((await card.boundingBox())?.y).toBeGreaterThanOrEqual(4)
  await page.keyboard.press('o')
  await expect(card.locator('.file-body')).toBeHidden()
})

test('r and R act on what a click in the rail opened, not on what the keys left behind', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  await expect(page.locator('#layer-run-path')).toBeVisible()
  await page.keyboard.press('n')
  await expect(page.locator('#file-src_app_ts')).toHaveClass(/is-focused/)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  await fileRow(page, 'src/new-name.ts').locator('a.fl').click()
  // A click shows no ring, and takes the old one away.
  await expect(page.locator('.is-focused')).toHaveCount(0)
  await page.keyboard.press('r')
  await expect(page.locator('#file-src_new_name_ts')).toHaveClass(/is-reviewed/)
  await expect(page.locator('#file-src_app_ts')).not.toHaveClass(/is-reviewed/)
  await page.locator('nav.rail .rail-view [data-view="layers"]').click()
  const layer = page.locator('#layer-run-path')
  await page.locator('nav.rail a[href="#layer-run-path"]').click()
  await page.keyboard.press('R')
  await expect(layer).toHaveClass(/is-reviewed/)
  // Back to it from another layer, the keys act on it again.
  await page.locator('nav.rail a[href="#layer-other"]').click()
  await expect(page).toHaveURL(/#layer-other$/)
  await page.goBack()
  await expect(page).toHaveURL(/#layer-run-path$/)
  await page.keyboard.press('R')
  await expect(layer).not.toHaveClass(/is-reviewed/)
})

test('a row of the Files index is one target, with marks large enough for a finger', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  for (const mark of await files(page).locator('.mk').all()) {
    const box = await mark.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(24)
    expect(box?.height).toBeGreaterThanOrEqual(24)
  }
  // The pointer at the row's start, in the indent, is on the link, and the whole row shows it.
  const row = fileRow(page, 'src/new-name.ts')
  await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await row.hover({ position: { x: 2, y: 12 } })
  await expect(row).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.mouse.down()
  await page.mouse.up()
  await expect(page).toHaveURL(/#file:src\/new-name\.ts$/)
})

test('the rail scrolls to the folded folder that holds the file being read', async ({
  page,
  reviewUrl,
}, testInfo) => {
  test.skip(testInfo.project.name === 'mobile')
  // Short enough that the rail scrolls.
  await page.setViewportSize({ width: 1100, height: 180 })
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  const src = page.locator('nav.rail .rail-files button[data-dir="src/"]')
  await src.click()
  await page.locator('nav.rail').evaluate(rail => (rail.scrollTop = 0))
  await page.locator('#file-src_app_ts').evaluate(card => card.scrollIntoView())
  await expect(src).toBeInViewport({ ratio: 1 })
})

test('the settings keep the Files index through a new layer view, and leave it for the points', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  const save = async () => {
    await page.locator('[data-act="settings-save"]').click()
    await expect(page.locator('#settings-dialog')).toBeHidden()
  }
  await page.locator('#settings').click()
  await page.locator('#set-layer-view').selectOption('one')
  await save()
  await expect(page.locator('#layer-other')).toBeHidden()
  await expect(files(page)).toBeVisible()
  await page.locator('#settings').click()
  await page.locator('#set-read-by-points').check()
  await save()
  await expect(page.locator('nav.rail .rail-points')).toBeVisible()
  await expect(files(page)).toHaveCount(0)
  // Turned off again, the rail lists the layers: the files were left behind.
  await page.locator('#settings').click()
  await page.locator('#set-read-by-points').uncheck()
  await save()
  await expect(page.locator('nav.rail .layers')).toHaveCount(1)
  await expect(files(page)).toHaveCount(0)
})

test('a file name too long for its row is cut in the middle, its ending kept', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  // Squeeze the rows, as a long name in the rail would be.
  await page.addStyleTag({ content: '.tree .rail-files .fl { max-width: 70px; padding-left: 0 }' })
  const cut = await fileRow(page, 'src/app.test.ts').evaluate(li => {
    const row = li.querySelector('.fl')?.getBoundingClientRect()
    const head = li.querySelector('.bh')
    const tail = li.querySelector('.bt')
    return {
      headCut: head !== null && head.scrollWidth > head.clientWidth,
      tailShown: tail !== null && row !== undefined && tail.getBoundingClientRect().right <= row.right + 0.5,
      tail: tail?.textContent,
      read: li.querySelector('.fl')?.textContent,
    }
  })
  expect(cut).toEqual({ headCut: true, tailShown: true, tail: '.test.ts', read: 'modified src/app.test.ts' })
})

test('a file deep in its folders keeps its name off its marks', async ({ page, reviewUrl }, testInfo) => {
  // A phone lists the files without their folders' indent.
  test.skip(testInfo.project.name === 'mobile')
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  // Indented as deep as leaves the name no room, even for its ending.
  const hit = await fileRow(page, 'src/app.test.ts').evaluate(li => {
    li.style.setProperty('--depth', '14')
    const link = li.querySelector('.fl')?.getBoundingClientRect()
    const tail = li.querySelector('.bt')?.getBoundingClientRect()
    const marks = li.querySelector<HTMLElement>('.marks')
    if (link === undefined || tail === undefined || marks === null) return null
    // Under the marks is the row, not the name run over it.
    marks.style.visibility = 'hidden'
    return document.elementFromPoint(link.right + 3, tail.top + tail.height / 2) === li
  })
  expect(hit).toBe(true)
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
    // Back from another layer's file, the keys act on this one.
    await fileRow(page, 'src/gone.ts').locator('a.mk').click()
    await expect(page.locator('#layer-other')).toBeVisible()
    await page.goBack()
    await expect(page.locator('#layer-run-path')).toBeVisible()
    // On a phone the reader left from the rail, over the text, and is back there.
    await page.locator('#file-src_app_ts').scrollIntoViewIfNeeded()
    await page.keyboard.press('r')
    await expect(page.locator('#file-src_app_ts')).toHaveClass(/is-reviewed/)
  })
})

test.describe('reading by attention points', () => {
  test.use({ settings: { readByPoints: true } })

  test('the Files index takes the page out of the points into its layers, and back', async ({
    page,
    reviewUrl,
  }, testInfo) => {
    await page.goto(reviewUrl)
    await expect(page.locator('[data-lens]')).toHaveCount(1)
    await expect(page.locator('nav.rail .rail-view button')).toHaveText([
      'Attention points',
      'Layers',
      'Files',
    ])
    if (testInfo.project.name !== 'mobile') {
      // The three labels nearly fill the rail: none runs past its edge, even in a wider font.
      await page.addStyleTag({ content: '.rail-view button { font-size: 15px }' })
      const rail = await page.locator('nav.rail').boundingBox()
      for (const button of await page.locator('nav.rail .rail-view button').all()) {
        const box = await button.boundingBox()
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((rail?.x ?? 0) + (rail?.width ?? 0))
      }
      await page.addStyleTag({ content: '.rail-view button { font-size: 12px }' })
    }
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

  test('on a phone, a switch between lists brings the item being read into the strip', async ({
    page,
    reviewUrl,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile')
    // Narrow enough that the strip of chips scrolls sideways.
    await page.setViewportSize({ width: 360, height: 800 })
    await page.goto(reviewUrl)
    const strip = page.locator('nav.rail .tree')
    const inStrip = async () => {
      const box = await strip.boundingBox()
      const chip = await page.locator('nav.rail a[aria-current]').boundingBox()
      return (
        box !== null && chip !== null && chip.x >= box.x - 1 && chip.x + chip.width <= box.x + box.width + 1
      )
    }
    // The last stop is the last layer's, far along the strip; every layer is a stop too.
    await page.locator('nav.rail .rail-points li.pt-layer a').last().click()
    await expect.poll(inStrip).toBe(true)
    await page.locator('nav.rail .rail-view [data-view="layers"]').click()
    await expect.poll(inStrip).toBe(true)
    // No switch back: the layers leave the switch above the screen, and reaching it marks the
    // overview, which moves the strip on its own, under a click in flight (issue #211).
  })

  test('Back from a point to a file no stop shows leaves the point for the file', async ({
    page,
    reviewUrl,
  }) => {
    await page.goto(reviewUrl)
    await page.locator('nav.rail .rail-view [data-view="files"]').click()
    await fileRow(page, 'src/new.ts').locator('a.mk').click()
    await fileRow(page, 'src/app.test.ts').locator('a.mk').click()
    await page.locator('nav.rail .rail-view [data-view="points"]').click()
    await page.keyboard.press(']')
    await expect(page.locator('[data-point].is-focused')).toHaveCount(1)
    await page.evaluate(() => history.go(-2))
    await expect(page).toHaveURL(/#file-src_new_ts$/)
    await expect(page.locator('[data-lens]')).toHaveCount(0)
    // On a phone the reader left from the rail, over the text, and is back there.
    await page.locator('#file-src_new_ts').scrollIntoViewIfNeeded()
    // The file is what the keys act on, not the point whose stop is gone.
    await page.keyboard.press('d')
    await page.keyboard.press('r')
    await expect(page.locator('#file-src_new_ts')).toHaveClass(/is-reviewed/)
    await expect(page.locator('[data-point].is-handled')).toHaveCount(0)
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

test('on a phone the Files index is a short list of paths, one per line, the folders a path repeats grayed out', async ({
  page,
  reviewUrl,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile')
  await page.goto(reviewUrl)
  await page.locator('nav.rail .rail-view [data-view="files"]').click()
  await expect(page.locator('nav.rail .rail-files .dn').first()).toBeHidden()
  const app = fileRow(page, 'src/app.ts')
  await expect(app.locator('.fp')).toHaveText('src/app.ts')
  await expect(app.locator('.same')).toHaveText('src/')
  await expect(app.locator('.same')).toBeVisible()
  // The first file of a folder shows its folders in full.
  await expect(fileRow(page, 'src/app.test.ts').locator('.same')).toHaveCount(0)
  await expect(fileRow(page, 'src/app.test.ts').locator('.dirs')).toBeVisible()
  // One path per line, each on a single line, under the strip, in a list kept short that scrolls
  // on its own.
  const first = await fileRow(page, 'src/app.test.ts').boundingBox()
  const next = await app.boundingBox()
  expect(next?.x).toBe(first?.x)
  expect(next?.y).toBeGreaterThan(first?.y ?? Infinity)
  expect(next?.height).toBeLessThan(30)
  const list = await files(page).evaluate(el => [getComputedStyle(el).overflowY, el.clientHeight])
  expect(list[0]).toBe('auto')
  expect(list[1]).toBeLessThanOrEqual((page.viewportSize()?.height ?? 0) * 0.4 + 1)
})
