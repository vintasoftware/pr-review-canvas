// @vitest-environment node
// @ts-check
// The tour is published with a sheet of its own, so nothing but this keeps its colors the canvas's.
import { readFileSync } from 'node:fs'
import path from 'node:path'

const read = (/** @type {string} */ file) => readFileSync(path.join(import.meta.dirname, file), 'utf8')
/** The custom properties of the rule a sheet opens with `selector`. @param {string} css @param {string} selector */
const tokens = (css, selector) => {
  const from = css.indexOf(`${selector} {`)
  const rule = css.slice(from, css.indexOf('\n}', from)).replace(/\/\*[\s\S]*?\*\//g, '')
  return new Map([...rule.matchAll(/^ {2}(--[\w-]+):\s*([^;]+);/gm)].map(m => [m[1], m[2]]))
}

const theme = tokens(read('../styles/skin-github.css'), ":root[data-skin='github']")
const page = tokens(read('tour.css'), ':root')
const scene = tokens(read('scene.css'), ':root')

describe("the tour's colors", () => {
  it("are the canvas's GitHub theme, value for value", () => {
    const colors = [...page].filter(([, value]) => value?.includes('light-dark('))
    expect(colors.length).toBeGreaterThan(20)
    for (const [name, value] of colors) expect([name, value]).toEqual([name, theme.get(name)])
  })

  it('have every color that the shared rules give code', () => {
    const used = [...read('../styles/syntax.css').matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1])
    expect(used).toContain('--syn-keyword')
    expect(used.filter(name => !page.has(name))).toEqual([])
  })

  // Gray words and lines are the page's in the light only: in the dark, pictures draw them on lighter cards.
  it('are the ones its pictures are drawn on', () => {
    const same = { '--fg': '--fg', '--paper': '--panel-2' }
    for (const [inScene, onPage] of Object.entries(same)) expect(scene.get(inScene)).toBe(page.get(onPage))
  })

  it('keep the words of a picture readable on every fill, in both themes', () => {
    const tones = ['--good', '--bad', '--warn', '--blue', '--purple']
    const grounds = ['--paper', '--card', '--quiet']
    const fills = tones.map(tone => `${tone}-bg`)
    const pairs = [
      ...['--fg', '--muted'].flatMap(gray => [...grounds, ...fills].map(on => [gray, on])),
      ...tones.flatMap(tone => [...grounds, `${tone}-bg`].map(on => [tone, on])),
    ]
    /** @param {string | undefined} name @param {number} dark */
    const luminance = (name, dark) => {
      const [light = '', other = light] = (scene.get(name) ?? '').match(/(?<=#)[\da-f]+/g) ?? []
      const hex = dark ? other : light
      const [r, g, b] = (hex.length === 3 ? Array.from(hex, c => c + c) : (hex.match(/../g) ?? [])).map(c => {
        const v = parseInt(c, 16) / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * Number(r) + 0.7152 * Number(g) + 0.0722 * Number(b)
    }
    const weak = [0, 1].flatMap(dark =>
      pairs.flatMap(([words, on]) => {
        const [a, b] = [luminance(words, dark), luminance(on, dark)]
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        return ratio >= 4.5 ? [] : [`${words} on ${on}, ${dark ? 'dark' : 'light'}: ${ratio.toFixed(2)}`]
      })
    )
    expect(weak).toEqual([])
  })
})
