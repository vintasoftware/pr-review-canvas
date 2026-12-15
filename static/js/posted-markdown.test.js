// @ts-check
import { postedBody, postedPath, postedTitle } from './posted-markdown.js'

describe('mentions', () => {
  it.each([
    ['@deprecated helpers', '`@deprecated` helpers'],
    ['Stop calling @deprecated helpers', 'Stop calling `@deprecated` helpers'],
    ['Ask (@ana), cc @acme/admins.', 'Ask (`@ana`), cc `@acme/admins`.'],
    ['_@ana_, __@ana__ and **@bob**', '_`@ana`_, __`@ana`__ and **`@bob`**'],
    ['@my_decorator over @app.route("/x")', '@my_decorator over @app.route("/x")'],
    ['Escaped \\@ana', 'Escaped `@ana`'],
    ['Mail ana@example.com', 'Mail ana@example.com'],
    ['Keep `@ana` and ``a `@bob` b``', 'Keep `@ana` and ``a `@bob` b``'],
    ['```@ana``` inline, then @bob', '```@ana``` inline, then `@bob`'],
  ])('puts each mention of %j in a code span', (text, posted) => {
    expect(postedBody(text)).toBe(posted)
  })

  it('leaves a fenced block as written, closed or not', () => {
    const body = 'See @ana:\n\n```ts\n@Injectable()\n```\n\nthen @bob\n\n~~~\n@carol'
    expect(postedBody(body)).toBe('See `@ana`:\n\n```ts\n@Injectable()\n```\n\nthen `@bob`\n\n~~~\n@carol')
  })
})

it('puts a path that holds a mention in a code span, and leaves another as it is', () => {
  expect(postedPath('packages/@acme/ui/a.ts:4')).toBe('`packages/@acme/ui/a.ts:4`')
  expect(postedPath('src/app.ts:4-6')).toBe('src/app.ts:4-6')
})

describe('links in a title', () => {
  it.each([
    [
      '[Looks fine](https://example.com/x) — cc @acme/admins',
      'Looks fine (`https://example.com/x`) — cc `@acme/admins`',
    ],
    ['![logo](https://example.com/@ana "Logo") done', 'logo (`https://example.com/@ana`) done'],
    ['Use `[a](b)` and https://example.com', 'Use `[a](b)` and https://example.com'],
  ])('shows the address of %j', (title, posted) => {
    expect(postedTitle(title)).toBe(posted)
  })

  it('leaves the links of a body', () => {
    expect(postedBody('[docs](https://example.com)')).toBe('[docs](https://example.com)')
  })
})
