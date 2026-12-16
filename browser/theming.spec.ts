import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.js'

/**
 * What the page looks like right now: the two attributes that pick the look, plus one resolved
 * value per layer the skin repaints (page, card, card header, diff row, command, stripe).
 */
async function readLook(page: Page) {
  await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
  // The folded noise rows carry the same class, so the probe reads a row that is on screen.
  await expect(page.locator('tr.add:not(.folded)').first()).toBeVisible()
  return page.evaluate(() => {
    const root = document.documentElement
    const at = (selector: string) => document.querySelector(selector)
    const style = (selector: string) => {
      const el = at(selector)
      return el === null ? null : getComputedStyle(el)
    }
    return {
      skin: root.getAttribute('data-skin'),
      theme: root.getAttribute('data-theme'),
      pageBg: getComputedStyle(root).backgroundColor,
      cardRadius: style('section.layer')?.borderTopLeftRadius ?? null,
      cardHeaderBg: style('section.layer > .layer-h')?.backgroundColor ?? null,
      addedLineBg: style('tr.add:not(.folded) > td.code')?.backgroundColor ?? null,
      stripeHeight: style('.stripe')?.height ?? null,
      // The closing bracket: the github skin draws icons in ::before, so the probe reads ::after.
      commandBracket: (() => {
        const el = at('.hdr-actions .cmd')
        return el === null ? null : getComputedStyle(el, '::after').content
      })(),
    }
  })
}

/**
 * Clicks an appearance command and waits for the write to land. The page repaints under the click
 * and saves in the background, so a reload that overtook the write would come back in the old look.
 */
async function clickAppearance(page: Page, selector: string) {
  const saved = page.waitForResponse(
    response =>
      new URL(response.url()).pathname.endsWith('/api/appearance') && response.request().method() === 'PUT'
  )
  await page.locator(selector).click()
  expect((await saved).ok()).toBe(true)
}

test('starts in the github skin, cycles through olive to terminal, and remembers the choice', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  const root = page.locator('html')
  const toggle = page.locator('#skin-toggle')
  await expect(root).toHaveAttribute('data-skin', 'github')
  await expect(toggle).toHaveText('skin: github')
  expect(await readLook(page)).toMatchObject({
    cardRadius: '6px',
    stripeHeight: '1px',
    commandBracket: 'none',
  })

  // Olive wears the github layout, so only the palette changes.
  await clickAppearance(page, '#skin-toggle')
  await expect(root).toHaveAttribute('data-skin', 'olive')
  await expect(toggle).toHaveText('skin: olive')
  expect(await readLook(page)).toMatchObject({
    cardRadius: '6px',
    stripeHeight: '1px',
    commandBracket: 'none',
  })

  await clickAppearance(page, '#skin-toggle')
  await expect(root).toHaveAttribute('data-skin', 'terminal')
  await expect(toggle).toHaveText('skin: terminal')
  expect(await readLook(page)).toMatchObject({
    cardRadius: '0px',
    stripeHeight: '6px',
    commandBracket: '"\u00a0]"',
  })

  // The choice is saved in .pr-review/settings.yml, and the server renders it onto <html>.
  await page.reload()
  await expect(root).toHaveAttribute('data-skin', 'terminal')
  await expect(page.locator('#skin-toggle')).toHaveText('skin: terminal')

  await clickAppearance(page, '#skin-toggle')
  await expect(root).toHaveAttribute('data-skin', 'github')
  await page.reload()
  await expect(root).toHaveAttribute('data-skin', 'github')
})

test('cycles the theme auto → light → dark and remembers it the same way', async ({ page, reviewUrl }) => {
  await page.goto(reviewUrl)
  const root = page.locator('html')
  const toggle = page.locator('#theme-toggle')
  await expect(root).toHaveAttribute('data-theme', 'auto')
  await expect(toggle).toHaveText('theme: auto')

  await clickAppearance(page, '#theme-toggle')
  await expect(root).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('section.layer > .layer-h')).toHaveCSS('background-color', 'rgb(246, 248, 250)')
  await clickAppearance(page, '#theme-toggle')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('section.layer > .layer-h')).toHaveCSS('background-color', 'rgb(38, 44, 54)')

  // Saved in .pr-review/settings.yml next to the skin, and rendered onto <html> on the next load.
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('#theme-toggle')).toHaveText('theme: dark')

  // Back to auto, which is written too and follows the operating system again.
  await clickAppearance(page, '#theme-toggle')
  await expect(root).toHaveAttribute('data-theme', 'auto')
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'auto')
})

test('lets the query pick the look for one load of a page that runs no app module', async ({
  page,
  reviewUrl,
}) => {
  // The project's home page, one level above the review.
  const home = new URL('../', reviewUrl).href
  const root = page.locator('html')
  const panel = page.locator('main.home .panel').first()
  await page.goto(`${home}?skin=terminal&theme=dark`)
  await expect(root).toHaveAttribute('data-skin', 'terminal')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(panel).toHaveCSS('border-top-left-radius', '0px')
  await expect(panel).toHaveCSS('background-color', 'rgb(40, 42, 58)')

  // Nothing was saved, so the next load is the default again.
  await page.goto(home)
  await expect(root).toHaveAttribute('data-skin', 'github')
  await expect(root).toHaveAttribute('data-theme', 'auto')
  await expect(panel).toHaveCSS('border-top-left-radius', '6px')
})

const COMBINATIONS = [
  {
    skin: 'terminal',
    theme: 'light',
    pageBg: 'rgb(255, 255, 255)',
    cardHeaderBg: 'rgb(243, 243, 243)',
    addedLineBg: 'rgb(230, 255, 236)',
    cardRadius: '0px',
  },
  {
    skin: 'terminal',
    theme: 'dark',
    pageBg: 'rgb(30, 31, 43)',
    cardHeaderBg: 'rgb(48, 51, 65)',
    addedLineBg: 'rgba(186, 215, 97, 0.14)',
    cardRadius: '0px',
  },
  {
    skin: 'github',
    theme: 'light',
    pageBg: 'rgb(255, 255, 255)',
    cardHeaderBg: 'rgb(246, 248, 250)',
    addedLineBg: 'rgb(230, 255, 236)',
    cardRadius: '6px',
  },
  {
    skin: 'github',
    theme: 'dark',
    pageBg: 'rgb(33, 40, 48)',
    cardHeaderBg: 'rgb(38, 44, 54)',
    addedLineBg: 'rgb(38, 56, 52)',
    cardRadius: '6px',
  },
  {
    skin: 'olive',
    theme: 'light',
    pageBg: 'rgb(247, 247, 242)',
    cardHeaderBg: 'rgb(243, 244, 236)',
    addedLineBg: 'rgb(237, 244, 231)',
    cardRadius: '6px',
  },
  {
    skin: 'olive',
    theme: 'dark',
    pageBg: 'rgb(29, 31, 26)',
    cardHeaderBg: 'rgb(44, 48, 39)',
    addedLineBg: 'rgba(168, 201, 127, 0.12)',
    cardRadius: '6px',
  },
] as const

for (const want of COMBINATIONS) {
  test(`paints the page, the cards, and the diff for the ${want.skin} skin in ${want.theme}`, async ({
    page,
    reviewUrl,
  }) => {
    await page.goto(`${reviewUrl}?skin=${want.skin}&theme=${want.theme}`)
    expect(await readLook(page)).toEqual({
      skin: want.skin,
      theme: want.theme,
      pageBg: want.pageBg,
      cardHeaderBg: want.cardHeaderBg,
      addedLineBg: want.addedLineBg,
      cardRadius: want.cardRadius,
      stripeHeight: want.skin === 'terminal' ? '6px' : '1px',
      commandBracket: want.skin === 'terminal' ? '"\u00a0]"' : 'none',
    })
  })
}

for (const skin of ['terminal', 'github', 'olive'] as const) {
  test(`keeps collapse and dismissal working in the ${skin} skin`, async ({ page, reviewUrl }) => {
    await page.goto(`${reviewUrl}?skin=${skin}`)
    const layer = page.locator('section.layer[data-layer="run-path"]')
    const file = layer.locator('article.file[data-path="src/app.ts"]')
    const fileBody = file.locator(':scope > .file-body')
    const fileToggle = file.locator(':scope > .file-h > .chev')
    await file.scrollIntoViewIfNeeded()
    await expect(fileBody).toBeVisible()
    await fileToggle.click()
    await expect(fileBody).toBeHidden()
    await fileToggle.click()
    await expect(fileBody).toBeVisible()

    const card = layer.locator('li.finding[data-fingerprint="fp-1"]')
    const inline = page.locator('tr.ifind[data-fingerprint="fp-1"]')
    await expect(card).toBeVisible()
    await expect(inline).toBeVisible()
    await card.locator('[data-act="point-dismiss"]').click()
    await expect(card.locator('.prose')).toBeHidden()
    await expect(card.locator('.p-summary')).toBeVisible()
    await expect(inline.locator('.prose')).toBeHidden()
    await expect(page.locator('.toast')).toHaveText('attention point dismissed')

    await card.locator('.p-toggle').click()
    await expect(card.locator('.prose')).toBeVisible()
    await card.locator('[data-act="point-restore"]').click()
    await expect(card).toHaveAttribute('data-status', 'open')
    await expect(card.locator('[data-act="point-dismiss"]')).toBeVisible()
  })
}

for (const skin of ['terminal', 'github', 'olive'] as const) {
  test(`in the ${skin} skin, a long layer title wraps inside its heading on a phone`, async ({
    page,
    reviewUrl,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'phone viewport is fixed')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${reviewUrl}?skin=${skin}`)
    const heading = page.locator('#layer-run-path .layer-h h2')
    // A 60-character title, as the generator may write one: one name in code, longer than the phone.
    await heading.evaluate(el => {
      const code = document.createElement('code')
      code.textContent = 'readAttentionPointsForUncommittedChangesWithResolutions'
      el.replaceChildren(el.querySelector('.lbl') ?? '', 'Read ', code)
    })
    // The diff's code keeps its own spacing.
    await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
    await expect(page.locator('tr.add:not(.folded) > td.code').first()).toBeVisible()
    const sizes = await heading.evaluate(el => {
      const root = document.documentElement
      const row = document.querySelector('tr.add:not(.folded) > td.code')
      return {
        page: root.scrollWidth - root.clientWidth,
        heading: el.scrollWidth - el.clientWidth,
        right: el.getBoundingClientRect().right <= root.clientWidth,
        code: row === null ? null : getComputedStyle(row).whiteSpace,
      }
    })
    expect(sizes).toEqual({ page: 0, heading: 0, right: true, code: 'pre' })
  })
}

test('matches the GitHub dark screenshot palette', async ({ page, reviewUrl }) => {
  await page.goto(`${reviewUrl}?skin=github&theme=dark`)
  await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(33, 40, 48)')
  await expect(page.locator('html')).toHaveCSS('color', 'rgb(209, 215, 224)')
  await expect(page.locator('.hdr-bar')).toHaveCSS('background-color', 'rgb(21, 27, 35)')
  await expect(page.locator('.file-h').first()).toHaveCSS('background-color', 'rgb(38, 44, 54)')
  await expect(page.locator('section.layer').first()).toHaveCSS('border-top-color', 'rgb(61, 68, 77)')
  await expect(page.locator('.hdr-actions .cmd').first()).toHaveCSS('background-color', 'rgb(42, 49, 60)')
  await expect(page.locator('tr.add:not(.folded) > .code').first()).toHaveCSS(
    'background-color',
    'rgb(38, 56, 52)'
  )
  await expect(page.locator('tr.add:not(.folded) > .ln').first()).toHaveCSS(
    'background-color',
    'rgb(49, 80, 61)'
  )
  await expect(page.locator('tr.add:not(.folded) > .ln').first()).toHaveCSS('color', 'rgb(209, 215, 224)')
  await expect(page.locator('tr.hunk > .code').first()).toHaveCSS('background-color', 'rgb(37, 49, 66)')
  await expect(page.locator('tr.hunk > .code').first()).toHaveCSS('color', 'rgb(145, 152, 161)')
})

for (const skin of ['github', 'olive']) {
  test(`in the ${skin} skin, a command box's copy icon shows how the copy went`, async ({
    page,
    noChatUrl,
  }) => {
    await page.clock.install()
    // With AI Chat off, regenerate opens the dialog with the command to copy.
    await page.goto(`${noChatUrl}?skin=${skin}&theme=light`)
    await page.locator('#regenerate').click()
    const copy = page.locator('#regenerate-dialog .cmdbox [data-copy]')
    await expect(copy).toHaveAttribute('title', 'Copy')
    await expect(copy).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const color = (name: string) =>
      page.evaluate(n => {
        const probe = document.createElement('i')
        probe.style.color = `var(${n})`
        document.body.append(probe)
        const value = getComputedStyle(probe).color
        probe.remove()
        return value
      }, name)
    const clipboard = (ok: boolean) =>
      page.evaluate(resolves => {
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: () => (resolves ? Promise.resolve() : Promise.reject(new Error('denied'))) },
          configurable: true,
        })
      }, ok)
    await clipboard(false)
    await copy.click()
    await expect(copy).toHaveAttribute('data-copied', 'failed')
    await expect(copy).toHaveCSS('color', await color('--bad'))
    await clipboard(true)
    await page.clock.runFor(2500)
    await expect(copy).not.toHaveAttribute('data-copied')
    await copy.click()
    await expect(copy).toHaveAttribute('data-copied', 'copied')
    await expect(copy).toHaveCSS('color', await color('--ok'))
  })
}
