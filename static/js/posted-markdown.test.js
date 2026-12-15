// @ts-check
// Every expected text here was rendered with GitHub's POST /markdown: no mention, and no link in a
// title whose address the text does not show.
import { postedBody, postedPath, postedTitle } from './posted-markdown.js'

describe('postedBody', () => {
  it.each([
    ['@deprecated helpers', '`@deprecated` helpers'],
    ['Ask (@ana), cc @acme/admins.', 'Ask (`@ana`), cc `@acme/admins`.'],
    ['@my_decorator over @app.route("/x")', '`@my_decorator` over `@app.route`("/x")'],
    ['_@ana_, __@ana__ and **@bob**', '_`@ana`_, __`@ana`__ and **`@bob`**'],
    ['Escaped \\@ana, \\\\@ana', 'Escaped `@ana`, \\\\`@ana`'],
    ['&#64;ana, &#x40;ana, &commat;ana, @&#97;na', '`@ana`, `@ana`, `@ana`, `@`&#97;na'],
    ['See https://a.example/package/@types/node', 'See `https://a.example/package/@types/node`'],
    ['[`a` docs](https://example.com/@ana) @bob', '[`a` docs](https://example.com/@ana) `@bob`'],
    ['Keep `@ana` and ``a `@bob` b``, not @ana', 'Keep `@ana` and ``a `@bob` b``, not `@ana`'],
    ['`string | null` from @ana', '`string | null` from `@ana`'],
  ])('puts each mention of %j in a code span', (text, posted) => {
    expect(postedBody(text)).toBe(posted)
  })

  it.each(['Mail ana@example.com', 'A <b>tag</b>, a lone ` and [a [b] c](https://example.com "t")'])(
    'posts %j, which mentions no one, as written',
    text => {
      expect(postedBody(text)).toBe(text)
    }
  )

  it('leaves a fenced block at the margin as written, closed or not', () => {
    const body = 'See @ana:\n\n```ts\n@Injectable()\n``` x\n```\n\nthen @bob\n\n~~~~\n@carol\n~~~'
    expect(postedBody(body)).toBe(
      'See `@ana`:\n\n```ts\n@Injectable()\n``` x\n```\n\nthen `@bob`\n\n~~~~\n@carol\n~~~'
    )
  })

  // GitHub ends each of these before the mention, never opens it, or reads mentions inside it.
  it.each([
    ['an escaped backtick', '\\`@ana`', '\\` `@ana`\\`'],
    ['code that touches the mention', '``a``@ana``b``', '``a`` `@ana` ``b``'],
    ['code that touches an address', '``a``https://a.example/@ana', '``a`` `https://a.example/@ana`'],
    ['a mention that touches another', '@ana@bob, a@b@ana', '`@ana` `@bob`, a@b@ana'],
    ['a span across list items', '- `a\n- @ana `b', '- \\`a\n- `@ana` \\`b'],
    [
      'a span across table cells',
      '| a | b |\n|---|---|\n| `x|y` @ana |',
      '| a | b |\n|---|---|\n| \\`x|y\\` `@ana` |',
    ],
    ['a fence in a list item', '- x\n\n  ```\n@ana', '- x\n\n  \\`\\`\\`\n`@ana`'],
    ['a fence in an HTML comment', '<!--\n```\n-->\n@ana', '\\<!--\n```\n-->\n@ana'],
    ['a reference with no semicolon in HTML', '<p>&#64ana', '\\<p>&#64ana'],
    ['a backtick in a link title', '[x](/u "`") @ana `', '[x\\](/u "`") @ana `'],
    ['an address that is no link', 'x](/@ana)', 'x\\](/`@ana`)'],
    ['a control character in an address', '[x](/\u0001@ana)', '[x\\](/\u0001`@ana`)'],
    ['inline math', '$@ana$ and \\$`@ana`$', '$ `@ana`$ and \\$ `@ana`$'],
    ['a math block', '```math\n@ana\n```\n```\n@bob\n```', '```\n@ana\n```\n```\n@bob\n```'],
    ['a math block with a space', '~~~ math\n@ana\n~~~', '~~~\n@ana\n~~~'],
  ])('is not fooled by %s', (_, text, posted) => {
    expect(postedBody(text)).toBe(posted)
  })
})

describe('postedTitle', () => {
  it.each([
    ['  Sum\ninstead of *product*  ', 'Sum instead of *product*'],
    ['[Fine](https://a.example/x) — @acme/admins', 'Fine (`https://a.example/x`) — `@acme/admins`'],
    ['![`run()` logo](https://example.com/@ana)', '`run()` logo (`https://example.com/@ana`)'],
    ['``a``[`b`](https://example.com) @ana', '``a`` `b` (`https://example.com`) `@ana`'],
    ['[a [b] c](https://example.com)', '\\[a \\[b\\] c\\](https://example.com)'],
    ['[a](https://example.com (t))', '\\[a\\](https://example.com (t))'],
    ['<a href="https://example.com">a</a>', '\\<a href="https://example.com"\\>a\\</a\\>'],
    ['~~~ @ana', '~~~ `@ana`'],
    ['``` @ana', '\\`\\`\\` `@ana`'],
    ['`items[0]`, items[0], `Map<K>`, ``a`|b``', '`items[0]`, items\\[0\\], `Map<K>`, ``a`|b``'],
    ['# | _a_ ~~b~~ \\', '\\# \\| _a_ ~~b~~ \\\\'],
  ])('posts %j with its addresses shown and nothing opened', (title, posted) => {
    expect(postedTitle(title)).toBe(posted)
  })
})

it.each([
  ['src/app.ts:4-6', 'src/app.ts:4-6'],
  ['packages/@acme/ui/a.ts:4', '`packages/@acme/ui/a.ts:4`'],
  ['[docs](https://example.com)/a.ts:4', '`[docs](https://example.com)/a.ts:4`'],
  ['a\n\n@ana:4', '`a @ana:4`'],
])('posts the path %j with nothing opened', (path, posted) => {
  expect(postedPath(path)).toBe(posted)
})
