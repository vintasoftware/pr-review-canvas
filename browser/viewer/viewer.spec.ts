import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BASE_SHA,
  GH_PULL,
  HEAD_SHA,
  MARKDOWN_BLOBS,
  MARKDOWN_DIFF,
  markdownArtifact,
  publishedSyntheticArtifact,
  SYNTHETIC_DIFF,
} from '../../src/testing/synthetic.js'
import type { Page } from '@playwright/test'
import { LONG_DIFF, longArtifact, middleLine, settle as atRest, staysAt, wheel } from '../long-canvas.js'
import { canvasComment, expect, ghStatus, test, VIEWER_BUILD_DIRS } from './fixtures.js'

const reviewed = (text: string) => `${text} layers reviewed`

// Most cases read anonymously, with sign-in off; "with sign-in required" runs the default build.
test.use({ build: 'anonymous' })

test.describe('with sign-in required', () => {
  test.use({ build: 'required' })

  test('asks the reader to sign in, and sends GitHub nothing before they do', async ({
    page,
    open,
    github,
    signIn,
  }) => {
    github.comment(canvasComment())
    await open('acme/widgets/42')
    await expect(
      page.getByText('Open the canvas shared on acme/widgets#42 once you sign in with GitHub')
    ).toBeVisible()
    await expect(page.getByText('Sign in with GitHub to open a pull request.')).toBeVisible()
    await expect(page.getByLabel('Pull request')).toHaveCount(0)
    expect(github.requests).toEqual([])

    await page.getByRole('button', { name: 'sign in with GitHub' }).click()
    await expect(page.getByText(reviewed('0 of 1'))).toBeVisible()
    await expect(page.getByText('Signed in to GitHub as @reviewer.')).toBeVisible()
    expect(github.requests.length).toBeGreaterThan(0)
    expect(github.requests.every(r => r.authorization === `Bearer ${signIn.token}`)).toBe(true)

    await page.getByRole('button', { name: 'sign out' }).click()
    await expect(page.getByRole('button', { name: 'sign in with GitHub' })).toBeVisible()
    await expect(page.getByText('Reading anonymously')).toHaveCount(0)
    // Signing out ends the token on GitHub too, not only in this tab.
    expect(signIn.revoked).toEqual([signIn.token])
  })

  test('takes the reader back to sign-in when GitHub refuses the token, never reading anonymously', async ({
    page,
    open,
    github,
    signedIn,
  }) => {
    await signedIn()
    github.routes['repos/acme/widgets/pulls/42'] = ghStatus(401, 'Bad credentials')
    await open('acme/widgets/42')
    await expect(page.getByRole('alert')).toHaveText('Your GitHub sign-in ended. Sign in again.')
    await expect(page.getByRole('button', { name: 'sign in with GitHub' })).toBeVisible()
    expect(github.requests.every(r => r.authorization !== null)).toBe(true)
  })
})

test('asks for a pull request and says which address it could not read', async ({ page, open }) => {
  await open()
  await expect(page.getByRole('heading', { name: 'PR review canvas viewer' })).toBeVisible()

  await page.getByLabel('Pull request').fill('not a pull request')
  await page.getByRole('button', { name: 'open' }).click()
  await expect(page.getByRole('alert')).toHaveText(
    '"not a pull request" is not a GitHub pull request; use owner/repo/123 or its URL'
  )

  await page.getByLabel('Pull request').fill('https://github.com/acme/widgets/pull/42/files')
  await page.getByRole('button', { name: 'open' }).click()
  await expect(page).toHaveTitle('PR #42 · acme/widgets · review canvas')
})

test('opens the canvas comment the author shared, under the CSP Pages sends', async ({
  page,
  open,
  github,
}) => {
  github.comment(canvasComment())
  const document = page.waitForResponse(response => new URL(response.url()).search.startsWith('?pr='))
  await open('acme/widgets#42')

  const csp = (await document).headers()['content-security-policy']
  expect(csp).toContain("script-src 'self'")
  expect(csp).toContain('connect-src')
  await expect(page.locator('section.layer[data-layer="run-path"]')).toContainText('Run path')
  await expect(page.getByText(reviewed('0 of 1'))).toBeVisible()
  await expect(page.getByText('Reading anonymously: public pull requests only.')).toBeVisible()
  await expect(page.getByText(/^pr-review \d+\.\d+\.\d+\S*\+[0-9a-f]{7}$/)).toBeVisible()
  // The viewer serves no project page: the project's name links to its repository.
  await expect(page.getByTitle("This project's home page")).toHaveAttribute(
    'href',
    'https://github.com/acme/widgets'
  )
  // Anonymous: every call went without a token, and nothing was written.
  expect(github.requests.every(r => r.authorization === null && r.method === 'GET')).toBe(true)
})

test('renders a Markdown file whole, read from GitHub at both commits of its diff', async ({
  page,
  open,
  github,
}) => {
  github.comment(canvasComment({ artifact: markdownArtifact() }))
  github.routes[`diff:${BASE_SHA}...${HEAD_SHA}`] = SYNTHETIC_DIFF + MARKDOWN_DIFF
  for (const [commitAndPath, text] of Object.entries(MARKDOWN_BLOBS)) {
    github.routes[`file:${commitAndPath}`] = text
  }
  await open('acme/widgets#42')

  const file = page.locator('article.file[data-path="docs/guide.md"]')
  await file.getByRole('button', { name: 'Show the rendered file' }).click()
  await expect(file.locator('table.diff')).toBeHidden()
  await expect(file.getByRole('group', { name: 'Removed' })).toHaveText('Install it with npm.')
  await expect(file.getByRole('group', { name: 'Added' }).first()).toHaveText('Install it with pnpm.')
  // The diagram the change adds is drawn under the viewer's Content Security Policy.
  await expect(file.getByRole('group', { name: 'Added' }).locator('svg.flowchart')).toContainText('install')
  expect(github.requests.filter(r => r.path.includes('/contents/')).map(r => r.path)).toEqual([
    'repos/acme/widgets/contents/docs/guide.md',
    'repos/acme/widgets/contents/docs/guide.md',
  ])
})

test('keeps the line being read through a refresh and a reload, and returns to it with Back', async ({
  page,
  open,
  github,
}) => {
  github.comment(canvasComment({ artifact: longArtifact(publishedSyntheticArtifact()) }))
  github.routes[`diff:${BASE_SHA}...${HEAD_SHA}`] = LONG_DIFF
  await open('acme/widgets#42')
  await page.locator('nav.rail a[href="#layer-second"]').click()
  await atRest(page)
  await wheel(page, 1500)
  const { selector, top } = await middleLine(page)
  await page.evaluate(() => document.querySelector<HTMLElement>('#refresh')!.click())
  await atRest(page)
  await staysAt(page, selector, top)
  await page.reload()
  await expect(page.locator(selector)).toBeInViewport()
  await atRest(page)
  await staysAt(page, selector, top)
  await page.locator('nav.rail a[href="#layer-other"]').click()
  await atRest(page)
  await page.goBack()
  await atRest(page)
  await staysAt(page, selector, top)
})

test('links an image uploaded to the description, without fetching it', async ({ page, open, github }) => {
  const asset = 'https://github.com/user-attachments/assets/2a6e5866-7fe3-432b-9f1e-ed72d811c596'
  github.routes['repos/acme/widgets/pulls/42'] = {
    ...GH_PULL,
    body: `Before and after:\n\n<img alt="Screenshot" src="${asset}" />`,
  }
  github.comment(canvasComment())
  const fetched: string[] = []
  page.on('request', request => {
    if (request.url() === asset) fetched.push(request.url())
  })
  await open('acme/widgets/42')

  // The page links a GitHub image, as the local app does; the fixture fails the test on any CSP error.
  await page.getByText('PR description').click()
  await expect(page.getByRole('link', { name: 'View image on GitHub: Screenshot' })).toHaveAttribute(
    'href',
    asset
  )
  expect(fetched).toEqual([])
})

test('shows how to make a canvas when the pull request has none', async ({ page, open }) => {
  await open('acme/widgets/42')
  await expect(page.getByText('No review canvas for this PR yet')).toBeVisible()
  await expect(page.getByText('/pr-review-canvas 42')).toBeVisible()
})

test('words a pull request it cannot read for the viewer, with no local app to point at', async ({
  page,
  open,
}) => {
  await open('acme/private/7')
  const card = page.locator('section.error-card')
  await expect(card).toContainText('acme/private#7 was not found, or is not public')
  await expect(card).toContainText('Check the owner, the repository, and the number.')
  await expect(card).not.toContainText('clone')
  await expect(page.locator('footer')).toContainText('hosted viewer')
  await expect(page.locator('footer')).not.toContainText('local review app')
})

test("skips a stranger's canvas comment and names who posted it", async ({ page, open, github }) => {
  github.comment(canvasComment({ login: 'mallory', association: 'NONE' }))
  await open('acme/widgets/42')

  await expect(page.locator('.banner')).toContainText(
    "is by @mallory, who is neither the pull request's author nor an owner, member, or collaborator of acme/widgets; skipped"
  )
  await expect(page.getByText('No review canvas for this PR yet')).toBeVisible()
})

test('takes the canvas from a collaborator who did not open the pull request', async ({
  page,
  open,
  github,
}) => {
  github.comment(canvasComment({ login: 'teammate', association: 'COLLABORATOR' }))
  await open('acme/widgets/42')
  await expect(page.getByText(reviewed('0 of 1'))).toBeVisible()
  await expect(page.locator('.banner')).toHaveCount(0)
})

test("says when GitHub's anonymous rate limit is used up", async ({ page, open, github }) => {
  github.routes['repos/acme/widgets/pulls/42'] = ghStatus(403, 'API rate limit exceeded', {
    'x-ratelimit-remaining': '0',
    'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600),
  })
  await open('acme/widgets/42')
  await expect(
    page.getByText(/anonymous rate limit of 60 requests an hour is used up; sign in, or wait until/)
  ).toBeVisible()
  // GitHub's words only: the page runs no CLI to name.
  await expect(page.locator('section.error-card')).not.toContainText('gh api')
})

test('keeps the diff layout the reader chose in this browser, where no settings file is', async ({
  page,
  open,
  github,
}) => {
  github.comment(canvasComment())
  await open('acme/widgets/42')
  await page.locator('#diff-layout-toggle').click()
  await expect(page.locator('#diff-layout-toggle')).toHaveAttribute('data-layout', 'split')
  await expect(page.getByText(/could not save/)).toHaveCount(0)

  await page.reload()
  await expect(page.locator('#diff-layout-toggle')).toHaveAttribute('data-layout', 'split')
})

test('keeps the Reading settings in this browser, across a reload and a new sign-in', async ({
  page,
  open,
  github,
  signIn: _signIn,
}) => {
  github.comment(canvasComment())
  await open('acme/widgets/42')
  await page.getByRole('button', { name: 'sign in with GitHub' }).click()
  await expect(page.getByText('Signed in to GitHub as @reviewer.')).toBeVisible()

  await page.locator('#settings').click()
  const dialog = page.locator('#settings-dialog')
  // The viewer reads no project config: the Reading tab is the dialog.
  await expect(dialog.getByRole('tab')).toHaveText(['Reading'])
  await dialog.getByLabel('Hide code by default').selectOption('aggressive')
  await dialog.getByLabel('Show layers').selectOption('one')
  await dialog.getByLabel('Start collapsed').check()
  await dialog.getByLabel('Point colors').selectOption('action')
  await dialog.getByRole('button', { name: 'save' }).click()
  await expect(dialog).toBeHidden()

  const saved = async () => {
    await expect(page.locator('#fold-level')).toHaveValue('aggressive')
    await page.locator('#settings').click()
    await expect(dialog.getByLabel('Show layers')).toHaveValue('one')
    await expect(dialog.getByLabel('Start collapsed')).toBeChecked()
    await expect(dialog.getByLabel('Point colors')).toHaveValue('action')
    await dialog.getByRole('button', { name: 'close' }).click()
  }
  await page.reload()
  await saved()

  // Sign-out reloads the page once GitHub has revoked the token.
  const reloaded = page.waitForEvent('load')
  await page.getByRole('button', { name: 'sign out' }).click()
  await reloaded
  await page.getByRole('button', { name: 'sign in with GitHub' }).click()
  await expect(page.getByText('Signed in to GitHub as @reviewer.')).toBeVisible()
  await saved()
})

test('lets the author resolve a point from one tab at a time, which another tab can take over', async ({
  page,
  open,
  github,
  signedIn,
}) => {
  github.login = 'octocat'
  await signedIn()
  github.comment(canvasComment())
  github.routes['repos/acme/widgets/issues/comments/3001'] = canvasComment()
  await open('acme/widgets/42')
  const settle = page.locator('section.layer li.finding [data-act="point-settle"]').first()
  const fingerprint = await settle.getAttribute('data-fingerprint')
  await settle.click()
  const card = page.locator(`section.layer li.finding[data-fingerprint="${fingerprint}"]`)
  await card.locator('textarea').fill('Covered by the run() test.')
  // The reason posted on the line is a unit case (viewer-api.test.ts).
  await card.locator('input[name="settle-comment"]').uncheck()
  const shared = page.waitForRequest(r => r.method() === 'PATCH' && r.url().endsWith('/issues/comments/3001'))
  await card.locator('[data-act="settle-save"]').click()
  await expect(page.locator('.toast')).toContainText('canvas comment is updated')
  await expect(card).toHaveAttribute('data-status', 'resolved')
  const text = (JSON.parse((await shared).postData() ?? '{}') as { body: string }).body
  expect(text).toContain('PR Review Canvas for commit')

  // A second tab of this browser, signed in by the same session, reads the shared canvas and
  // leaves resolving to the first.
  github.comment({ ...canvasComment(), body: text })
  const second = await page.context().newPage()
  await second.route('https://api.github.com/**', route => github.handle(route))
  await second.goto(page.url())
  const elsewhere = 'Resolving points is open in another tab of this browser.'
  await expect(second.getByText(elsewhere)).toBeVisible()
  await expect(second.locator('.point-statuses')).toContainText('1 resolved by the author')
  await expect(second.locator('[data-act="point-settle"]')).toHaveCount(0)

  await second.getByRole('button', { name: 'resolve here' }).click()
  await expect(second.getByText(elsewhere)).toBeHidden()
  await expect(second.locator('section.layer li.finding [data-act="point-settle"]').first()).toBeVisible()
  // The first tab hears of it, and stops offering resolve.
  await expect(page.getByText(elsewhere)).toBeVisible()
  await expect(page.locator('[data-act="point-settle"]')).toHaveCount(0)
  await second.close()
})

/** Every localStorage key and value the page wrote, as one text. */
const localStorageText = (page: Page) => page.evaluate(() => JSON.stringify(localStorage))

/** The names a review of acme/widgets#42 by @reviewer must not leave readable in localStorage. */
const READABLE_NAMES = [
  'acme',
  'widgets',
  '/42',
  '#42',
  'reviewer',
  'run-path',
  'src/app.ts',
  'src_app_ts',
  'src/app.test.ts',
  'src_app_test_ts',
]

test('keeps review marks in this browser across a reload and a new canvas, naming nothing in localStorage', async ({
  page,
  open,
  github,
  signedIn,
}) => {
  await signedIn()
  github.comment(canvasComment())
  await open('acme/widgets/42')
  const dismiss = page.locator('section.layer li.finding [data-act="point-dismiss"]').first()
  await expect(dismiss).toBeVisible()
  // The login is asked once per token: no mark waits on GitHub before it is stored.
  const askedLogin = () => github.requests.filter(r => r.path === 'user').length
  const loginAsks = askedLogin()
  await dismiss.click()
  await page.locator('article.file[data-path="src/app.ts"]').first().scrollIntoViewIfNeeded()
  await page.locator('[data-act="thread-hide"]').first().click()
  await expect(page.getByText('1 hidden thread')).toBeVisible()
  const testFile = page.locator('#file-src_app_test_ts input[data-reviewed]')
  await testFile.check()
  await page.locator('#layer-run-path [data-act="mark-layer"]').first().click()
  await expect(page.getByText(reviewed('1 of 1'))).toBeVisible()
  // The header counts the mark at once; the toast comes once it is stored.
  await expect(page.locator('.toast')).toHaveText('layer marked reviewed')
  expect(askedLogin()).toBe(loginAsks)

  const stored = await localStorageText(page)
  expect(stored).toMatch(/pr-review-viewer:state:[0-9a-f]{64}/)
  for (const name of READABLE_NAMES) expect(stored).not.toContain(name)

  await page.reload()
  await expect(page.getByText(reviewed('1 of 1'))).toBeVisible()
  // The dismissal reads back too: one point fewer is open.
  await expect(page.getByText('2 open attention points')).toBeVisible()

  // A push that changes src/app.ts only, and a canvas generated from one this browser never opened.
  const pushed = 'd'.repeat(40)
  github.routes['repos/acme/widgets/pulls/42'] = { ...GH_PULL, head: { ...GH_PULL.head, sha: pushed } }
  github.routes[`repos/acme/widgets/compare/main...${pushed}`] = { merge_base_commit: { sha: BASE_SHA } }
  github.routes[`diff:${BASE_SHA}...${pushed}`] = SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')
  const artifact = publishedSyntheticArtifact()
  github.comment(
    canvasComment({
      id: 3002,
      headSha: pushed,
      artifact: { ...artifact, pr: { ...artifact.pr, headSha: pushed }, basisCanvasSha: 'c'.repeat(40) },
    })
  )
  await page.locator('#refresh').click()
  await expect(page.getByText('Review progress carried over.')).toBeVisible()
  // The test file's diff did not change, so its mark followed; the layer's src/app.ts did.
  await expect(testFile).toBeChecked()
  await expect(page.getByText(reviewed('0 of 1'))).toBeVisible()
  // A mark made on the new canvas joins the ones that followed.
  await page.locator('#file-src_app_ts input[data-reviewed]').check()
  await expect(page.locator('.toast')).toHaveText('file marked reviewed')
  await expect(testFile).toBeChecked()
  const carried = await localStorageText(page)
  for (const name of READABLE_NAMES) expect(carried).not.toContain(name)
})

test("keeps the drafts as the reader's pending review on GitHub, and nowhere in the browser", async ({
  page,
  open,
  github,
  signedIn,
}) => {
  await signedIn()
  github.comment(canvasComment())
  // The first draft starts review 7001 on GitHub; submitting it answers as GitHub does.
  github.routes['repos/acme/widgets/pulls/42/reviews/7001/events'] = {
    id: 7001,
    state: 'COMMENTED',
    html_url: 'https://github.com/acme/widgets/pull/42#pullrequestreview-7001',
  }
  github.routes['repos/acme/widgets/pulls/42/reviews/7001/comments'] = []
  await open('acme/widgets/42')
  const point = page.locator('section.layer li.finding:has([data-act="point-queue"])').first()
  const fingerprint = await point.getAttribute('data-fingerprint')
  await point.locator('[data-act="point-queue"]').click()
  const bar = page.locator('.pending-bar')
  await expect(bar).toContainText('1 pending comment')
  await expect(bar).toContainText('On GitHub, only you see them until you submit.')
  const [held] = github.pending.github.threads.flatMap(t => t.comments.nodes)
  expect(held?.state).toBe('PENDING')

  // The text is GitHub's: neither storage of this browser holds it.
  const words = held!.body.split('\n')[0]!.slice(0, 20)
  expect(await localStorageText(page)).not.toContain(words)
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain(words)

  // A reload reads the draft back from GitHub, still tied to its point.
  await page.reload()
  await expect(bar).toContainText('1 pending comment')
  await expect(page.locator(`li.finding[data-fingerprint="${fingerprint}"]`).first()).toHaveAttribute(
    'data-status',
    'queued'
  )

  await bar.locator('[data-act="pending-finish"]').click()
  const dialog = page.locator('#signoff-dialog')
  const submitted = page.waitForRequest(
    r => r.method() === 'POST' && r.url().endsWith('/reviews/7001/events')
  )
  await dialog.locator('[data-act="signoff-post"]').click()
  expect((await submitted).postDataJSON()).toMatchObject({ event: 'COMMENT' })
  await expect(bar).toBeHidden()
  expect(github.pending.github.review).toBeNull()
})

test('signs in through GitHub with PKCE and reads as the reader', async ({ page, open, github, signIn }) => {
  github.comment(canvasComment())
  await open('acme/widgets/42')
  await page.getByRole('button', { name: 'sign in with GitHub' }).click()

  await expect(page.getByText('Signed in to GitHub as @reviewer.')).toBeVisible()
  // Back on the pull request it started from, with GitHub's code gone from the address.
  await expect(page).toHaveURL(/\?pr=acme%2Fwidgets%2F42$/)
  expect(signIn.verifierMatches()).toBe(true)
  await expect(page.getByText(reviewed('0 of 1'))).toBeVisible()
  const bearer = `Bearer ${signIn.token}`
  expect(github.requests.filter(r => r.authorization === bearer).map(r => r.path)).toContain('user')
  // The token lives in the page's memory: neither storage holds it, and page script cannot read the
  // session cookie.
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  expect(stored).not.toContain(signIn.token)
  expect(await page.evaluate(() => document.cookie)).toBe('')

  // Another tab shares the browser's session, with no sign-in of its own.
  const tab = await page.context().newPage()
  await tab.route('https://api.github.com/**', route => github.handle(route))
  await tab.goto(page.url())
  await expect(tab.getByText('Signed in to GitHub as @reviewer.')).toBeVisible()

  const reloaded = page.waitForEvent('load')
  await page.getByRole('button', { name: 'sign out' }).click()
  await reloaded
  await expect(page.getByText('Reading anonymously: public pull requests only.')).toBeVisible()
  expect(signIn.revoked).toEqual([signIn.token])
  // The other tab is signed out too, on its next load.
  await tab.reload()
  await expect(tab.getByText('Reading anonymously: public pull requests only.')).toBeVisible()
  await tab.close()
})

test('says the sign-in was cancelled when the reader declines on GitHub', async ({ page, open, signIn }) => {
  signIn.outcome = 'deny'
  await open('acme/widgets/42')
  await page.getByRole('button', { name: 'sign in with GitHub' }).click()
  await expect(page.getByRole('alert')).toHaveText('GitHub sign-in was cancelled')
  await expect(page.getByRole('button', { name: 'sign in with GitHub' })).toBeVisible()
})

test('the build carries its headers and no inline script', async () => {
  const headers = await readFile(join(VIEWER_BUILD_DIRS.required, '_headers'), 'utf8')
  expect(headers).toContain("Content-Security-Policy: default-src 'none'")
  expect(headers).toContain("connect-src 'self' https://api.github.com;")
  const index = await readFile(join(VIEWER_BUILD_DIRS.required, 'index.html'), 'utf8')
  expect(index).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
})
