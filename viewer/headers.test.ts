import { headersFile, viewerCsp, viewerHeaders } from './headers.js'

it('lets the page run only its own script and talk only to GitHub and its own origin', () => {
  const csp = viewerCsp()
  const directives = Object.fromEntries(
    csp.split('; ').map(d => {
      const [name, ...values] = d.split(' ')
      return [name, values]
    })
  )
  expect(directives['default-src']).toEqual(["'none'"])
  expect(directives['script-src']).toEqual(["'self'"])
  expect(directives['connect-src']).toEqual(["'self'", 'https://api.github.com'])
  expect(directives['frame-ancestors']).toEqual(["'none'"])
  expect(directives['base-uri']).toEqual(["'none'"])
  expect(directives['object-src']).toEqual(["'none'"])
  expect(directives['img-src']).toEqual(["'self'", 'data:', 'https://avatars.githubusercontent.com'])
  expect(csp).not.toContain('unsafe-eval')
})

it('writes every header for every path, and a long cache for the hashed assets only', () => {
  const file = headersFile()
  const [pages, assets] = file.split('\n\n')
  expect(pages!.split('\n')[0]).toBe('/*')
  for (const [name, value] of Object.entries(viewerHeaders())) {
    expect(pages).toContain(`  ${name}: ${value}`)
  }
  expect(pages).toContain('  Referrer-Policy: no-referrer')
  expect(pages).toContain('  Cache-Control: public, max-age=0, must-revalidate, no-transform')
  expect(assets).toBe('/assets/*\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n')
})
