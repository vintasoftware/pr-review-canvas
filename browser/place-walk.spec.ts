import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.js'
import { longCanvas, nextFrame } from './long-canvas.js'

// Random walks over a canvas whose long files are not drawn yet, that check two rules. What goes somewhere (a
// link, a key, an address) puts its target on screen. Anything else that changes the page leaves the line being
// read at its height. A walk's steps come from its seed, so a walk that fails takes the same steps again.

const STEPS = 40
const SEEDS: Record<string, number[]> = {
  desktop: [1, 2, 4, 6],
  tablet: [3],
  mobile: [4],
  firefox: [3],
  webkit: [2],
}

/** An element and its height on screen, null while it does not show. */
interface Seen {
  selector: string
  top: number | null
}
/** What a step promises, and `reads`, the element that stands for the reader's place after it. */
interface Promised {
  /** It went there: this starts on screen. */
  sees?: string | null
  /** This is where it was. */
  keeps?: Seen | null
  /** What the page now holds: its target, or what it kept. Null when the reader pressed or scrolled. */
  reads?: string | null
}

const ADDRESSES = [
  '#overview',
  '#layer-second',
  '#layer-other',
  '#layer:second',
  '#point-p-1',
  '#point-p-2',
  '#point-p-9',
  '#file-src_bb_ts',
  '#file-src_gone_ts',
  '#file:src/bb.ts',
  '#hunk:src/app.ts#2',
  '#line:src/cc.ts:120',
  '#line:src/ed.ts:81',
  '#line:src/ff.ts:5',
]

/** The selector of what an address names, found without the page's own code. */
function targetOf(hash: string): string {
  const key = (path: string) => path.replaceAll(/\W/g, '_')
  // These points have no card, only a row in the diff.
  const row = /^#point-p-([23])$/.exec(hash)
  if (row !== null) return `tr.ifind[data-fingerprint="fp-${row[1]}"]`
  const line = /^#line:(.+):(\d+)$/.exec(hash)
  if (line !== null) return `#L-${key(line[1]!)}-new-${line[2]}`
  const hunk = /^#hunk:(.+)#(\d+)$/.exec(hash)
  if (hunk !== null) return `#hunk-${key(hunk[1]!)}-${hunk[2]}`
  const other = /^#(file|layer):(.+)$/.exec(hash)
  return other === null ? hash : `#${other[1]}-${key(other[2]!)}`
}

/** The line, card, point or section that starts nearest the middle of the window. */
const middle = (page: Page): Promise<Seen | null> =>
  page.evaluate(() => {
    let best: { selector: string; top: number; off: number } | null = null
    for (const el of document.querySelectorAll(
      '#overview, pr-layer > section, li.finding[id], article.file, tr[id^="L-"]'
    )) {
      const { top, bottom } = el.getBoundingClientRect()
      const off = Math.abs(top - innerHeight / 2)
      if (bottom <= 0 || top >= innerHeight || (best !== null && off >= best.off) || !el.checkVisibility())
        continue
      best = { selector: `[id="${el.id}"]`, top, off }
    }
    return best
  })

/**
 * Where an element is, and whether the top or the end of the page stops it from moving further. In the split
 * layout a removed line shares the row of the line that replaced it.
 */
const where = (page: Page, selector: string) =>
  page.evaluate(s => {
    const old = /^\[id="L-(.+)-old-(\d+)"\]$/.exec(s)
    const row = old === null ? null : `table[data-key="${old[1]}"] tr[data-old="${old[2]}"]`
    const el = document.querySelector(s) ?? (row === null ? null : document.querySelector(row))
    const atEnd = scrollY < 2 || scrollY + innerHeight > document.documentElement.scrollHeight - 2
    if (el === null || !el.checkVisibility()) return { top: null, onScreen: false, atEnd }
    const { top, bottom } = el.getBoundingClientRect()
    return { top, onScreen: bottom > 0 && top > -2 && top < innerHeight - 10, atEnd }
  }, selector)

/** The sections on screen, with the kind of stop, and whether the rail lists the stops. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const sections = [...document.querySelectorAll<HTMLElement>('#overview, pr-layer > section')]
    const seen = sections.filter(s => !s.hidden).map(s => `${s.id} ${s.dataset['lens'] ?? ''}`.trim())
    return {
      points: document.querySelector('nav.rail')!.getAttribute('data-list') === 'points',
      sections: seen,
    }
  })

/** What a reader can press now: the elements whose middle is on screen with nothing over it. */
const pressable = (page: Page, selector: string) =>
  page.evaluate(
    s =>
      [...document.querySelectorAll(s)].flatMap(el => {
        const { left, top, width, height } = el.getBoundingClientRect()
        const [x, y] = [left + width / 2, top + height / 2]
        const hit = width === 0 ? null : document.elementFromPoint(x, y)
        const href = el.getAttribute('data-link') ?? el.getAttribute('href') ?? ''
        const view = el.getAttribute('data-view') ?? ''
        const card = el.closest('article.file')?.id ?? ''
        const line = el.closest('tr')?.id ?? ''
        return hit !== null && el.contains(hit) ? [{ x, y, href, view, card, line }] : []
      }),
    selector
  )

/**
 * Waits until the page is at rest: nothing loads, and for a few frames nothing moves and the history entry does
 * not change. An entry that holds the place on screen needs fewer frames, since the page has written it.
 */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const looks: string[] = []
        let still = 0
        const look = () => {
          const spot = (history.state as { spot?: { id: string; top: number } } | null)?.spot
          const top = spot && document.getElementById(spot.id)?.getBoundingClientRect().top
          const kept = top !== undefined && Math.abs(top - spot!.top) < 2
          const busy =
            document.querySelector('[aria-busy]') !== null ||
            [...document.querySelectorAll('.diagram:not([data-state="failed"]) .diagram-body')].some(
              d => d.checkVisibility() && d.querySelector('svg') === null
            )
          const now = `scroll ${scrollY} of ${document.documentElement.scrollHeight}, ${JSON.stringify(history.state)}`
          still = !busy && now === looks.at(-1) ? still + 1 : 0
          looks.push(now)
          if (still > (kept ? 4 : 15)) done()
          else if (looks.length > 900)
            fail(new Error(`the page never rests: ${[...new Set(looks.slice(-40))].join(' | ')}`))
          else requestAnimationFrame(look)
        }
        look()
      })
  )

for (const [view, settings] of Object.entries({
  'all the layers': { layerView: 'all' },
  'one layer at a time': { layerView: 'one' },
  'points over one layer at a time': { layerView: 'one', readByPoints: true },
  'points over all the layers': { layerView: 'all', readByPoints: true },
} as const)) {
  test.describe(view, () => {
    // Split needs a wide column.
    test.use({ settings })
    for (const seed of [1, 2, 3, 4, 6]) {
      test(`the place holds, seed ${seed}`, async ({ page, chatServer }, testInfo) => {
        test.skip(!SEEDS[testInfo.project.name]!.includes(seed), 'another seed walks here')
        test.slow()
        if (page.viewportSize()!.width === 1440) await page.setViewportSize({ width: 1920, height: 900 })
        let random = seed * 7919
        const pick = <T>(from: readonly T[]): T => {
          random = (random * 48_271) % 2_147_483_647
          return from[random % from.length]!
        }
        const { url } = await chatServer({ setup: longCanvas })
        const phone = page.viewportSize()!.width < 600
        /** The names of the steps so far, for the message of a failure. */
        const trail: string[] = []
        const named = (name: string) => void trail.push(name)
        /** The entries of the tab, each with its place and what showed when the reader left it. */
        const entries: { url: string; left: Seen | null; shown: string }[] = []
        let at = 0
        let reads: string | null = null
        const open = async (address: string) => {
          await page.goto('about:blank')
          await page.goto(url + address)
          await expect(page.locator('#layer-run-path')).toBeAttached()
          entries.splice(0, entries.length, { url: page.url(), left: null, shown: '' })
          at = 0
        }
        /** Presses the mouse on one of the elements that `selector` finds on screen, or says there is none. */
        const press = async (selector: string) => {
          const all = await pressable(page, selector)
          const one = all.length === 0 ? null : pick(all)
          if (one !== null) await page.mouse.click(one.x, one.y)
          return one
        }
        const move = async (by: 1 | -1) => {
          at += by
          const entry = entries[at]!
          await (by === 1 ? page.goForward() : page.goBack())
          await settle(page)
          expect(page.url(), trail.join(' | ')).toBe(entry.url)
          const now = JSON.stringify(await shown(page))
          const element = entry.left?.selector ?? null
          // In another view than the entry was left in, other sections show, so nothing can be at the same height.
          const sameView =
            entry.shown.includes('"points":true') === now.includes('"points":true') &&
            entry.shown.includes(',"') === now.includes(',"')
          if (!sameView) return { sees: element, reads: element }
          expect(now, trail.join(' | ')).toBe(entry.shown)
          return { keeps: entry.left, reads: element }
        }

        /** Each step, with `before`, the line in the middle, and `reading`, the element the page keeps. */
        const steps: Record<string, (before: Seen | null, reading: Seen | null) => Promise<Promised | null>> =
          {
            link: async () => {
              const link = await press(
                ':is(nav.rail, nav.step-nav, main) :is(a[href^="#"]:not([data-act]), .diagram-body [data-link])'
              )
              if (link === null) return null
              named(`link ${link.href}`)
              return { sees: targetOf(link.href) }
            },
            step: async () => {
              const ring = () =>
                page.evaluate(() => {
                  const el = document.querySelector<HTMLElement>('.is-focused')
                  if (el === null) return null
                  const point = `tr[data-fingerprint="${el.dataset['fingerprint']}"]`
                  const { top } = el.getBoundingClientRect()
                  return { selector: el.id === '' ? point : `[id="${el.id}"]`, top }
                })
              const key = pick(['j', 'k', 'n', 'p', ']', '['])
              named(`key ${key}`)
              const was = await ring()
              await page.keyboard.press(key)
              await settle(page)
              const now = await ring()
              // At either end a key does nothing.
              return now === null || (now.selector === was?.selector && now.top === was.top)
                ? {}
                : { sees: now.selector }
            },
            overview: async () => {
              named('keys g o')
              await page.keyboard.press('g')
              await page.keyboard.press('o')
              return { sees: '#overview' }
            },
            address: async () => {
              const address = pick(ADDRESSES.filter(a => !page.url().endsWith(a)))
              named(`address ${address}`)
              await page.evaluate(hash => void (location.hash = hash), address)
              return { sees: targetOf(address) }
            },
            visit: async () => {
              const address = pick(ADDRESSES)
              named(`visit ${address}`)
              await open(address)
              return { sees: targetOf(address) }
            },
            back: async () => {
              if (at === 0) return null
              named('back')
              return move(-1)
            },
            forward: async () => {
              if (at === entries.length - 1) return null
              named('forward')
              return move(1)
            },
            reload: async (_before, reading) => {
              named('reload')
              await page.reload()
              await expect(page.locator('#layer-run-path')).toBeAttached()
              return { keeps: reading, reads: reading?.selector ?? null }
            },
            refresh: async (before, reading) => {
              await page.evaluate(() => document.querySelector('main')!.setAttribute('data-old', ''))
              // The button is at the top of the page. The page also refreshes by itself, such as for a new canvas.
              const pressed = (await press('#refresh')) !== null
              named(pressed ? 'refresh' : 'the page refreshes itself')
              if (!pressed) {
                await page.evaluate(() => {
                  const app = document.querySelector('pr-app') as HTMLElement & {
                    reload: () => Promise<void>
                  }
                  void app.reload()
                })
              }
              await expect(page.locator('main[data-old]')).toHaveCount(0)
              const kept = pressed ? before : reading
              return { keeps: kept, reads: kept?.selector ?? null }
            },
            switch: async before => {
              const { points } = await shown(page)
              const stop = await page.evaluate(
                () =>
                  document.querySelector('nav.rail a[aria-current="location"]')?.getAttribute('href') ?? ''
              )
              const rail = await where(page, 'nav.rail')
              const button = await press('nav.rail [data-act="layer-view"][aria-pressed="false"]')
              if (button === null) return null
              named(`switch to ${button.view}`)
              // Out of the points the page goes to the stop on screen, which the rail marks.
              if (points) return { sees: targetOf(stop) }
              if (button.view === 'points') return {}
              // On a phone the rail is in the page, over the text, which moves as the list changes its length.
              return { keeps: phone ? { selector: 'nav.rail', top: rail.top } : before }
            },
            settings: async before => {
              const was = await shown(page)
              const next = pick(['all', 'one'])
              if ((await press('#settings')) === null) return null
              named(`settings ${next}`)
              await page.locator('#set-layer-view').selectOption(next)
              await page.locator('[data-act="settings-save"]').click()
              await expect(page.locator('#settings-dialog')).toBeHidden()
              const toOne = !was.points && was.sections.length > 1 && next === 'one'
              return toOne ? { sees: '#stop-nav' } : { keeps: before, reads: before?.selector ?? null }
            },
            wheel: async () => {
              const by = pick([-2500, -700, 400, 900, 3000])
              named(`wheel ${by}`)
              await page.mouse.move(page.viewportSize()!.width * 0.4, 400)
              for (let left = Math.abs(by); left > 0; left -= 100) {
                await page.mouse.wheel(0, Math.sign(by) * 100)
                await nextFrame(page)
              }
              return {}
            },
            comment: async () => {
              const lines = await page.evaluate(() =>
                [...document.querySelectorAll('tr[id^="L-"]')]
                  .filter(el => {
                    const { top } = el.getBoundingClientRect()
                    return top > 60 && top < innerHeight / 2 - 60 && el.checkVisibility()
                  })
                  .map(el => `[id="${el.id}"]`)
              )
              if (lines.length === 0) return null
              const line = pick(lines)
              const { top } = await where(page, line)
              if ((await press(`${line} .plus`)) === null) return null
              named(`comment on ${line}`)
              return { keeps: { selector: line, top } }
            },
            write: async () => {
              named('key c')
              await page.keyboard.press('c')
              await settle(page)
              return (await page.locator('.composer-box').count()) === 0 ? {} : { sees: '.composer-box' }
            },
          }
        const often = ['link', 'link', 'step', 'step', 'address', 'back', 'back', 'refresh', 'wheel', 'wheel']
        const kinds = [...often, ...Object.keys(steps)]

        await open('')
        await settle(page)
        while (trail.length < STEPS) {
          const before = await middle(page)
          const reading = reads === null ? before : { selector: reads, top: (await where(page, reads)).top }
          Object.assign(entries[at]!, { left: reading, shown: JSON.stringify(await shown(page)) })
          const from = page.url()
          const kind = pick(kinds)
          const promised = await steps[kind]!(before, reading)
          if (promised === null) continue
          const told = `${view}, seed ${seed}, step ${trail.length}: ${trail.slice(-6).join(' | ')}`
          await settle(page).catch((error: Error) => {
            throw new Error(`${told}: ${error.message}`)
          })
          // A switch of view writes the stop over the address. A link, a key or an address adds an entry.
          if (kind === 'switch') entries[at]!.url = page.url()
          else if (!['back', 'forward', 'visit'].includes(kind) && page.url() !== from) {
            entries.splice(++at, entries.length, { url: page.url(), left: null, shown: '' })
          }
          const { sees = null, keeps = null } = promised
          if (sees !== null) {
            const now = await where(page, sees)
            expect(now.onScreen, `${told}: ${sees} is at ${now.top}`).toBe(true)
          }
          if (keeps !== null && keeps.top !== null) {
            const now = await where(page, keeps.selector)
            const off = now.top === null ? Number.NaN : Math.abs(now.top - keeps.top)
            expect(
              now.atEnd || off < 4,
              `${told}: ${keeps.selector} was at ${keeps.top} and is at ${now.top}`
            ).toBe(true)
          }
          reads = promised.reads ?? sees
          if ((await page.locator('.composer-box').count()) > 0) {
            await page.keyboard.press('Escape')
            await settle(page)
            reads = null
          }
        }
      })
    }
  })
}
