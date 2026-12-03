import { expect, test } from './fixtures.js'

for (const skin of ['github', 'olive', 'terminal']) {
  for (const theme of ['light', 'dark']) {
    test(`a Markdown file switches between its source diff and the rendered file in ${skin} ${theme}`, async ({
      page,
      markdownUrl,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop' && (skin !== 'github' || theme !== 'light'),
        'one skin is enough on a phone'
      )
      await page.goto(`${markdownUrl}?skin=${skin}&theme=${theme}`)
      const file = page.locator('article.file[data-path="docs/guide.md"]')
      await file.scrollIntoViewIfNeeded()
      const source = file.getByRole('button', { name: 'Show the source diff' })
      const rendered = file.getByRole('button', { name: 'Show the rendered file' })
      await expect(source).toHaveAttribute('aria-pressed', 'true')
      await expect(rendered).toHaveAttribute('aria-pressed', 'false')
      // The tooltip says what the accessible name says.
      await expect(source).toHaveAttribute('title', 'Show the source diff')
      await expect(rendered).toHaveAttribute('title', 'Show the rendered file')
      await expect(file.locator('table.diff tr.add').first()).toContainText('Install it with pnpm.')
      // The switch sits after the change counts and before "reviewed", on their line.
      const [del, views, reviewed] = await Promise.all([
        file.locator('.file-h .pill.del').boundingBox(),
        file.locator('.file-h .view-switch').boundingBox(),
        file.locator('.file-h label.chk').boundingBox(),
      ])
      expect(views!.x).toBeGreaterThan(del!.x + del!.width - 1)
      expect(reviewed!.x).toBeGreaterThan(views!.x + views!.width - 1)
      expect(Math.abs(views!.y + views!.height / 2 - (reviewed!.y + reviewed!.height / 2))).toBeLessThan(2)

      await rendered.click()
      await expect(rendered).toHaveAttribute('aria-pressed', 'true')
      await expect(source).toHaveAttribute('aria-pressed', 'false')
      await expect(file.locator('table.diff')).toBeHidden()
      await expect(file.getByRole('group', { name: 'Removed' })).toHaveText('Install it with npm.')
      await expect(file.getByRole('group', { name: 'Added' }).first()).toHaveText('Install it with pnpm.')
      await expect(file.locator('.rich-diff h3')).toHaveText('Guide')
      await expect(file.locator('.rich-diff li')).toHaveText(['run it', 'read the output'])
      // As on GitHub, a changed block is marked by its bar alone: no tint and no sign.
      const marks = await file.locator('.rich-block.add, .rich-block.del').evaluateAll(blocks =>
        blocks.map(b => ({
          background: getComputedStyle(b).backgroundColor,
          sign: getComputedStyle(b, '::before').content,
          bar: getComputedStyle(b).borderLeftWidth,
        }))
      )
      for (const mark of marks) {
        expect(mark).toEqual({ background: 'rgba(0, 0, 0, 0)', sign: 'none', bar: '3px' })
      }
      // The document fills the card, centered between equal gutters, past prose's line length.
      const [card, doc, text] = await Promise.all([
        file.locator('.file-body').boundingBox(),
        file.locator('.rich-diff').boundingBox(),
        file.locator('.rich-diff > .rich-block').first().boundingBox(),
      ])
      expect(Math.abs(doc!.width - card!.width)).toBeLessThan(2)
      const left = text!.x - card!.x
      const right = card!.x + card!.width - (text!.x + text!.width)
      expect(Math.abs(left - right)).toBeLessThan(2)
      // The diagram the change adds is drawn, by the real mermaid, inside the added block.
      const diagram = file.getByRole('group', { name: 'Added' }).locator('.diagram').last()
      await expect(diagram.locator('svg.flowchart')).toBeVisible()
      await expect(diagram.locator('svg.flowchart')).toContainText('install')
      await file.screenshot({ path: testInfo.outputPath(`rendered-${skin}-${theme}.png`) })
      await file.locator('.file-h').screenshot({ path: testInfo.outputPath(`switch-${skin}-${theme}.png`) })

      await source.click()
      await expect(source).toHaveAttribute('aria-pressed', 'true')
      await expect(file.locator('table.diff')).toBeVisible()
      await expect(file.locator('.rich-host')).toBeHidden()
    })
  }
}

test('only a Markdown file offers the rendered view', async ({ page, markdownUrl }) => {
  await page.goto(markdownUrl)
  await expect(page.locator('article.file[data-path="docs/guide.md"] .view-switch')).toHaveCount(1)
  await expect(page.locator('article.file:not([data-path="docs/guide.md"]) .view-switch')).toHaveCount(0)
})
