// @ts-check
import { inline, rich } from './markdown.js'

const XSS = '<img src=x onerror=alert(1)>'
const GITHUB = 'https://github.com/acme/widgets/blob/abc/'

/** What `rich` writes, with the code tools left out. @param {string} text @param {string | null} [base] */
const md = (text, base) => rich(text, base).replace(/<div class="tools">.*?<\/div>/gs, '')

describe('text from data', () => {
  it('is escaped in every kind of block', () => {
    expect(inline(`${XSS} \`<b>\``)).toBe('&lt;img src=x onerror=alert(1)&gt; <code>&lt;b&gt;</code>')
    const all = ['# ', '- ', '1. ', '> ', '', '**', '`', '| a |\n|---|\n| ', '```\n', '```"><b>\n'].map(
      before => `${before}${XSS}`
    )
    // Between two places, and dressed as the link that one place becomes.
    all.push(`\`a.ts:1 ${XSS} b.ts:2\``, `a.ts:1 ${XSS} b.ts:2`, `\`<a href="#">${XSS}</a>\``)
    for (const text of [...all, `${XSS}/a.ts:1`, `a/${XSS}.ts:1`, `\uE0000\uE000${XSS}`]) {
      expect(rich(text, GITHUB)).not.toMatch(/<img|<b>/)
    }
  })
})

describe('a message as Markdown', () => {
  it('has paragraphs, breaks, and styles, with links left as written', () => {
    expect(md('It is **kept** and *new*, _so_ ~~old~~.\nNext line\n\n[x](https://evil.example)')).toBe(
      '<p>It is <strong>kept</strong> and <em>new</em>, <em>so</em> <del>old</del>.<br>Next line</p><p>[x](https://evil.example)</p>'
    )
    expect(md('**Read `a*b*c` first**')).toBe('<p><strong>Read <code>a*b*c</code> first</strong></p>')
    // Names and sums are no styles.
    for (const plain of ['some_long_name and __init__', '2 * 3 * 4', 'a*b*c'])
      expect(md(plain)).toBe(`<p>${plain}</p>`)
  })

  it('has headings, rules, and quotes', () => {
    expect(md('## Why ##\nBecause\n\n---\n> said\n> - so')).toBe(
      '<h4>Why</h4><p>Because</p><hr><blockquote><p>said</p><ul><li>so</li></ul></blockquote>'
    )
    expect(md('#214 is no heading')).toBe('<p>#214 is no heading</p>')
  })

  it('has lists, numbered and one inside another', () => {
    expect(md('Two read it:\n- one\n- two')).toBe('<p>Two read it:</p><ul><li>one</li><li>two</li></ul>')
    expect(md('1. first\n   more\n\n2. second\n  - in it\n    - deeper\n3. third\n\nend')).toBe(
      '<ol><li>first<br>more</li><li>second<ul><li>in it<ul><li>deeper</li></ul></li></ul></li><li>third</li></ol><p>end</p>'
    )
    expect(md('3. third\n4. fourth')).toBe('<ol start="3"><li>third</li><li>fourth</li></ol>')
    expect(md('- [ ] open\n- [x] done')).toBe('<ul><li>☐ open</li><li>☑ done</li></ul>')
    expect(md('1. run\n   ```\n   a\n\n   b\n   ```\n2. look')).toBe(
      '<ol><li>run<div class="block"><pre tabindex="0">a\n\nb</pre></div></li><li>look</li></ol>'
    )
    expect(md('- a\n1. b')).toBe('<ul><li>a</li></ul><ol><li>b</li></ol>')
    // A year at the start of a line does not start a list in the middle of a sentence.
    expect(md('It dates from\n2024. Since then')).toBe('<p>It dates from<br>2024. Since then</p>')
  })

  it('has tables, that scroll by themselves', () => {
    expect(md('| a | b | c |\n|:-:|--:|---|\n| 1 | x \\| y |\nend')).toBe(
      '<div class="table" tabindex="0"><table><thead><tr><th class="mid">a</th><th class="end">b</th><th>c</th></tr></thead><tbody><tr><td class="mid">1</td><td class="end">x | y</td><td></td></tr></tbody></table></div><p>end</p>'
    )
    expect(md('a | b')).toBe('<p>a | b</p>')
  })

  it('has code as written, with what copies it, and what lets long lines run on', () => {
    expect(rich('```ts\nif (a < b) {}\n```\nend')).toBe(
      '<div class="block"><pre tabindex="0">if (a &lt; b) {}</pre><div class="tools"><button type="button" data-act="copy-code" class="icon copy" aria-label="Copy" title="Copy"></button></div></div><p>end</p>'
    )
    expect(rich(`~~~\n${'x'.repeat(41)}\n~~~`)).toContain('data-act="wrap"')
    // One that never ends, and one that holds another.
    expect(md('```\na')).toBe('<div class="block"><pre tabindex="0">a</pre></div>')
    expect(md('````\n```\n````')).toBe('<div class="block"><pre tabindex="0">```</pre></div>')
  })

  it('stops nesting at some depth, whatever it is given', () => {
    expect(md(`${'>'.repeat(3000)} deep`)).toContain('deep')
    expect(md(`${'- '.repeat(3000)}deep`)).toContain('deep')
  })
})

describe('the names of places in the code', () => {
  const link = (/** @type {string} */ at, words = at) => `<a href="${GITHUB}${at}">${words}</a>`

  it('open on the forge, alone in a code span or in a sentence', () => {
    expect(md('See `src/a.ts:12` and app/(shop)/[id]/page.tsx:3-9.', GITHUB)).toBe(
      `<p>See <code>${link('src/a.ts#L12', 'src/a.ts:12')}</code> and ${link('app/(shop)/%5Bid%5D/page.tsx#L3-L9', 'app/(shop)/[id]/page.tsx:3-9')}.</p>`
    )
    expect(md('(README.md:4), static/__tests__/a_b.ts:1', GITHUB)).toBe(
      `<p>(${link('README.md#L4', 'README.md:4')}), ${link('static/__tests__/a_b.ts#L1', 'static/__tests__/a_b.ts:1')}</p>`
    )
    expect(md('a/b.py:3-9', 'https://gitlab.com/a/w/-/blob/abc/')).toContain('/a/b.py#L3-9"')
  })

  it('are text where there is no forge, and where they name no file', () => {
    expect(md('`src/a.ts:12`', null)).toBe('<p><code>src/a.ts:12</code></p>')
    for (const text of [
      'localhost:3011',
      'claude.ai:443',
      '../../etc/a.ts:1',
      'https://x.dev/a.ts:3',
      '10:30',
    ])
      expect(md(text, GITHUB)).toBe(`<p>${text}</p>`)
    expect(md('`sed -n 3p src/a.ts:12`', GITHUB)).toBe('<p><code>sed -n 3p src/a.ts:12</code></p>')
  })
})
