import type { Page } from '@playwright/test'
import { parseUnifiedDiff, toFileEntry } from '../src/git/diff-collector.js'
import type { FakeGit, TestContext } from '../src/testing/fakes.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF, syntheticArtifact } from '../src/testing/synthetic.js'
import { marksOf } from '../static/js/progress.js'
import { expect, test } from './fixtures.js'
import { placeKept, topOf } from './long-canvas.js'

const summary =
  '[File start](#file:src/app.ts) · [Later line](#line:src/app.ts:13) · [Later hunk](#hunk:src/app.ts#2)'

for (const layerView of ['all', 'one', 'points'] as const) {
  for (const target of ['line', 'hunk'] as const) {
    test(`${target} links reveal the later part of a file with ${layerView} layers`, async ({
      page,
      chatServer,
    }) => {
      const server = await chatServer({
        setup: async ({ ctx }) => {
          ctx.fixtureArtifact = { ...syntheticArtifact(), summary }
        },
      })
      await page.goto(server.url)
      if (layerView !== 'all') {
        await page.locator('#settings').click()
        if (layerView === 'points') await page.locator('#set-read-by-points').check()
        else await page.locator('#set-layer-view').selectOption('one')
        await page.locator('[data-act="settings-save"]').click()
        await expect(page.locator('#settings-dialog')).toBeHidden()
      }
      // The one-point view opens on its first stop; the links are in the overview.
      if (layerView === 'points') await page.goto(`${server.url}#overview`)
      // Other starts collapsed, with its diff undrawn.
      await expect(page.locator('#L-src_app_ts-new-13')).toHaveCount(0)
      await page
        .locator('#overview')
        .getByRole('link', { name: target === 'line' ? 'Later line' : 'Later hunk', exact: true })
        .click()
      const destination = page.locator(target === 'line' ? '#L-src_app_ts-new-13' : '#hunk-src_app_ts-2')
      await expect(destination).toHaveClass(/is-target/)
      await expect(destination).not.toHaveClass(/is-approx/)
      await expect(destination).toBeInViewport()
      await expect(page.locator('#layer-other')).toBeVisible()
      if (layerView !== 'all') await expect(page.locator('#layer-run-path')).toBeHidden()
      // In the one-point view the stop that shows the target: the point on that chunk.
      if (layerView === 'points')
        await expect(page.locator('#layer-other')).toHaveAttribute('data-lens', 'point')
      await page.goBack()
      await expect(page).toHaveURL(layerView === 'points' ? `${server.url}#overview` : server.url)
      await expect(page.locator('#overview')).toBeVisible()
      await page.goForward()
      await expect(destination).toBeInViewport()
      // A shared URL must find the same lazy card on a fresh page.
      await page.reload()
      await expect(destination).toHaveClass(/is-target/)
      await expect(destination).toBeInViewport()
    })
  }
}

/** A canvas whose first layer ends with a file of 150 lines, which the overview links to. */
const withLargeFile = async ({ ctx }: TestContext) => {
  const longDiff = [
    'diff --git a/src/large.ts b/src/large.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/large.ts',
    '@@ -0,0 +1,150 @@',
    ...Array.from({ length: 150 }, (_, i) => `+export const value${i + 1} = ${i + 1}`),
    '',
  ].join('\n')
  const git = ctx.git as FakeGit
  git.options.diffs![`${BASE_SHA}..${HEAD_SHA}`] = SYNTHETIC_DIFF + longDiff
  const artifact = syntheticArtifact()
  artifact.files.push(...parseUnifiedDiff(longDiff).map(toFileEntry))
  artifact.layers[0]!.files.push({
    path: 'src/large.ts',
    hunks: ['src_large_ts#1'],
    isTest: false,
    annotations: [],
  })
  artifact.summary = '[Large file](#file:src/large.ts) · [Removed file](#file:src/gone.ts)'
  ctx.fixtureArtifact = artifact
}

for (const skin of ['terminal', 'github']) {
  test(`file links show the start of a tall diff in the ${skin} skin and support Back`, async ({
    page,
    chatServer,
  }) => {
    const server = await chatServer({ setup: withLargeFile })
    await page.goto(`${server.url}?skin=${skin}`)
    const link = page.locator('#overview').getByRole('link', { name: 'Large file', exact: true })
    await expect(link).toBeVisible()
    const before = await page.evaluate(() => scrollY)
    await link.click()
    const card = page.locator('#file-src_large_ts')
    await expect(card).toHaveClass(/is-target/)
    await expect(page.locator('#L-src_large_ts-new-1')).toBeInViewport()
    const top = await card.evaluate(el => el.getBoundingClientRect().top)
    expect(top).toBeGreaterThan(-1)
    expect(top).toBeLessThan(100)
    await page.goBack()
    await expect(page).toHaveURL(`${server.url}?skin=${skin}`)
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(before, 0)
    await page.goForward()
    await expect(page.locator('#L-src_large_ts-new-1')).toBeInViewport()
  })
}

test('Back brings back the scroll the reader left, with the overview scrolled away', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  await page.locator('#layer-run-path').waitFor()
  // The reader scrolls past the overview, then j adds a history entry for the layer it lands on.
  await page.evaluate(() => {
    const overview = document.querySelector('#overview')
    if (overview !== null) window.scrollTo(0, overview.getBoundingClientRect().bottom + window.scrollY + 40)
  })
  await expect(page.locator('#overview')).not.toBeInViewport()
  const before = await page.evaluate(() => window.scrollY)
  await page.keyboard.press('j')
  await expect(page).toHaveURL(/#layer-/)
  await page.goBack()
  await expect(page).toHaveURL(reviewUrl)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(before, 0)
  await expect(page.locator('#overview')).not.toBeInViewport()
})

const railLink = (page: Page, id: string) => page.locator(`nav.rail a[href="#${id}"]`)

for (const [view, settings] of Object.entries({
  'all the layers': { layerView: 'all' },
  'one layer at a time': { layerView: 'one' },
  'one point at a time': { readByPoints: true },
} as const)) {
  test.describe(view, () => {
    test.use({ settings })

    test('g o names the overview in the address, once, and Back returns to the place left', async ({
      page,
      reviewUrl,
    }) => {
      const overview = page.locator('#overview')
      const goToOverview = async () => {
        await page.keyboard.press('g')
        await page.keyboard.press('o')
        await expect(page).toHaveURL(/#overview$/)
        await expect(overview).toBeInViewport()
        // The bar over the overview leads on from it, so it stays on screen.
        if (view !== 'all the layers') await expect(page.locator('#stop-nav')).toBeInViewport({ ratio: 0.9 })
      }
      await page.goto(reviewUrl)
      await railLink(page, 'layer-run-path').click()
      await expect(page).toHaveURL(/#layer-run-path$/)
      await page.keyboard.press('j')
      await expect(page).toHaveURL(/#layer-other$/)
      await goToOverview()
      // The key and the link still go to it from further down, and leave nothing more to undo.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await goToOverview()
      await railLink(page, 'overview').click()
      await expect(overview).toBeInViewport()

      await page.goBack()
      await expect(page).toHaveURL(/#layer-other$/)
      await expect(page.locator('#layer-other')).toBeInViewport()
      await page.goBack()
      await expect(page).toHaveURL(/#layer-run-path$/)
      await expect(page.locator('#layer-run-path')).toBeInViewport()
      await page.goForward()
      await page.goForward()
      await expect(page).toHaveURL(/#overview$/)
      await page.reload()
      await expect(overview).toBeInViewport()
    })
  })
}

test('j and k back to the layer the address names leave nothing for Back to undo', async ({
  page,
  reviewUrl,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'viewport is fixed')
  // A low window, so one layer is off screen while the reader is at the top of the other.
  await page.setViewportSize({ width: 1440, height: 500 })
  await page.goto(reviewUrl)
  const scrollTo = (id: string) => page.locator(`#${id}`).evaluate(el => el.scrollIntoView())
  await page.locator('#layer-run-path').waitFor()
  await page.keyboard.press('j')
  await expect(page).toHaveURL(/#layer-run-path$/)
  await scrollTo('layer-other')
  await page.keyboard.press('k')
  await expect(page.locator('#layer-run-path')).toBeFocused()
  await page.keyboard.press('j')
  await expect(page).toHaveURL(/#layer-other$/)
  await scrollTo('layer-run-path')
  await page.keyboard.press('j')
  await expect(page.locator('#layer-other')).toBeInViewport()
  await page.goBack()
  await expect(page).toHaveURL(/#layer-run-path$/)
  await page.goBack()
  await expect(page).toHaveURL(reviewUrl)
})

/** Waits until the start of an element is on screen, with nothing over it, such as a file's sticky header. */
const startsInSight = (page: Page, selector: string) =>
  expect
    .poll(() =>
      page.locator(selector).evaluate(el => {
        const { left, top } = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(left + 4, top + 4))
      })
    )
    .toBe(true)

test('links and a proposed comment go to a place after a long file that is not drawn yet, and stay on it', async ({
  page,
  chatServer,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'viewport is fixed')
  // A window this high still shows the end of the long file.
  await page.setViewportSize({ width: 1440, height: 900 })
  const proposal = JSON.stringify({ path: 'src/new.ts', line: 1, body: 'Name it.' })
  const { url } = await chatServer({
    setup: withLargeFile,
    runner: {
      script: [
        { type: 'chunk', text: `\`\`\`comment\n${proposal}\n\`\`\`` },
        { type: 'done', stopReason: 'end_turn' },
      ],
    },
  })
  await page.goto(url)
  await page.locator('#msg').fill('Propose a comment')
  await page.locator('#chat-send').click()
  // Saved with the chat, so it is there on each visit.
  const edit = page.locator('.proposed [data-act="proposed-edit"]')
  await expect(edit).toBeVisible()
  const otherMark = page.locator('nav.rail a.mk.other').first()
  for (const [link, target] of [
    [railLink(page, 'layer-other'), '#layer-other-h'],
    [page.getByRole('link', { name: 'Removed file', exact: true }), '#file-src_gone_ts-h'],
    [otherMark, '#layer-other article[data-path="src/app.ts"] h3'],
    [edit, '#layer-other .composer-box textarea'],
  ] as const) {
    await page.goto('about:blank')
    await page.goto(url)
    if (link === otherMark) await page.locator('nav.rail [data-view="files"]').click()
    await expect(page.locator('#L-src_large_ts-new-150')).toHaveCount(0)
    await link.click()
    await expect(page.locator('#L-src_large_ts-new-150')).toBeAttached()
    await startsInSight(page, target)
  }
})

test.describe('the page opens where the address says', () => {
  // A low window leaves every target off screen while the page is at its top.
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport is fixed')
    await page.setViewportSize({ width: 1440, height: 500 })
  })
  const overview = (page: Page) => page.locator('#overview')
  /** Refreshes the page in place, scrolled to `y`, and waits until the canvas is drawn again. */
  const refreshAt = async (page: Page, y: number) => {
    await page.evaluate(top => window.scrollTo(0, top), y)
    await placeKept(page)
    await page.evaluate(() => {
      document.querySelector('main')?.setAttribute('data-before-refresh', '')
      // A click of the mouse would scroll to the button first.
      document.querySelector<HTMLElement>('#refresh')?.click()
    })
    await expect(page.locator('main[data-before-refresh]')).toHaveCount(0)
  }

  test.describe('with all the layers', () => {
    for (const [hash, target] of [
      ['#layer-run-path', '#layer-run-path-h'],
      ['#layer-other', '#layer-other-h'],
      ['#point-p-1', '#point-p-1'],
      ['#point-p-2', 'tr.ifind[data-fingerprint="fp-2"]'],
      ['#file-src_new_name_ts', '#file-src_new_name_ts-h'],
    ] as const) {
      test(`${hash}, on a visit, a reload, and Back from another page, until the reader scrolls on`, async ({
        page,
        reviewUrl,
      }) => {
        await page.goto(reviewUrl + hash)
        await startsInSight(page, target)
        await page.reload()
        await startsInSight(page, target)
        await page.goto('about:blank')
        await page.goBack()
        await startsInSight(page, target)
        // Then a reload stays where the reader is.
        await page.evaluate(() => window.scrollTo(0, 0))
        await placeKept(page)
        await page.reload()
        await expect(page.locator(target)).toBeAttached()
        await expect(page.locator(target)).not.toBeInViewport()
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
      })
    }

    test('a target near the end of the page, once the file before it has drawn', async ({
      page,
      chatServer,
    }) => {
      // The target cannot reach the top of this window, so the file before it is on screen, and draws.
      await page.setViewportSize({ width: 1440, height: 900 })
      const server = await chatServer({ setup: withLargeFile })
      for (const [hash, target] of [
        ['#layer-other', '#layer-other-h'],
        ['#point-p-2', 'tr.ifind[data-fingerprint="fp-2"]'],
        ['#file-src_new_ts', '#file-src_new_ts-h'],
        ['#layer:other', '#layer-other-h'],
        ['#file:src/gone.ts', '#file-src_gone_ts-h'],
        ['#line:src/app.ts:13', '#L-src_app_ts-new-13'],
      ] as const) {
        await page.goto('about:blank')
        await page.goto(server.url + hash)
        await expect(page.locator('#L-src_large_ts-new-150')).toBeAttached()
        await startsInSight(page, target)
      }
    })

    test('the keys go on from there, and a refresh in place keeps the scroll', async ({
      page,
      reviewUrl,
    }) => {
      await page.goto(reviewUrl + '#layer-run-path')
      await expect(page.locator('#layer-run-path')).toBeFocused()
      await page.keyboard.press('n')
      await expect(page.locator('#file-src_app_ts')).toBeFocused()
      await refreshAt(page, 0)
      await expect(overview(page)).toBeInViewport()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    })

    for (const [hash, target] of [
      ['#layer:other', '#layer-other-h'],
      ['#file:src/gone.ts', '#file-src_gone_ts-h'],
      ['#line:src/app.ts:13', '#L-src_app_ts-new-13'],
    ] as const) {
      test(`${hash}, and a refresh in place keeps the scroll`, async ({ page, reviewUrl }) => {
        await page.goto(reviewUrl + hash)
        await startsInSight(page, target)
        await refreshAt(page, await page.evaluate(() => window.scrollY))
        await startsInSight(page, target)
        await refreshAt(page, 200)
        await expect(page.locator('#layer-other')).toBeAttached()
        expect(await page.evaluate(() => window.scrollY)).toBe(200)
      })
    }

    for (const [hash, target] of [
      ['#layer-other', '#layer-other-h'],
      ['#file:src/gone.ts', '#file-src_gone_ts-h'],
    ] as const) {
      test(`${hash}, once the reader opens an outdated canvas`, async ({ page, reviewUrl }) => {
        await page.route(/\/api\/prs\/42(?:\?.*)?$/, async route => {
          const response = await route.fetch()
          const bundle = await response.json()
          const stale = {
            canvasHeadSha: bundle.pr.headSha,
            currentHeadSha: 'b'.repeat(40),
            relation: 'ancestor',
          }
          await route.fulfill({ response, json: { ...bundle, status: 'stale', stale } })
        })
        await page.goto(reviewUrl + hash)
        await page.locator('#view-stale').click()
        await expect(page.locator(target)).toBeInViewport()
      })
    }

    test('at its top without an address, and for one that names nothing on the canvas', async ({
      page,
      reviewUrl,
    }) => {
      for (const hash of ['', '#nowhere', '#main']) {
        await page.goto('about:blank')
        await page.goto(reviewUrl + hash)
        await expect(page.locator('#layer-run-path')).toBeAttached()
        await expect(overview(page)).toBeInViewport()
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
      }
    })
  })

  test.describe('one layer at a time', () => {
    test.use({ settings: { layerView: 'one' } })

    test('on a layer under its bar, as its link does, and on a point or a file inside its layer', async ({
      page,
      reviewUrl,
    }) => {
      await page.goto(reviewUrl + '#layer-other')
      await expect(page.locator('#layer-other-h')).toBeInViewport()
      await expect.poll(async () => Math.abs(await topOf(page, '#stop-nav'))).toBeLessThan(2)
      for (const id of ['point-p-1', 'file-src_new_name_ts']) {
        await page.goto('about:blank')
        await page.goto(`${reviewUrl}#${id}`)
        await expect(page.locator(`#${id}`)).toBeInViewport()
        await expect(overview(page)).toBeHidden()
      }
    })
  })

  test.describe('one point at a time', () => {
    test.use({ settings: { readByPoints: true } })

    test('on a stop from the top of the page, or on the row of a point further down', async ({
      page,
      reviewUrl,
    }) => {
      await page.goto(reviewUrl + '#layer-other')
      await expect(page.locator('#layer-other')).toHaveAttribute('data-lens', 'layer')
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      await page.goto('about:blank')
      await page.goto(reviewUrl + '#point-p-2')
      await expect(page.locator('tr.ifind[data-fingerprint="fp-2"]')).toBeInViewport()
    })

    test('in the layers, on a file that no stop shows', async ({ page, reviewUrl }) => {
      await page.goto(reviewUrl + '#file-src_new_name_ts')
      await expect(page.locator('#file-src_new_name_ts')).toBeFocused()
      await expect(page.locator('#file-src_new_name_ts-h')).toBeInViewport()
      await expect(page.locator('[data-lens]')).toHaveCount(0)
    })
  })
})

test.describe('the address names something inside a reviewed layer, which opens folded', () => {
  for (const [view, settings] of Object.entries({
    'all the layers': { layerView: 'all' },
    'one layer at a time': { layerView: 'one' },
    'one point at a time': { readByPoints: true },
  } as const)) {
    test(view, async ({ page, chatServer }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'viewport is fixed')
      await page.setViewportSize({ width: 1440, height: 500 })
      const { files, layers } = syntheticArtifact()
      const every = marksOf(
        layers.flatMap(l => l.files),
        files
      )
      const { url } = await chatServer({
        setup: async ({ ctx }) => {
          await ctx.settings.write(settings)
          const canvas = { headSha: HEAD_SHA, mergeBaseSha: BASE_SHA }
          await ctx.state.setReviewed(42, every, true, { canvas })
        },
      })
      for (const [hash, target] of [
        ['#point-p-1', '#point-p-1'],
        ['#point-p-2', 'tr.ifind[data-fingerprint="fp-2"]'],
        ['#file-src_new_name_ts', '#file-src_new_name_ts .diff-host table'],
        ['#file:src/new-name.ts', '#file-src_new_name_ts .diff-host table'],
        ['#line:src/app.ts:4', '#L-src_app_ts-new-4'],
      ] as const) {
        // One point at a time, a card's own address opens its layer's stop, reviewed or not.
        if (view === 'one point at a time' && hash.startsWith('#file-')) continue
        await page.goto('about:blank')
        await page.goto(url + hash)
        await expect(page.locator(target), hash).toBeInViewport()
        await expect(page.locator('#layer-run-path')).toHaveClass(/is-reviewed/)
      }
    })
  }
})

test.describe('a canvas with no attention points, one point at a time', () => {
  test.use({ settings: { readByPoints: true } })

  test('shows the overview and the layers one at a time, for the keys, the rail, Back and Forward', async ({
    page,
    chatServer,
  }) => {
    const server = await chatServer({
      setup: async ({ ctx }) => {
        ctx.fixtureArtifact = { ...syntheticArtifact(), points: [] }
      },
    })
    const sections = page.locator('#overview, pr-layer > section')
    const shows = async (id: string) => {
      await expect(page).toHaveURL(new RegExp(`#${id}$`))
      await expect(page.locator(`#${id}`)).toBeVisible()
      await expect(sections.filter({ visible: true })).toHaveCount(1)
      await expect(railLink(page, id)).toHaveAttribute('aria-current', 'location')
    }
    await page.goto(server.url + '#overview')
    await shows('overview')
    await page.keyboard.press('j')
    await shows('layer-run-path')
    await page.keyboard.press('j')
    await shows('layer-other')
    await page.goBack()
    await shows('layer-run-path')
    await page.keyboard.press('g')
    await page.keyboard.press('o')
    await shows('overview')
    await page.goBack()
    await shows('layer-run-path')

    await railLink(page, 'layer-other').click()
    await shows('layer-other')
    await railLink(page, 'overview').click()
    await shows('overview')
    await page.goBack()
    await shows('layer-other')
    await page.goBack()
    await shows('layer-run-path')
    await page.goForward()
    await page.goForward()
    await shows('overview')
    // The page never left the view, so no note says it did.
    await expect(page.locator('.toast')).toHaveCount(0)
  })

  test('Back to a layer read there goes to it once all the layers show', async ({ page, chatServer }) => {
    const server = await chatServer({
      setup: async ({ ctx }) => {
        // Taller than the screen, so the scroll of a layer shown alone falls on the overview.
        const tall = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')
        ctx.fixtureArtifact = { ...syntheticArtifact(), points: [], summary: tall }
      },
    })
    await page.goto(server.url)
    for (const id of ['layer-run-path', 'layer-other', 'layer-run-path']) {
      await railLink(page, id).click()
      await expect(page.locator(`#${id}`)).toBeVisible()
    }
    await page.locator('#settings').click()
    await page.locator('#set-read-by-points').uncheck()
    await page.locator('[data-act="settings-save"]').click()
    await expect(page.locator('#overview')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/#layer-other$/)
    await page.goBack()
    await expect(page).toHaveURL(/#layer-run-path$/)
    await expect(page.locator('#layer-run-path')).toBeInViewport()
  })
})

test.describe('one layer at a time, then all the layers', () => {
  test.use({ settings: { layerView: 'one' } })

  test('Back returns to the scroll the reader left in a layer first reached one at a time', async ({
    page,
    reviewUrl,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport is fixed')
    await page.setViewportSize({ width: 1440, height: 500 })
    await page.goto(reviewUrl + '#overview')
    await railLink(page, 'layer-run-path').click()
    await railLink(page, 'layer-other').click()
    await page.locator('#settings').click()
    await page.locator('#set-layer-view').selectOption('all')
    await page.locator('[data-act="settings-save"]').click()
    await expect(page.locator('#settings-dialog')).toBeHidden()
    await page.goBack()
    await expect(page).toHaveURL(/#layer-run-path$/)
    await page.evaluate(() => window.scrollTo(0, 0))
    // The address names the layer already, so this adds no entry, but its scroll is now the reader's.
    await page.keyboard.press('j')
    await expect(page.locator('#layer-run-path')).toBeFocused()
    await page.evaluate(() => window.scrollBy(0, 100))
    const left = await page.evaluate(() => window.scrollY)
    await page.keyboard.press('j')
    await expect(page).toHaveURL(/#layer-other$/)
    await page.goBack()
    await expect(page).toHaveURL(/#layer-run-path$/)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(left, 0)
  })
})

test('settings returns keyboard focus to its opener after Escape, close, and save', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  const opener = page.locator('#settings')
  for (const close of ['Escape', 'settings-close', 'settings-save']) {
    await opener.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#settings-dialog')).toBeVisible()
    if (close === 'Escape') await page.keyboard.press('Escape')
    else await page.locator(`[data-act="${close}"]`).click()
    await expect(page.locator('#settings-dialog')).toBeHidden()
    await expect(opener).toBeFocused()
  }
})

test('a key pressed right after settings closes keeps the focus it moved', async ({
  page,
  reviewUrl,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one window is enough')
  await page.goto(reviewUrl)
  await page.locator('#settings').click()
  await page.locator('#settings-dialog').evaluate(
    dialog =>
      new Promise<void>(resolve => {
        dialog.addEventListener('close', () => resolve())
        dialog.querySelector<HTMLElement>('[data-act="settings-close"]')?.click()
        // In the same task as the click, so always before the browser sends the close event.
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }))
      })
  )
  await expect(page.locator('#point-p-1')).toBeFocused()
})

test('refresh protects unfinished text, including edits made while patches are loading', async ({
  page,
  reviewUrl,
}) => {
  await page.goto(reviewUrl)
  const file = page.locator('#file-src_app_ts')
  await file.scrollIntoViewIfNeeded()
  await file.locator('#L-src_app_ts-new-4 .plus').click()
  const editor = file.locator('tr.composer textarea')
  await editor.fill('Keep this unfinished comment')
  page.once('dialog', dialog => dialog.dismiss())
  await page.locator('#refresh').click()
  await expect(page.locator('#refresh')).toBeEnabled()
  await expect(editor).toHaveValue('Keep this unfinished comment')
  // The original screen must still work after cancelling the refresh.
  await file.locator('[data-act="composer-queue"]').click()
  await expect(page.locator('.pending-bar')).toContainText('1 pending comment')
  await page.locator('.toast').click()
  await file.locator('[data-act="pending-edit"]').click()
  const pendingEditor = file.locator('.pending-cmt textarea')
  await pendingEditor.fill('An unsaved edit')
  page.once('dialog', dialog => dialog.dismiss())
  await page.locator('#refresh').click()
  await expect(page.locator('#refresh')).toBeEnabled()
  await expect(pendingEditor).toHaveValue('An unsaved edit')
  page.once('dialog', dialog => dialog.accept())
  await page.locator('#refresh').click()
  await expect(page.locator('#refresh')).toBeEnabled()
  await file.scrollIntoViewIfNeeded()
  await expect(file.locator('.pending-cmt .prose')).toContainText('Keep this unfinished comment')
  await expect(file.locator('textarea')).toHaveCount(0)

  await file.locator('#L-src_app_ts-new-5 .plus').click()
  let release!: () => void
  const waiting = new Promise<void>(resolve => {
    release = resolve
  })
  await page.route('**/api/prs/42/patches', async route => {
    const response = await route.fetch()
    await waiting
    await route.fulfill({ response })
  })
  const request = page.waitForRequest('**/api/prs/42/patches')
  await page.locator('#refresh').click()
  await request
  await editor.fill('Typed during refresh')
  page.once('dialog', dialog => dialog.dismiss())
  release()
  await expect(page.locator('#refresh')).toBeEnabled()
  await expect(editor).toHaveValue('Typed during refresh')
})

for (const activation of ['click', 'Enter'] as const) {
  test(`diagram links preserve history on ${activation}`, async ({ page, chatServer }) => {
    const server = await chatServer({
      setup: async ({ ctx }) => {
        const artifact = syntheticArtifact()
        artifact.layers[0]!.diagram = {
          mermaid: 'flowchart LR\n  A[Later change]',
          links: { A: '#line:src/app.ts:13' },
        }
        ctx.fixtureArtifact = artifact
      },
    })
    await page.goto(server.url)
    const node = page.locator('.diagram-body [data-link]').first()
    await expect(node).toBeVisible()
    if (activation === 'click') await node.click()
    else await node.press('Enter')
    await expect(page).toHaveURL(`${server.url}#line:src/app.ts:13`)
    await expect(page.locator('#L-src_app_ts-new-13')).toBeInViewport()
    await page.goBack()
    await expect(page).toHaveURL(server.url)
    await expect(node).toBeInViewport()
    await page.goForward()
    await expect(page.locator('#L-src_app_ts-new-13')).toBeInViewport()
  })
}

for (const bodyState of ['generated', 'edited', 'posted'] as const) {
  test(`refresh protects only unfinished review bodies: ${bodyState}`, async ({ page, reviewUrl }) => {
    await page.goto(reviewUrl)
    let release!: () => void
    const waiting = new Promise<void>(resolve => {
      release = resolve
    })
    await page.route('**/api/prs/42/patches', async route => {
      const response = await route.fetch()
      await waiting
      await route.fulfill({ response })
    })
    const request = page.waitForRequest('**/api/prs/42/patches')
    await page.locator('#refresh').click()
    await request
    await page.locator('#comment-review').click()
    const dialog = page.locator('#signoff-dialog')
    const post = dialog.locator('[data-act="signoff-post"]')
    await expect(post).toBeEnabled()
    if (bodyState !== 'generated') {
      await page.locator('#signoff-body').fill('My review comment')
    }
    if (bodyState === 'posted') {
      await post.click()
      await expect(page.locator('.toast')).toContainText('review posted')
      await expect(dialog).toBeHidden()
    }
    let confirmations = 0
    page.on('dialog', async prompt => {
      confirmations++
      await prompt.dismiss()
    })
    release()
    await expect(page.locator('#refresh')).toBeEnabled()
    expect(confirmations).toBe(bodyState === 'edited' ? 1 : 0)
    if (bodyState === 'edited') {
      await expect(page.locator('#signoff-body')).toHaveValue('My review comment')
      await dialog.locator('[data-act="signoff-close"]').click()
      await page.locator('#refresh').click()
      await expect(page.locator('#refresh')).toBeEnabled()
      expect(confirmations).toBe(1)
    }
    await expect(dialog).toHaveCount(0)
  })
}

test('refresh stops regeneration polling before waiting for patches', async ({ page, chatServer }) => {
  // Without acpx the page gives the skill command and polls for the canvas it publishes.
  const server = await chatServer({ runner: { acpxVersion: null } })
  await page.clock.install()
  await page.goto(server.url)
  await page.locator('#regenerate').click()
  await page.locator('#regenerate-dialog button[value="close"]').click()
  let release!: () => void
  const waiting = new Promise<void>(resolve => {
    release = resolve
  })
  await page.route('**/api/prs/42/patches', async route => {
    const response = await route.fetch()
    await waiting
    await route.fulfill({ response })
  })
  let polls = 0
  page.on('request', request => {
    if (request.url().endsWith('?poll=1')) polls++
  })
  const request = page.waitForRequest('**/api/prs/42/patches')
  await page.locator('#refresh').click()
  await request
  const newer = syntheticArtifact()
  newer.generatedAt = '2026-09-27T15:00:00.000Z'
  newer.summary = 'Newly regenerated canvas'
  server.ctx.fixtureArtifact = newer
  await page.clock.runFor(5001)
  release()
  await expect(page.locator('#refresh')).toBeEnabled()
  expect(polls).toBe(0)
  // The note that a newer canvas is out sits over the page actions; a click clears it.
  await page.locator('.toast').click()
  await page.locator('#refresh').click()
  await expect(page.locator('#overview .summary')).toHaveText(newer.summary)
})

test.describe('in the one-point view', () => {
  test.use({ settings: { readByPoints: true } })

  test('c with a point in focus opens the comment in its stop', async ({ page, chatServer }) => {
    const { url } = await chatServer()
    await page.goto(url)
    await expect(page.locator('#layer-run-path')).toHaveAttribute('data-lens', 'layer')
    await page.keyboard.press('n')
    await expect(page.locator('#point-p-1')).toHaveClass(/is-focused/)
    await page.keyboard.press('c')
    await expect(page.locator('#layer-run-path .composer-box')).toBeVisible()
    await expect(page.locator('#layer-run-path .composer-box textarea')).toHaveValue('')
    await expect(page.locator('#layer-run-path')).toHaveAttribute('data-lens', 'point')
  })

  test('go to code from a point’s thread opens the point’s stop', async ({ page, chatServer }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop')
    const { url } = await chatServer()
    await page.goto(`${url}#point-p-1`)
    await page.locator('#point-p-1 [data-act="ask"]').first().click()
    await page.getByText('ask something else…', { exact: true }).first().click()
    await expect(page.locator('#thread-title')).toHaveText('Sum instead of product')
    // Elsewhere in the sequence, then back by the thread.
    await page.locator('#stop-nav a', { hasText: 'next layer' }).click()
    await expect(page.locator('#point-p-1')).toBeHidden()
    await page.locator('#thread-goto').click()
    await expect(page.locator('#point-p-1')).toBeVisible()
    await expect(page.locator('#layer-run-path')).toHaveAttribute('data-lens', 'point')
    // The keys act on the point too.
    await page.keyboard.press('d')
    await expect(page.locator('#point-p-1')).toHaveAttribute('data-status', 'dismissed')
    // Back leaves the point for the stop the thread was opened from.
    await expect(page).toHaveURL(/#point-p-1$/)
    await page.goBack()
    await expect(page).toHaveURL(/#layer-other$/)
    await expect(page.locator('#layer-other')).toHaveAttribute('data-lens', 'layer')
  })

  test('a comment the chat proposes about a point opens in the point’s stop', async ({
    page,
    chatServer,
  }) => {
    const narrow = (page.viewportSize()?.width ?? 1440) < 1200
    const { url } = await chatServer({
      runner: {
        script: [
          {
            type: 'chunk',
            text:
              '```comment\n' +
              JSON.stringify({ path: 'src/app.ts', line: 13, body: 'Name it.', point: 'fp-2' }) +
              '\n```',
          },
          { type: 'done', stopReason: 'end_turn' },
        ],
      },
    })
    await page.goto(`${url}#file:src/gone.ts`)
    if (narrow) await page.getByRole('button', { name: 'AI Chat', exact: true }).click()
    await page.locator('#msg').fill('Propose a comment')
    await page.locator('#chat-send').click()
    await page.locator('.proposed [data-act="proposed-edit"]').click()
    await expect(page.locator('#layer-other')).toHaveAttribute('data-lens', 'point')
    await expect(page.locator('#layer-other .composer-box textarea')).toHaveValue('Name it.')
    // A refresh stays on that stop, and not on the one that shows the file in the address.
    page.once('dialog', dialog => dialog.accept())
    await page.locator('#refresh').click()
    await expect(page.locator('#layer-other .composer-box')).toHaveCount(0)
    await expect(page.locator('tr.ifind[data-fingerprint="fp-2"]')).toBeVisible()
  })
})
