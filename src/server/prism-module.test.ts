// @vitest-environment node
import Prism from 'prism'
import { LANG_BY_EXT } from '../../static/js/lang.js'
import { prismModule, prismPlugin } from './prism-module.js'

const highlight = (code: string, lang: string): string =>
  Prism.highlight(code, Prism.languages[lang] ?? {}, lang)

describe('prismModule', () => {
  it('is one ES module with a grammar for every language of LANG_BY_EXT that Prism knows', () => {
    const code = prismModule()
    expect(code.startsWith('export default (function () {')).toBe(true)
    // `prism` is this module, through the plugin below.
    const missing = [...new Set(Object.values(LANG_BY_EXT))].filter(
      lang => Prism.languages[lang] === undefined
    )
    expect(missing).toEqual(['prisma'])
  })

  // Evaluated as the tour's page evaluates it: a grammar with a missing base throws on load.
  const load = (langs: string[]): typeof Prism =>
    // oxlint-disable-next-line typescript/no-implied-eval -- the text is the module under test.
    new Function(prismModule(langs).replace('export default', 'return'))() as typeof Prism

  it.each(Object.values(LANG_BY_EXT).map(lang => [lang]))('loads with %s alone', lang => {
    expect(load([lang]).languages[lang] === undefined).toBe(lang === 'prisma')
  })

  it('joins only what it is asked for, with the add-ons of those grammars', () => {
    const python = load(['python'])
    expect(python.languages['javascript']).toBeUndefined()
    expect(python.languages['css']).toBeUndefined()
    expect(load(['tsx']).highlight('row.total', load(['tsx']).languages['tsx'] ?? {}, 'tsx')).toContain(
      'prism-property-access'
    )
    expect(prismModule(['python']).length).toBeLessThan(prismModule().length / 3)
    expect(() => load([])).not.toThrow()
  })

  it('colors the scripts and styles of HTML alone as it does with every grammar', () => {
    const html =
      '<style>a { color: red }</style><p style="top: 1px" onclick="go(1)"><script>const a = b.c</script>'
    const alone = load(['markup'])
    expect(alone.highlight(html, alone.languages['markup'] ?? {}, 'markup')).toBe(highlight(html, 'markup'))
    expect(highlight(html, 'markup')).toContain('prism-keyword')
  })

  it('writes classes with a prefix, so none is a class of the page', () => {
    expect(highlight('const a = 1', 'typescript')).toBe(
      '<span class="prism-token prism-keyword">const</span> a = <span class="prism-token prism-number">1</span>'
    )
  })
})

describe('the changes of prism-settings.js', () => {
  it('writes brackets, commas and operators as plain text, inside other tokens too', () => {
    expect(highlight('f(a, b) + [1]', 'typescript')).toBe(
      '<span class="prism-token prism-function">f</span>(a, b) + [<span class="prism-token prism-number">1</span>]'
    )
    expect(highlight('`${a + b}`', 'typescript')).toContain('>a + b<')
  })

  it('keeps a no-break space, and escapes what could be markup', () => {
    expect(highlight('a\u00a0<b> & c', 'typescript')).toBe('a\u00a0&lt;b> &amp; c')
  })

  it('colors the name after a dot and the name of a type, in TypeScript too', () => {
    for (const lang of ['javascript', 'typescript', 'tsx']) {
      expect(highlight('row.total', lang), lang).toBe(
        'row.<span class="prism-token prism-property-access">total</span>'
      )
    }
    expect(highlight('let a: Summary', 'typescript')).toContain('prism-maybe-class-name')
  })

  it('draws a Python docstring that has no end in the text as a string, to the end of the text', () => {
    expect(highlight('def f():\n    """Return the rows.\n\n    One for each.\n', 'python')).toBe(
      '<span class="prism-token prism-keyword">def</span> <span class="prism-token prism-function">f</span>():\n' +
        '    <span class="prism-token prism-docstring-start prism-string">"""Return the rows.\n\n    One for each.\n</span>'
    )
  })

  it.each([
    ['after the last words of a docstring', '    the rows."""\n    return rows\n'],
    ['alone on a line', '    """\n    return rows\n'],
  ])('leaves quotes %s as they are: the code below them keeps its colors', (_, code) => {
    const html = highlight(code, 'python')
    expect(html).not.toContain('prism-docstring-start')
    expect(html).toContain('<span class="prism-token prism-keyword">return</span> rows')
  })
})

describe('prismPlugin', () => {
  it('gives Vite the module under the bare name `prism`, and no other module', () => {
    const plugin = prismPlugin()
    expect(plugin.resolveId('diff')).toBeUndefined()
    expect(plugin.load('diff')).toBeUndefined()
    const id = plugin.resolveId('prism')
    expect(plugin.load(id ?? '')).toBe(prismModule())
  })
})
