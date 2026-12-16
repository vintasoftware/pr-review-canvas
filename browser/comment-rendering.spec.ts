import { expect, test } from './fixtures.js'

test('links PR screenshots to GitHub and loads external bot images under the canvas CSP', async ({
  page,
  reviewUrl,
}) => {
  const screenshot = 'https://github.com/user-attachments/assets/test-screenshot'
  const botAsset = 'https://assets.coderabbit.ai/test-review.png'
  await page.route(botAsset, route =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCWQAAAAASUVORK5CYII=',
        'base64'
      ),
    })
  )
  await page.route('**/api/prs/42', async route => {
    const response = await route.fetch()
    const bundle = await response.json()
    bundle.pr.body = `![Self-QA screenshot](${screenshot})`
    bundle.comments.issueComments.push({
      id: 9010,
      author: 'coderabbitai',
      body: `![Bot evidence](${botAsset})`,
      createdAt: '2026-09-10T12:00:00Z',
      updatedAt: '2026-09-10T12:00:00Z',
      url: 'https://github.com/comment/9010',
    })
    await route.fulfill({ response, json: bundle })
  })
  await page.goto(reviewUrl)
  await page.locator('.pr-desc > summary').click()
  await page.locator('.pr-conversation > summary').click()
  const screenshotLink = page.getByRole('link', { name: 'View image on GitHub: Self-QA screenshot' })
  await expect(screenshotLink).toHaveAttribute('href', screenshot)
  await expect(screenshotLink).toHaveAttribute('target', '_blank')
  await expect(page.getByRole('img', { name: 'Self-QA screenshot', exact: true })).toHaveCount(0)
  const img = page.getByRole('img', { name: 'Bot evidence', exact: true })
  await img.scrollIntoViewIfNeeded()
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1)
})

test('renders avatars, safe GitHub Markdown, and comments missing from current files', async ({
  page,
  reviewUrl,
}) => {
  await page.route('https://avatars.githubusercontent.com/**', route =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCWQAAAAASUVORK5CYII=',
        'base64'
      ),
    })
  )
  await page.route('**/api/prs/42', async route => {
    const response = await route.fetch()
    const bundle = await response.json()
    bundle.comments.issueComments.push({
      id: 9001,
      author: 'octocat',
      avatarUrl: 'https://avatars.githubusercontent.com/u/1',
      body: '<details><summary>Evidence</summary><p>Passed</p></details><script>alert(1)</script><iframe src="https://example.com"></iframe>',
      createdAt: '2026-09-10T12:00:00Z',
      updatedAt: '2026-09-10T12:00:00Z',
      url: 'https://github.com/comment/9001',
    })
    bundle.comments.reviews = [
      { ...bundle.comments.issueComments.at(-1), id: 9002, body: '**Reviewed**', state: 'APPROVED' },
    ]
    bundle.comments.reviewComments.push({
      ...bundle.comments.reviewComments[0],
      id: 9003,
      path: 'removed.ts',
      body: 'A comment on a removed file',
      outdated: true,
      line: null,
    })
    await route.fulfill({ response, json: bundle })
  })
  await page.goto(reviewUrl)
  await page.locator('.pr-conversation > summary').click()
  const avatar = page.locator('.conversation img.av').first()
  await expect(avatar).toBeVisible()
  await expect.poll(() => avatar.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)
  await expect(page.locator('.conversation summary').filter({ hasText: 'Evidence' })).toBeVisible()
  await expect(page.locator('#overview iframe, #overview script')).toHaveCount(0)
  const history = page.locator('.review-history')
  await expect(history.locator('summary')).toContainText('Review history · 1')
  await expect(history.locator('strong').filter({ hasText: 'Reviewed' })).toBeHidden()
  await history.locator('summary').click()
  await expect(history.locator('strong').filter({ hasText: 'Reviewed' })).toBeVisible()
  await expect(page.locator('.all-review-comments')).toHaveCount(0)
  await page.locator('.review-history + .outdated-comments > summary .chev').click()
  await expect(page.getByText('A comment on a removed file', { exact: true })).toBeVisible()
})

test('leaves the commands of a code block out of a text selection', async ({ page, reviewUrl }) => {
  await page.route('**/api/prs/42', async route => {
    const response = await route.fetch()
    const bundle = await response.json()
    bundle.pr.body = 'Before.\n\n```\nconst x = 1\n```\n\nAfter.'
    await route.fulfill({ response, json: bundle })
  })
  await page.goto(reviewUrl)
  await page.locator('.pr-desc > summary').click()
  const body = page.locator('.pr-desc .body')
  await expect(body.locator('.codeblock > .cmds > button[data-copy]')).toHaveText('copy')
  await expect(body.locator('.codeblock > .cmds > button[data-wrap]')).toHaveText('wrap')
  const selected = await body.evaluate(el => {
    const selection = window.getSelection()
    selection?.selectAllChildren(el)
    return selection?.toString() ?? ''
  })
  expect(selected).toContain('const x = 1')
  expect(selected).not.toContain('copy')
  expect(selected).not.toContain('wrap')
})

const LONG_LINE = `route=${'segment/'.repeat(40)}`
const OTHER_LINE = `path=${'folder/'.repeat(40)}`

for (const skin of ['terminal', 'github', 'olive']) {
  for (const theme of ['light', 'dark']) {
    test(`in the ${skin} skin and ${theme} theme, a code block's wrap toggle wraps only its block`, async ({
      page,
      reviewUrl,
    }) => {
      await page.route('**/api/prs/42', async route => {
        const response = await route.fetch()
        const bundle = await response.json()
        bundle.pr.body = `\`\`\`\n${LONG_LINE}\n\`\`\`\n\nBetween.\n\n\`\`\`\n${OTHER_LINE}\n\`\`\``
        await route.fulfill({ response, json: bundle })
      })
      await page.goto(`${reviewUrl}?skin=${skin}&theme=${theme}`)
      await page.locator('.pr-desc > summary').click()
      const blocks = page.locator('.pr-desc .body .codeblock')
      await expect(blocks).toHaveCount(2)
      const [first, second] = [blocks.nth(0), blocks.nth(1)]
      const wrap = first.getByRole('button', { name: 'Wrap lines' })
      const copy = first.locator('button[data-copy]')
      const pre = first.locator('pre')
      const scrolls = () => pre.evaluate(el => el.scrollWidth > el.clientWidth)
      expect(await scrolls()).toBe(true)
      await expect(wrap).toHaveAttribute('aria-pressed', 'false')

      // The two commands sit side by side in one corner, wrap first, and do not overlap.
      const wrapBox = await wrap.boundingBox()
      const copyBox = await copy.boundingBox()
      expect(wrapBox && copyBox && wrapBox.x + wrapBox.width <= copyBox.x).toBe(true)
      // A block of one line is tall enough for the commands.
      const blockBox = await first.boundingBox()
      expect(blockBox && wrapBox && wrapBox.y + wrapBox.height <= blockBox.y + blockBox.height).toBe(true)

      // Keyboard: wrap is reachable and shows on focus.
      await copy.focus()
      await page.keyboard.press('Shift+Tab')
      await expect(wrap).toBeFocused()
      await expect(wrap).toHaveCSS('opacity', '1')
      await page.keyboard.press('Enter')
      await expect(wrap).toHaveAttribute('aria-pressed', 'true')
      expect(await scrolls()).toBe(false)
      // The other block does not change.
      expect(await second.locator('pre').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
      await expect(second.locator('button[data-wrap]')).toHaveAttribute('aria-pressed', 'false')
      const accent = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.color = 'var(--accent)'
        document.body.append(probe)
        const value = getComputedStyle(probe).color
        probe.remove()
        return value
      })
      await expect(wrap).toHaveCSS('color', accent)
      // The wrapped lines beside the commands stay clear of them, as both show on hover.
      await first.hover()
      const overlap = await first.evaluate(block => {
        const code = block.querySelector('pre > code')
        const cmds = block.querySelector('.cmds')?.getBoundingClientRect()
        if (!code || !cmds) return null
        const range = document.createRange()
        range.selectNodeContents(code)
        const beside = [...range.getClientRects()].filter(r => r.width > 0 && r.top < cmds.bottom)
        return Math.max(0, ...beside.map(r => r.right - cmds.left))
      })
      expect(overlap).toBe(0)

      // Away from the block, wrap stays in sight while it is on, and copy hides again.
      await wrap.blur()
      await page.mouse.move(0, 0)
      await expect(wrap).toHaveCSS('opacity', '1')
      await expect(copy).toHaveCSS('opacity', '0')

      // Copy still copies the source text as written.
      await page.evaluate(() => {
        const w = window as unknown as { copied: string[] }
        w.copied = []
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async (text: string) => void w.copied.push(text) },
          configurable: true,
        })
      })
      await first.hover()
      await copy.click()
      await expect(copy).toHaveAttribute('data-copied', 'copied')
      expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
        `${LONG_LINE}\n`,
      ])

      await wrap.click()
      await expect(wrap).toHaveAttribute('aria-pressed', 'false')
      await expect(second.locator('button[data-wrap]')).toHaveAttribute('aria-pressed', 'false')
      expect(await scrolls()).toBe(true)
    })
  }
}

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  for (const skin of ['terminal', 'github', 'olive']) {
    test(`in the ${skin} skin, the code starts below the commands, wrapped or not`, async ({
      page,
      reviewUrl,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'phone viewport is fixed')
      await page.route('**/api/prs/42', async route => {
        const response = await route.fetch()
        const bundle = await response.json()
        bundle.pr.body = `\`\`\`\n${LONG_LINE}\n\`\`\``
        await route.fulfill({ response, json: bundle })
      })
      await page.goto(`${reviewUrl}?skin=${skin}`)
      await page.locator('.pr-desc > summary').tap()
      const block = page.locator('.pr-desc .body .codeblock')
      const wrap = block.getByRole('button', { name: 'Wrap lines' })
      const pre = block.locator('pre')
      // Code lines next to the commands, and how far the first line reaches across the block.
      const layout = () =>
        block.evaluate(el => {
          const code = el.querySelector('pre > code')
          const cmds = el.querySelector('.cmds')?.getBoundingClientRect()
          const box = el.querySelector('pre')?.getBoundingClientRect()
          if (!code || !cmds || !box) return null
          const range = document.createRange()
          range.selectNodeContents(code)
          const lines = [...range.getClientRects()].filter(r => r.width > 0)
          return {
            beside: lines.filter(r => r.top < cmds.bottom && r.bottom > cmds.top).length,
            firstRight: Math.min(lines[0]?.right ?? 0, box.right),
            cmdsLeft: cmds.left,
          }
        })

      // No hover on touch: both commands show, and the long line scrolls below them.
      await expect(wrap).toHaveCSS('opacity', '1')
      await expect(block.locator('button[data-copy]')).toHaveCSS('opacity', '1')
      expect(await pre.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
      expect((await layout())?.beside).toBe(0)

      await wrap.tap()
      await expect(wrap).toHaveAttribute('aria-pressed', 'true')
      expect(await pre.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(false)
      const wrapped = await layout()
      expect(wrapped?.beside).toBe(0)
      // The first wrapped line uses the full width, past the left edge of the commands.
      expect(wrapped && wrapped.firstRight > wrapped.cmdsLeft).toBe(true)
      const box = await wrap.boundingBox()
      expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }
})

test('a wrapped code block in a chat answer stays wrapped while the rest of the answer streams in', async ({
  page,
  chatServer,
}) => {
  const first = `Run this:\n\n\`\`\`\n${LONG_LINE}\n\`\`\`\n\n`
  let releaseRest = () => {}
  const restGate = new Promise<void>(resolve => {
    releaseRest = resolve
  })
  let seenChunks = 0
  const { url } = await chatServer({
    runner: {
      // Hold before the second chunk so the reader can wrap the first block before the answer ends.
      beforeEvent: async event => {
        if (event.type === 'chunk' && ++seenChunks === 2) {
          await restGate
        }
      },
      script: [
        { type: 'chunk', text: first },
        { type: 'chunk', text: 'Then this:\n\n```\n' },
        { type: 'chunk', text: `${OTHER_LINE}\n\`\`\`\n` },
        { type: 'done', stopReason: 'end_turn' },
      ],
    },
  })
  try {
    await page.goto(url)
    const msg = page.locator('#msg')
    await page.locator('.pr-desc').waitFor()
    if (!(await msg.isVisible()))
      await page
        .getByRole('button', { name: /AI Chat/ })
        .first()
        .click()
    await msg.fill('How do I run it?')
    await msg.press('Enter')
    const blocks = page.locator('#chat-log .codeblock')
    await blocks.first().waitFor()
    await blocks.first().hover()
    await blocks.first().getByRole('button', { name: 'Wrap lines' }).click()
    // Mark the drawn block: a redraw of the answer replaces it with a new one.
    await blocks.first().evaluate(el => el.setAttribute('data-test-drawn', ''))
    releaseRest()
    await expect(blocks).toHaveCount(2)
    await expect(blocks.nth(1)).toContainText(OTHER_LINE)
    await expect(page.locator('#chat-log [data-test-drawn]')).toHaveCount(0)
    await expect(blocks.first().locator('button[data-wrap]')).toHaveAttribute('aria-pressed', 'true')
    expect(
      await blocks
        .first()
        .locator('pre')
        .evaluate(el => el.scrollWidth > el.clientWidth)
    ).toBe(false)
    await expect(blocks.nth(1).locator('button[data-wrap]')).toHaveAttribute('aria-pressed', 'false')
  } finally {
    releaseRest()
  }
})

test('a failed code block copy gives its reason below the block, clear of the code', async ({
  page,
  reviewUrl,
}) => {
  await page.route('**/api/prs/42', async route => {
    const response = await route.fetch()
    const bundle = await response.json()
    bundle.pr.body = `\`\`\`\n${LONG_LINE}\n\`\`\``
    await route.fulfill({ response, json: bundle })
  })
  await page.goto(reviewUrl)
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  )
  await page.locator('.pr-desc > summary').click()
  const block = page.locator('.pr-desc .body .codeblock')
  await block.hover()
  await block.locator('button[data-copy]').click()
  const err = block.locator('.cmd-err')
  await expect(err).toContainText('clipboard is not available')
  const preBox = await block.locator('pre').boundingBox()
  const errBox = await err.boundingBox()
  expect(preBox && errBox && errBox.y >= preBox.y + preBox.height).toBe(true)
})
