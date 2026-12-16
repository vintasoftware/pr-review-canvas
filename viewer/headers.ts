// The response headers of the hosted viewer, written at build time to `_headers`, the file
// Cloudflare Pages reads them from. ADR 0005: the page holds a GitHub token, so it may load script
// only from its own origin and talk only to GitHub's API and its own origin, where the auth service
// answers at /__auth (ADR 0006).

/**
 * The Content-Security-Policy. Inline styles are allowed, as the local app allows them: the page
 * sets progress widths and colors that way, and mermaid writes a style element per diagram.
 * The page draws no image but avatars: Markdown shows an image hosted on GitHub as a link to it
 * (static/js/markdown.js), so text in a pull request cannot make the page load a tracker.
 */
export function viewerCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://avatars.githubusercontent.com",
    "font-src 'self'",
    "connect-src 'self' https://api.github.com",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ')
}

/** Every header the viewer's pages carry, by name. */
export function viewerHeaders(): Record<string, string> {
  return {
    'Content-Security-Policy': viewerCsp(),
    'X-Content-Type-Options': 'nosniff',
    // The address can hold a pull request's name, and holds GitHub's sign-in code on the way back.
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'Strict-Transport-Security': 'max-age=31536000',
  }
}

/**
 * The `_headers` file: the headers on every path, and a year's cache for the hashed assets.
 * `no-transform` keeps Cloudflare from adding its Web Analytics script to the page. The assets drop
 * the first Cache-Control before setting theirs, since Pages joins a header set twice.
 */
export function headersFile(): string {
  return [
    '/*',
    ...Object.entries(viewerHeaders()).map(([name, value]) => `  ${name}: ${value}`),
    '  Cache-Control: public, max-age=0, must-revalidate, no-transform',
    '',
    '/assets/*',
    '  ! Cache-Control',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n')
}
