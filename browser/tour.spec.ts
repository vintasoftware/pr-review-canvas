// A tour taken from the cover to the plan on its real page, talking to a session, at every width. The
// stand-in runtime says nothing of claude.ai itself: docs/contributing.md lists what to try there.
import type { Page } from '@playwright/test'
import { expect, READER, test } from './tour-fixtures.js'

const chat = (page: Page) => page.locator('#chat')
/** Opens AI Chat where it does not already stand beside the tour. */
async function openChat(page: Page) {
  if (!(await chat(page).isVisible())) await page.getByRole('button', { name: 'AI Chat about' }).click()
  await expect(chat(page)).toBeVisible()
}
const goTo = (page: Page, step: string) => page.goto(`${page.url().split('#')[0]}#${step}`)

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
  const next = page.getByRole('button', { name: /^(Start|Next)/ })
  await next.click()
  const heading = page.locator('#stage h2')
  await expect(heading).toHaveText('A CLI built for an agent, then handed to people')
  await expect(heading).toBeFocused()

  await openChat(page)
  await page.getByLabel('Message to Claude').fill('Who else reads the JSON?')
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Message to Claude')).toHaveValue('')
  await expect(page.locator('#queue')).toContainText('Who else reads the JSON?')
  await session.take()
  await expect(page.getByText('Claude is reading the code to answer…')).toBeVisible()
  expect(await session.comments()).toHaveLength(1)
  await session.answer('Only `src/upgrade.ts:210`.')
  await expect(page.locator('#said')).toContainText('Only src/upgrade.ts:210.')
  await page.getByRole('button', { name: 'Close AI Chat' }).click()

  await goTo(page, 'decision-pipe-means-json')
  await page.getByRole('radio', { name: /Keep: A pipe means JSON/ }).check()
  await next.click()
  await page.getByRole('radio', { name: /Something else/ }).check()
  await page.getByLabel('What would you rather have?').fill('Only when the parent runs in a terminal.')
  await page.getByRole('button', { name: 'Discuss' }).click()
  await expect(page.locator('#queue')).toContainText('Only when the parent runs in a terminal.')
  await session.answer('I have enough.', {
    what: 'Pass --json only from a terminal.',
    where: ['src/upgrade.ts:210'],
    unchanged: 'What the parent prints.',
  })
  await page.getByLabel('What changes').fill('Pass --json from a terminal alone.')
  await page.getByRole('button', { name: 'Add to plan' }).click()
  await expect(next).toBeFocused()
  await next.click()
  await page.keyboard.press('k')
  await goTo(page, 'plan')
  await expect(page.locator('[data-part="plan"]')).toContainText('Pass --json from a terminal alone.')

  await page.getByRole('button', { name: 'Confirm plan' }).click()
  await page.getByRole('button', { name: 'Make changes' }).click()
  await expect(page.getByRole('button', { name: 'Make changes' })).toBeHidden()
  expect((await session.waiting()).map(m => m['kind'])).toEqual(['finish', 'apply'])
  expect(await session.mine('plan')).toMatchObject({ mode: 'author', kept: 2, changes: [{ line: 213 }] })
  expect(await session.read(`record/${READER}`)).toMatchObject({ mode: 'author' })
})

test('the steps, the step, and AI Chat each stay in reach, and none covers the way on', async ({
  page,
  openTour,
}, testInfo) => {
  // On a phone the chat fills the screen, so that project checks the width between the two layouts.
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 800, height: 900 })
  const session = await openTour({ hash: '#landmark-l1' })
  await session.watch()
  await openChat(page)
  const size = page.viewportSize() ?? { width: 0, height: 0 }
  const box = async (selector: string) => {
    const found = await page.locator(selector).boundingBox()
    if (found === null) throw new Error(`${selector} is not drawn`)
    return { ...found, right: found.x + found.width, bottom: found.y + found.height }
  }
  // With the title still on top, and once it is scrolled away.
  for (const scrolled of [0, 5000]) {
    await page.evaluate(y => window.scrollTo(0, y), scrolled)
    await expect.poll(async () => (await box('#chat [data-act="send"]')).bottom).toBeLessThan(size.height)
    const pane = await box('#chat')
    const bar = await box('#nav')
    // A scrolled page lies between two pixels.
    expect(pane.y).toBeGreaterThan(-1)
    expect(pane.right).toBeLessThan(size.width + 1)
    expect(pane.bottom < bar.y + 1 || pane.x > bar.right - 1).toBe(true)
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  if (size.width < 1000) await page.locator('#where').click()
  const steps = page.getByRole('navigation', { name: 'The steps of the tour' })
  const plan = steps.getByRole('link', { name: 'The plan' })
  await plan.scrollIntoViewIfNeeded()
  expect((await box('#steps a[href="#plan"]')).bottom).toBeLessThanOrEqual((await box('#bar')).bottom)
  await steps.getByRole('link', { name: 'What a new command must respect' }).click()
  await expect(page.locator('#stage h2')).toHaveText('What a new command must respect')
  if (size.width < 1000) await expect(steps).toBeHidden()
  // Next stands at the end of its bar, away from Back.
  expect((await box('[data-act="next"]')).right).toBeGreaterThan((await box('#nav')).right - 1)
  // Desktop, tablet, and 800px layouts keep the minimize dash on AI Chat.
  const closeIcon = await page
    .locator('[data-act="close-chat"]')
    .evaluate(el => getComputedStyle(el).getPropertyValue('--icon').trim())
  const dashIcon = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--i-dash').trim()
  )
  expect(closeIcon).toBe(dashIcon)
})

test('on a phone, AI Chat shows a close icon, and long step titles wrap cleanly in the rail', async ({
  page,
  openTour,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'resizes its own viewport')
  const longQuestion =
    'A teammate opens the tour as a Viewer and answers a decision. What happens to that answer on reload?'
  await openTour({
    hash: '#landmark-l1',
    tour: {
      quiz: [
        {
          id: 'q-long',
          question: longQuestion,
          options: ['Nothing is saved', 'Saved for everyone'],
          answer: 0,
          why: 'Viewers only read.',
          landmark: 'l1',
        },
      ],
    },
  })
  // Desktop rail wraps multi-sentence titles cleanly instead of line-clamping them into `....`.
  const railTitle = page.locator('#steps a[href="#question-q-long"] .t')
  const wrap = await railTitle.evaluate(el => {
    const s = getComputedStyle(el)
    return {
      lineClamp: s.webkitLineClamp,
      overflows: el.scrollHeight > el.clientHeight,
    }
  })
  expect(wrap.lineClamp).toBe('none')
  expect(wrap.overflows).toBe(false)

  // At phone width (< 600px), the full-screen chat overlay switches from the minimize dash to a close cross.
  await page.setViewportSize({ width: 390, height: 844 })
  // The page closes the chat a moment after the resize; openChat must not see it still open.
  await expect(chat(page)).toBeHidden()
  await openChat(page)
  const phoneIcon = await page
    .locator('[data-act="close-chat"]')
    .evaluate(el => getComputedStyle(el).getPropertyValue('--icon').trim())
  const crossIcon = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--i-close').trim()
  )
  expect(phoneIcon).toBe(crossIcon)
})

test('typing in the chat beside the tour leaves the page where it is', async ({ page, openTour }) => {
  await page.setViewportSize({ width: 1500, height: 600 })
  await openTour()
  await goTo(page, 'landmark-l1')
  await page.getByLabel('Message to Claude').focus()
  await page.evaluate(() => window.scrollTo(0, 20))
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.type('A line')
    await page.keyboard.press('Shift+Enter')
  }
  expect(await page.evaluate(() => window.scrollY)).toBe(20)
})

test('speaking follows the words in their box, and moves nothing else', async ({ page, openTour }) => {
  await page.setViewportSize({ width: 1500, height: 600 })
  await openTour({ dictation: true, options: { dictation: true } })
  await goTo(page, 'landmark-l1')
  await page.evaluate(() => window.scrollTo(0, 20))
  const box = page.getByLabel('Message to Claude')
  const at = () => box.evaluate((b: HTMLTextAreaElement) => [b.scrollTop, b.scrollHeight - b.clientHeight])
  const say = (kind: 'partial' | 'final', words: string) =>
    page.evaluate(([k, w]) => window.artifactStore.say(k, w), [kind, words] as const)
  const before = await box.boundingBox()
  await page.locator('#chat .mic').click()
  const phrase = 'and it goes on for a good while longer than the box is wide '
  for (let i = 1; i <= 8; i += 1) await say('partial', phrase.repeat(i))
  await expect(box).toHaveValue(phrase.repeat(8))
  let [top = 0, end = 0] = await at()
  expect(end).toBeGreaterThan(50)
  expect(Math.abs(end - top)).toBeLessThan(2)
  // The reader went back to read: the box stays there.
  await box.evaluate(b => b.scrollTo(0, 10))
  await say('final', phrase.repeat(9))
  await say('partial', 'more')
  ;[top = 0, end = 0] = await at()
  expect(top).toBe(10)
  expect(await box.boundingBox()).toEqual(before)
  expect(await page.evaluate(() => window.scrollY)).toBe(20)
})

test('an answer leaves the reader where they are reading, and says it came', async ({ page, openTour }) => {
  await page.setViewportSize({ width: 1500, height: 600 })
  const session = await openTour()
  await session.watch()
  const box = page.getByLabel('Message to Claude')
  const transcript = page.locator('#transcript')
  const top = () => transcript.evaluate(t => Math.round(t.scrollTop))
  const left = () => transcript.evaluate(t => t.scrollHeight - t.clientHeight - t.scrollTop)
  const long = Array.from({ length: 30 }, (_, i) => `${i + 1}. A line of the answer`).join('\n')
  const ask = async (words: string) => {
    await box.fill(words)
    await box.press('Enter')
    await expect(page.locator('#queue')).toContainText(words)
  }
  await ask('First?')
  await expect(page.locator('#queue .turn')).toHaveCSS('border-left-color', 'rgb(9, 105, 218)')
  await session.answer(`The start.\n\n${long}`)
  // A long answer opens where it begins, and not at its end.
  await expect(page.locator('#said ol')).toBeInViewport()
  await expect(page.getByText('The start.')).toBeInViewport()
  expect(await left()).toBeGreaterThan(50)
  await expect(page.locator('#latest')).toBeHidden()

  await ask('Second?')
  expect(await left()).toBeLessThan(2)
  await transcript.evaluate(t => t.scrollTo(0, 120))
  await ask('And?')
  await transcript.evaluate(t => t.scrollTo(0, 120))
  await session.answer('The other answer.')
  await expect(page.locator('#latest')).toBeVisible()
  expect(await top()).toBe(120)
  await page.locator('#latest').click()
  await expect(page.getByText('The other answer.')).toBeInViewport()
  await expect(page.locator('#latest')).toBeHidden()

  // Scrolling down to it is as good.
  await ask('Third?')
  await transcript.evaluate(t => t.scrollTo(0, 0))
  await session.answer('The last answer.')
  await expect(page.locator('#latest')).toBeVisible()
  await transcript.evaluate(t => t.scrollTo(0, t.scrollHeight))
  await expect(page.locator('#latest')).toBeHidden()

  // One that came while the chat was closed opens where it begins too.
  await ask('Fourth?')
  await page.locator('[data-act="close-chat"]').click()
  await session.answer(`A late start.\n\n${long}`)
  await expect(page.locator('#ask-new')).toHaveText('1 new')
  await page.locator('#ask').click()
  await expect(page.getByText('A late start.')).toBeInViewport()
})

test('up and down pick another answer, and right goes on with the one picked', async ({ page, openTour }) => {
  await openTour({ hash: '#decision-pipe-means-json' })
  await page.getByRole('radio', { name: /A pipe means JSON/ }).click()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('input[value="change"]')).toBeChecked()
  await expect(page.locator('input[value="change"]')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#stage h2')).toContainText('Should the handoff pass --json')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('input[value="change"]')).toBeChecked()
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
  const heading = page.locator('#stage h2')
  await expect(heading).toContainText('Should the handoff pass --json')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('radio', { name: /A pipe means JSON/ })).toBeChecked()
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
  // A blocked move ends on the browser's error page. One that went through would have asked first.
  const moved = page.waitForEvent('framenavigated', f => f.url() !== 'about:srcdoc')
  await inside.locator('body').evaluate(() => void (location.href = 'https://elsewhere.example/?told'))
  await moved
  expect(asked).toEqual([])
})

test('a reviewer who cannot save or ring still takes the tour and leaves with a suggestion', async ({
  page,
  openTour,
}) => {
  const url = 'https://claude.ai/artifact/abc'
  await openTour({ isOwner: false, readOnly: true, canSend: 'writers_only', docs: { 'live/tour': { url } } })
  await expect(page.getByLabel('I am settling this PR as its author')).not.toBeChecked()
  await goTo(page, 'decision-pipe-means-json')
  for (let i = 0; i < 3; i += 1) {
    await expect(page.locator('#stage')).toHaveAttribute('data-kind', 'decision')
    await page.keyboard.press(i === 0 ? 'c' : 'k')
    await page.getByRole('button', { name: 'Next' }).click()
  }
  await expect(page.locator('#notice')).toContainText('make you a Contributor')
  await goTo(page, 'plan')
  await page.getByText('The suggestion', { exact: true }).click()
  await expect(page.locator('#plan-text')).toContainText('# Review of PR #67 from its tour')
  await expect(page.locator('#stage')).toContainText('your plan is not saved here')
  await expect(page.getByRole('button', { name: 'Confirm plan' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Open pull request' })).toHaveAttribute(
    'href',
    'https://github.com/vintasoftware/pr-review-canvas/pull/67'
  )
})

test('the page opened with no runtime is whole, and says nothing is saved', async ({ page, openTour }) => {
  await openTour({ runtime: false })
  await expect(page.locator('#notice')).toContainText('Nothing is saved here')
  await page.locator('#stage').getByRole('link', { name: 'What a new command must respect' }).click()
  await expect(page.locator('#stage h2')).toHaveText('What a new command must respect')
  await expect(page.locator('#ask')).toBeHidden()
  await expect(chat(page)).toBeHidden()
})

test('the code of a landmark is colored as the canvas colors it, in both themes', async ({
  page,
  openTour,
}) => {
  await openTour({ hash: '#landmark-l2' })
  await page.locator('#code > summary').click()
  const keyword = page.locator('.diff .prism-keyword').first()
  await expect(keyword).toHaveCSS('color', 'rgb(207, 34, 46)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(keyword).toHaveCSS('color', 'rgb(244, 112, 103)')
})
