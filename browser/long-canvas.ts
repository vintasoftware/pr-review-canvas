import type { Page } from '@playwright/test'
import { parseUnifiedDiff, toFileEntry } from '../src/git/diff-collector.js'
import type { FakeGit, TestContext } from '../src/testing/fakes.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF, syntheticArtifact } from '../src/testing/synthetic.js'
import { expect } from './fixtures.js'

// A file draws its diff when it comes on screen, and then grows by thousands of pixels. This canvas has
// several long files, so a page that is opened in the middle has most of them still to draw.

const added = (name: string, lines: number) => [
  'new file mode 100644',
  '--- /dev/null',
  `+++ b/src/${name}.ts`,
  `@@ -0,0 +1,${lines} @@`,
  ...Array.from({ length: lines }, (_, i) => `+export const ${name}${i + 1} = ${i + 1}`),
]
/** A kept, a removed and an added line, over and over: split puts the last two on one row, and unified on two. */
const edited = (name: string, groups: number) => [
  'index 1111111..2222222 100644',
  `--- a/src/${name}.ts`,
  `+++ b/src/${name}.ts`,
  `@@ -1,${groups * 2} +1,${groups * 2} @@`,
  ...Array.from({ length: groups }, (_, i) => [
    ` // price ${i + 1}`,
    `-export const price${i + 1} = ${i + 1}`,
    `+export const price${i + 1} = money(${i + 1})`,
  ]).flat(),
]
const FILES = {
  aa: added('aa', 150),
  bb: added('bb', 150),
  cc: added('cc', 150),
  ed: edited('ed', 60),
  dd: added('dd', 8),
  ee: added('ee', 150),
  ff: added('ff', 8),
}

/**
 * PR 42 with long files at the end of Run path, in a second layer and in Other changes, a short file after
 * each, a diagram in the first layer, and the point `p-9` after the long files of the second.
 */
export async function longCanvas({ ctx }: TestContext): Promise<void> {
  const diff = Object.entries(FILES)
    .map(([name, lines]) => [`diff --git a/src/${name}.ts b/src/${name}.ts`, ...lines, ''].join('\n'))
    .join('')
  const git = ctx.git as FakeGit
  git.options.diffs![`${BASE_SHA}..${HEAD_SHA}`] = SYNTHETIC_DIFF + diff
  const artifact = syntheticArtifact()
  artifact.files.push(...parseUnifiedDiff(diff).map(toFileEntry))
  const part = (name: keyof typeof FILES) => ({
    path: `src/${name}.ts`,
    hunks: [`src_${name}_ts#1`],
    isTest: false,
    annotations: [],
  })
  const [first, other] = artifact.layers
  first!.files.push(part('aa'), part('bb'))
  first!.diagram = {
    mermaid: 'flowchart TD\n  A[The layer] --> B[The file] --> C[The line]',
    links: { A: '#layer:second', B: '#file:src/dd.ts', C: '#line:src/cc.ts:120' },
  }
  other!.files.push(part('ee'), part('ff'))
  artifact.layers.splice(1, 0, {
    id: 'second',
    key: 'second',
    title: 'Second layer',
    rationale: 'More. See [the end](#line:src/ff.ts:5) and [a file](#file:src/gone.ts).',
    kind: 'layer',
    risk: [],
    tests: [],
    files: [part('cc'), part('ed'), part('dd')],
  })
  artifact.points.push({
    ...artifact.points[0]!,
    id: 'p-9',
    fingerprint: 'fp-9',
    title: 'At the tail',
    path: 'src/dd.ts',
    line: 4,
    layerId: 'second',
  })
  artifact.summary =
    '[hunk](#hunk:src/app.ts#2) [line](#line:src/bb.ts:90) [file](#file:src/ee.ts) [layer](#layer:other) [edited](#line:src/ed.ts:81)'
  ctx.fixtureArtifact = artifact
}

/** Where an element starts on screen. */
export const topOf = (page: Page, selector: string): Promise<number> =>
  page.locator(selector).evaluate(el => el.getBoundingClientRect().top)

/** The next frame, by which the page has seen the last wheel, and a card that came on screen has drawn. */
export const nextFrame = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => setTimeout(done))))

/** Waits until the entry on screen holds the place that is on screen: the page writes it once it is at rest. */
export const placeKept = (page: Page): Promise<void> =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const { id = '', top = 0 } = (history.state?.spot ?? {}) as { id?: string; top?: number }
        const now = document.getElementById(id)?.getBoundingClientRect().top ?? Number.NaN
        return Math.abs(now - top) < 2
      })
    )
    .toBe(true)

/** Turns the wheel over the page by `by` pixels, a hundred at a time, as a reader does, until the place is kept. */
export async function wheel(page: Page, by: number): Promise<void> {
  await page.mouse.move(page.viewportSize()!.width / 2, 300)
  for (let left = Math.abs(by); left > 0; left -= 100) {
    await page.mouse.wheel(0, Math.sign(by) * 100)
    await nextFrame(page)
  }
  await placeKept(page)
}

/** The line that starts nearest the middle of the window, found without the page's own code. */
export const middleLine = (page: Page): Promise<{ selector: string; top: number }> =>
  page.evaluate(() => {
    const off = (el: Element) => Math.abs(el.getBoundingClientRect().top - innerHeight / 2)
    const lines = [...document.querySelectorAll('tr[id^="L-"]')].filter(el => el.checkVisibility())
    const near = lines.reduce((best, el) => (off(el) < off(best) ? el : best))
    return { selector: `[id="${near.id}"]`, top: near.getBoundingClientRect().top }
  })

/** Waits until `selector` is at `top`, within the two pixels that a rounded scroll can leave. */
export const staysAt = (page: Page, selector: string, top: number): Promise<void> =>
  expect.poll(async () => Math.abs((await topOf(page, selector)) - top)).toBeLessThan(2)
