// @ts-check
// @vitest-environment node
import hljs from './highlighter.js'

const NEXT_LINE = 'const next = 1'

/**
 * @param {string} code
 * @param {string} language
 */
function highlight(code, language) {
  return hljs.highlight(code, { language, ignoreIllegals: true }).value
}

describe.each(['typescript', 'javascript'])('template strings in %s', language => {
  it('marks a regular expression inside an expression, and ends the template at its backtick', () => {
    expect(highlight('`${s.replace(/["]/g, 1)}`', language)).toBe(
      '<span class="hljs-string">`<span class="hljs-subst">${s.replace(' +
        '<span class="hljs-regexp">/[&quot;]/g</span>, <span class="hljs-number">1</span>)}</span>`</span>'
    )
  })

  it.each([
    ['a double quote', '`${s.replace(/"/g, 1)}`'],
    ['a single quote', "`${s.replace(/'/g, 1)}`"],
    ['a backtick', '`${s.replace(/`/g, 1)}`'],
    ['an escaped slash and a quote', '`${s.replace(/\\/"/g, 1)}`'],
    ['a quote, after an arrow', '`${list.filter(s => /"/.test(s))}`'],
    ['a quote, as the whole expression', '`${/"/.test(s)}`'],
    ['a quote, in a function body', '`${list.map(s => { return s.replace(/"/g, 1) })}`'],
  ])('colors the line after a regular expression with %s', (_name, code) => {
    expect(highlight(`${code}\n${NEXT_LINE}`, language).split('\n')[1]).toBe(highlight(NEXT_LINE, language))
  })

  it.each([
    ['one division and a slash in the text', '`${a/b} / `'],
    ['two divisions and a quote', '`${a / b / c} "`'],
    ['division after a parenthesis', '`${(a + b) / c} / "`'],
    ['division after an index', '`${a[0] / b} / "`'],
    ['division after a postfix operator', '`${a++ / b} / "`'],
  ])('reads %s as division', (_name, code) => {
    const lines = highlight(`${code}\n${NEXT_LINE}`, language).split('\n')
    expect(lines[0]).not.toContain('hljs-regexp')
    expect(lines[1]).toBe(highlight(NEXT_LINE, language))
  })
})
