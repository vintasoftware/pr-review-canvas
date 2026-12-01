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
      const toggle = file.locator('.file-h [data-act="rich-diff"]')
      await expect(toggle).toHaveText('view: source')
      await expect(file.locator('table.diff tr.add').first()).toContainText('Install it with pnpm.')

      await toggle.click()
      await expect(toggle).toHaveText('view: rendered')
      await expect(file.locator('table.diff')).toBeHidden()
      await expect(file.getByRole('group', { name: 'Removed' })).toHaveText('Install it with npm.')
      await expect(file.getByRole('group', { name: 'Added' }).first()).toHaveText('Install it with pnpm.')
      await expect(file.locator('.rich-diff h3')).toHaveText('Guide')
      await expect(file.locator('.rich-diff li')).toHaveText(['run it', 'read the output'])
      // The diagram the change adds is drawn, by the real mermaid, inside the added block.
      const diagram = file.getByRole('group', { name: 'Added' }).locator('.diagram').last()
      await expect(diagram.locator('svg.flowchart')).toBeVisible()
      await expect(diagram.locator('svg.flowchart')).toContainText('install')
      await file.screenshot({ path: testInfo.outputPath(`rendered-${skin}-${theme}.png`) })

      await toggle.click()
      await expect(toggle).toHaveText('view: source')
      await expect(file.locator('table.diff')).toBeVisible()
      await expect(file.locator('.rich-host')).toBeHidden()
    })
  }
}

test('only a Markdown file offers the rendered view', async ({ page, markdownUrl }) => {
  await page.goto(markdownUrl)
  await expect(page.locator('article.file[data-path="docs/guide.md"] [data-act="rich-diff"]')).toHaveCount(1)
  await expect(
    page.locator('article.file:not([data-path="docs/guide.md"]) [data-act="rich-diff"]')
  ).toHaveCount(0)
})
