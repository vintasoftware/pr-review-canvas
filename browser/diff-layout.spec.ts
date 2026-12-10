import { expect, test } from './fixtures.js'

test('a short hunk under a long one spans the width the reader scrolls through', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  const file = page.locator('article.file[data-path="src/app.ts"]').first()
  await file.scrollIntoViewIfNeeded()
  await file.locator('table.diff td.code').first().waitFor()
  const widths = await file
    .locator('.diff-wrap')
    .first()
    .evaluate(wrap => {
      // A second hunk, then one line in the first long enough to scroll.
      const first = wrap.querySelector('table.diff')
      if (first !== null) wrap.append(first.cloneNode(true))
      const code = [...wrap.querySelectorAll('td.code')].find(c => c.getBoundingClientRect().width > 0)
      if (code) code.textContent = `${code.textContent} ${'x'.repeat(300)}`
      return {
        scroll: wrap.scrollWidth,
        client: wrap.clientWidth,
        tables: [...wrap.querySelectorAll('table.diff')].map(t =>
          Math.round(t.getBoundingClientRect().width)
        ),
      }
    })
  expect(widths.scroll).toBeGreaterThan(widths.client)
  expect(new Set(widths.tables).size).toBe(1)
  expect(widths.tables[0]).toBeGreaterThanOrEqual(widths.scroll - 1)
})

test('a long point body wraps at the card and does not scroll a diff with no long line', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  const file = page.locator('article.file[data-path="src/app.ts"]').first()
  await file.scrollIntoViewIfNeeded()
  await file.locator('tr.ifind').first().waitFor()
  const widths = await file
    .locator('.diff-wrap')
    .first()
    .evaluate(wrap => {
      wrap
        .querySelector('tr.ifind .f-title')
        ?.insertAdjacentHTML('afterend', `<p>${'a point body that goes on and on '.repeat(60)}</p>`)
      const card = wrap.querySelector('tr.ifind .x-in')
      const withCard = wrap.scrollWidth
      // The same diff without its wide rows: only code lines may set the scroll width.
      const wide = [...wrap.querySelectorAll('tr')].filter(r => r.querySelector('.x-in') !== null)
      for (const r of wide) r.hidden = true
      const codeOnly = wrap.scrollWidth
      for (const r of wide) r.hidden = false
      return { withCard, codeOnly, client: wrap.clientWidth, card: card?.getBoundingClientRect().width ?? 0 }
    })
  expect(widths.withCard).toBe(widths.codeOnly)
  expect(Math.abs(widths.card - widths.client)).toBeLessThanOrEqual(1)
})

test('under a long line, a point in a short hunk stays at the card width and in view', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  const file = page.locator('article.file[data-path="src/app.ts"]').first()
  await file.scrollIntoViewIfNeeded()
  await file.locator('tr.ifind').first().waitFor()
  const wrap = file.locator('.diff-wrap').first()
  const before = await wrap.evaluate(el => {
    // A second hunk with a line long enough to scroll; the point stays in the short first one.
    const first = el.querySelector('table.diff')
    if (first === null) return null
    const second = first.cloneNode(true) as HTMLTableElement
    for (const r of second.querySelectorAll('tr:has(.x-in)')) r.remove()
    el.append(second)
    const code = [...second.querySelectorAll('tr.add td.code')].find(c => c.getBoundingClientRect().width > 0)
    if (code) code.textContent = `${code.textContent} ${'x'.repeat(300)}`
    return { scroll: el.scrollWidth, client: el.clientWidth }
  })
  expect(before).not.toBeNull()
  expect(before!.scroll).toBeGreaterThan(before!.client * 2)
  await wrap.evaluate(el => {
    el.scrollLeft = el.scrollWidth
  })
  const [card, box] = await Promise.all([
    file.locator('tr.ifind .x-in').first().boundingBox(),
    wrap.boundingBox(),
  ])
  expect(Math.abs(card!.width - before!.client)).toBeLessThanOrEqual(1)
  expect(Math.abs(card!.x - box!.x)).toBeLessThanOrEqual(1)
  await expect(file.locator('tr.ifind [data-act="point-dismiss"]').first()).toBeInViewport()
})

for (const diffLayout of ['unified', 'split'] as const) {
  test.describe(`a copy of ${diffLayout} diff lines`, () => {
    test.use({ settings: { diffLayout } })

    test('carries the code alone: no +/- markers, line numbers, or comment buttons', async ({
      page,
      context,
      reviewUrl,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'one window is enough')
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.setViewportSize({ width: 1920, height: 1000 })
      await page.goto(reviewUrl)
      const file = page.locator('article.file[data-path="src/app.ts"]').first()
      await file.scrollIntoViewIfNeeded()
      // From a context line over the changed line after it: deleted and added, or its new side.
      const cell = (id: string) => file.locator(`${id} td.code`).last()
      const from = (await cell('#L-src_app_ts-new-3').boundingBox())!
      const to = (await cell('#L-src_app_ts-new-4').boundingBox())!
      await page.mouse.move(from.x + 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(to.x + to.width - 4, to.y + to.height / 2, { steps: 5 })
      await page.mouse.up()
      await page.keyboard.press('ControlOrMeta+C')
      const copied = await page.evaluate(() => navigator.clipboard.readText())
      // The markers are still on screen, drawn before the code.
      const drawn = (id: string) => cell(id).evaluate(c => getComputedStyle(c, '::before').content)
      expect(await drawn('#L-src_app_ts-new-3')).toBe('" "')
      expect(await drawn('#L-src_app_ts-new-4')).toBe('"+"')
      // As on GitHub, a gap of most of a character follows the marker before the code.
      const gap = await cell('#L-src_app_ts-new-4').evaluate(c => {
        const marker = getComputedStyle(c, '::before')
        const code = parseFloat(getComputedStyle(c).paddingLeft)
        return code - parseFloat(marker.left) - parseFloat(marker.width)
      })
      expect(gap).toBeGreaterThan(6)
      expect(copied).toBe(
        diffLayout === 'unified'
          ? 'export function run() {\n  return a()\n  return a() + b()'
          : 'export function run() {\n  return a() + b()'
      )
    })

    test('keeps blank diff lines while skipping split placeholder cells', async ({
      page,
      context,
      reviewUrl,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'one window is enough')
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.setViewportSize({ width: 1920, height: 1000 })
      const patch = [
        '@@ -1,7 +1,6 @@',
        ' export function run() {',
        ' ',
        '-  const old = 1',
        '-  const gone = 2',
        '-  const extra = 3',
        '+  const next = 2',
        '+',
        ' }',
        ' export const keep = 1',
      ].join('\n')
      await page.route('**/api/prs/42/patches', async route => {
        const response = await route.fetch()
        const body = (await response.json()) as { headSha: string; patches: Record<string, string> }
        body.patches['src_new_name_ts'] = patch
        await route.fulfill({ response, json: body })
      })
      await page.goto(reviewUrl)
      const file = page.locator('article.file[data-path="src/new-name.ts"]').first()
      await file.scrollIntoViewIfNeeded()
      const cell = (id: string) => file.locator(`${id} td.code`).last()
      await cell('#L-src_new_name_ts-new-5').waitFor()
      await file.evaluate(el => el.scrollIntoView({ block: 'center' }))
      const from = (await cell('#L-src_new_name_ts-new-1').boundingBox())!
      const to = (await cell('#L-src_new_name_ts-new-5').boundingBox())!
      await page.mouse.move(from.x + 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(to.x + to.width - 4, to.y + to.height / 2, { steps: 5 })
      await page.mouse.up()
      await page.keyboard.press('ControlOrMeta+C')
      const copied = await page.evaluate(() => navigator.clipboard.readText())
      expect(copied).toBe(
        diffLayout === 'unified'
          ? 'export function run() {\n\n  const old = 1\n  const gone = 2\n  const extra = 3\n  const next = 2\n\n}'
          : 'export function run() {\n\n  const next = 2\n\n}'
      )
    })
  })
}
