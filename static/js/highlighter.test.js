// @ts-check
// @vitest-environment node
import hljs from './highlighter.js'

const NEXT_LINE = 'const next = 1'

/**
 * @param {string} code
 * @param {string} language
 */
function highlight(code, language, highlighter = hljs) {
  return highlighter.highlight(code, { language, ignoreIllegals: true }).value
}

// highlight.js without our rule: `rawDefinition` builds each grammar again from its source.
const unmodified = hljs.newInstance()
for (const name of hljs.listLanguages()) {
  const definition = hljs.getLanguage(name)?.rawDefinition
  if (!definition) {
    throw new Error(`no grammar for ${name}`)
  }
  unmodified.registerLanguage(name, definition)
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
    ['a quote, after return', '`${list.filter(s => { return /"/.test(s) })}`'],
    ['a quote, after a comma', '`${split(s, /"/)}`'],
    ['a quote, in an array', '`${[/"/].length}`'],
    ['a quote, after !', '`${!/"/.test(s)}`'],
    ['a quote, after &&', '`${s && /"/.test(s)}`'],
    ['a quote, after ||', '`${s || /"/.test(s)}`'],
    ['a quote, after ?', '`${s ? /"/ : 1}`'],
    ['a quote, after :', '`${s ? 1 : /"/}`'],
    ['a quote, after =', '`${list.map(s => { const r = /"/; return r })}`'],
    ['a quote, after ;', '`${list.map(s => { run(); /"/.test(s) })}`'],
  ])('colors the line after a regular expression with %s', (_name, code) => {
    expect(highlight(`${code}\n${NEXT_LINE}`, language).split('\n')[1]).toBe(highlight(NEXT_LINE, language))
  })

  it.each([
    ['one division, and a slash in the text', '`${a/b} / `'],
    ['two divisions, and a quote in the text', '`${a / b / c} "`'],
    ['division after a parenthesis', '`${(a + b) / c} / "`'],
    ['division after an index', '`${a[0] / b} / "`'],
    ['division after a postfix operator', '`${a++ / b} / "`'],
    ['division after a non-null assertion', '`${a! / b}/${c} "`'],
    ['division after a non-null assertion on a call', '`${a()! / b / c}`'],
    ['division of a property named return', '`${a.return / b}/${c} "`'],
    ['division of a variable named $return', '`${$return / b}/${c} "`'],
    ['division over several lines', '`${total\n  / count\n  / 2} "`'],
    ['division in a function body', '`${list.map(n => { return n / 2 / count })} "`'],
    ['a line comment after a comma', '`${run(a, // b / c\n  d)}`'],
    ['a block comment after a comma', '`${run(a, /* b */ c)}`'],
    ['a URL in the text', '`https://example.com/${id}/edit?next="/"`'],
    ['a URL in a string', "`${get('https://example.com/a/b')}`"],
    ['a path between expressions', '`${root}/${folder}/${file}`'],
    ['a template string in an expression', "`${a ? `b/${c}/d` : ''}`"],
    ['an object in an expression', "`${format({ a: 1, b: 'x' })}`"],
    ['an html template', 'html`<a href="/a/${id}">${name}</a><br />`'],
    ['a css template', 'css`a { font: 12px/1.5 ${family}; }`'],
    ['a graphql template', 'gql`query { user(id: "${id}") { name } }`'],
  ])('draws %s as highlight.js does without the rule', (_name, code) => {
    const source = `${code}\n${NEXT_LINE}`
    expect(highlight(source, language)).toBe(highlight(source, language, unmodified))
  })
})

describe.each(['typescript', 'javascript'])('code outside a template string in %s', language => {
  it.each([
    ['a regular expression with quotes', 's.replace(/["`]/g, 1)'],
    ['a regular expression that matches `${}`', 'const re = /\\$\\{[^}]*\\}/g'],
    ['division', 'const half = (a + b) / 2 / c'],
    ['comments with quotes and backticks', '/** Reads `a/b` and "c". */\n// It\'s `d`.'],
    ['a JSX element', 'const link = <a href={`/a/${id}`}>a / b</a>'],
  ])('draws %s as highlight.js does without the rule', (_name, code) => {
    const source = `${code}\n${NEXT_LINE}`
    expect(highlight(source, language)).toBe(highlight(source, language, unmodified))
  })
})
