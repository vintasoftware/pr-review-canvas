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

  it('are the ones its pictures are drawn on', () => {
    const same = { '--fg': '--fg', '--muted': '--fg-muted', '--paper': '--panel-2', '--line': '--line' }
    for (const [inScene, onPage] of Object.entries(same)) expect(scene.get(inScene)).toBe(page.get(onPage))
  })
})
