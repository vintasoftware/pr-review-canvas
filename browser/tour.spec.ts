// A tour taken from the cover to the plan on its real page, talking to a session, at every width. The
// stand-in runtime says nothing of claude.ai itself: docs/contributing.md lists what to try there.
import { expect, READER, test } from './tour-fixtures.js'

test.beforeEach(({ page }) => {
  page.on('pageerror', error => {
    throw error
  })
})

test('an author takes the tour, talks a change through, and hands the plan to Claude', async ({
  page,
  openTour,
}) => {
  const session = await openTour()
  await session.watch()
  const next = page.getByRole('button', { name: /^(Start|Next|To the plan)$/ })
  await next.click()
  const heading = page.getByRole('heading', { level: 2 })
  await expect(heading).toHaveText('A CLI built for an agent, then handed to people')
  await expect(heading).toBeFocused()

  await page.getByRole('button', { name: 'Ask Claude' }).click()
  await page.getByLabel('Your question').fill('Who else reads the JSON?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Claude is reading the code to answer…')).toBeVisible()
  expect(await session.comments()).toHaveLength(1)
  await session.answer('Only `src/upgrade.ts:210`.')
  await expect(page.locator('#talk-thread')).toContainText('Only src/upgrade.ts:210.')
  await page.getByRole('button', { name: 'Close' }).click()

  await page.goto(`${page.url().split('#')[0]}#decision-pipe-means-json`)
  await expect(next).toBeDisabled()
  await page.getByRole('button', { name: /A pipe means JSON/ }).click()
  await next.click()
  await page.getByRole('button', { name: /Something else/ }).click()
  await page.getByLabel('Your answer').fill('Only when the parent runs in a terminal.')
  await page.getByRole('button', { name: 'Talk it through' }).click()
  await expect(page.locator('[data-part="thread"]')).toContainText('Only when the parent runs in a terminal.')
  await session.answer('I have enough.', {
    what: 'Pass --json only from a terminal.',
    where: ['src/upgrade.ts:210'],
    unchanged: 'What the parent prints.',
  })
  await page.getByLabel('What changes').fill('Pass --json from a terminal alone.')
  await page.getByRole('button', { name: 'Put it in the plan' }).click()
  await next.click()
  await page.keyboard.press('k')
  await page.goto(`${page.url().split('#')[0]}#plan`)
  await expect(page.locator('[data-part="plan"]')).toContainText('Pass --json from a terminal alone.')

  await page.getByRole('button', { name: 'Confirm the plan' }).click()
  await page.getByRole('button', { name: 'Ask Claude to make the changes' }).click()
  await expect(page.getByRole('button', { name: 'Ask Claude to make the changes' })).toBeHidden()
  expect((await session.waiting()).map(m => m['kind'])).toEqual(['finish', 'apply'])
  expect(await session.mine('plan')).toMatchObject({ mode: 'author', kept: 2, changes: [{ line: 213 }] })
  expect(await session.read(`record/${READER}`)).toMatchObject({ mode: 'author' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('a reload lands on the step the reader was on, with their answers, and back goes back', async ({
  page,
  openTour,
}) => {
  const picks = {
    'pipe-means-json': { pick: 'keep', asked: 'Does a pipe mean JSON?\nsrc/commands.ts' },
  }
  await openTour({
    hash: '#decision-handoff-passes-json',
    docs: { [`data/users/${READER}/state`]: { picks } },
    slowMs: 150,
  })
  const heading = page.getByRole('heading', { level: 2 })
  await expect(heading).toContainText('Should the handoff pass --json')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('button', { name: /A pipe means JSON/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await page.goBack()
  await expect(heading).toContainText('Should the handoff pass --json')
})

test('a scene is drawn at its own height, reaches nothing, and follows the theme', async ({
  page,
  openTour,
}) => {
  await openTour({ hash: '#landmark-l1' })
  const frame = page.locator('iframe').first()
  const inside = page.frameLocator('iframe').first()
  await expect(inside.locator('.scene-root')).toBeVisible()
  const drawn = await inside
    .locator('.scene-root')
    .evaluate(el => Math.ceil(el.getBoundingClientRect().height))
  await expect.poll(() => frame.evaluate(el => el.clientHeight)).toBe(drawn)
  const reach = await inside.locator('body').evaluate(async () => {
    const tried = async (run: () => unknown) => {
      try {
        await run()
        return 'reached'
      } catch {
        return 'refused'
      }
    }
    return {
      origin: self.origin,
      page: await tried(() => window.parent.document.title),
      store: await tried(() => localStorage.length),
      net: await tried(() => fetch('https://cdn.jsdelivr.net/npm/marked/package.json')),
    }
  })
  expect(reach).toEqual({ origin: 'null', page: 'refused', store: 'refused', net: 'refused' })
  await page.evaluate(() => (document.documentElement.dataset['theme'] = 'dark'))
  await expect(inside.locator('html')).toHaveAttribute('data-theme', 'dark')
  // Nor can it leave for an address that would tell someone what it knows.
  const asked: string[] = []
  await page.route('https://elsewhere.example/**', route => {
    asked.push(route.request().url())
    return route.fulfill({ body: 'reached' })
  })
  await inside.locator('body').evaluate(() => void (location.href = 'https://elsewhere.example/?told'))
  await page.waitForTimeout(500)
  expect(asked).toEqual([])
})

test('a reviewer who cannot save or ring still takes the tour and leaves with a suggestion', async ({
  page,
  openTour,
}) => {
  const url = 'https://claude.ai/artifact/abc'
  await openTour({ isOwner: false, readOnly: true, canSend: 'writers_only', docs: { 'live/tour': { url } } })
  await expect(page.getByLabel('I am settling this change as its author')).not.toBeChecked()
  await page.goto(`${page.url().split('#')[0]}#decision-pipe-means-json`)
  for (let i = 0; i < 3; i += 1) {
    await expect(page.locator('#stage')).toHaveAttribute('data-kind', 'decision')
    await page.keyboard.press('k')
    await page.getByRole('button', { name: 'Next' }).click()
  }
  await expect(page.locator('#notice')).toContainText('make you a Contributor')
  await page.goto(`${page.url().split('#')[0]}#plan`)
  await page.getByRole('button', { name: 'Confirm the plan' }).click()
  await page.getByText('The suggestion', { exact: true }).click()
  await expect(page.locator('#plan-text')).toContainText('# Review of PR #67 from its tour')
  await expect(page.locator('#stage')).toContainText('could not be saved')
  await expect(page.getByRole('button', { name: 'Confirm the plan' })).toBeVisible()
})

test('the page opened with no runtime is whole, and says nothing is saved', async ({ page, openTour }) => {
  await openTour({ runtime: false })
  await expect(page.locator('#notice')).toContainText('Nothing is saved here')
  await page.locator('#stage').getByRole('link', { name: 'What a new command must respect' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('What a new command must respect')
  await expect(page.getByRole('button', { name: 'Ask Claude' })).toBeHidden()
})
