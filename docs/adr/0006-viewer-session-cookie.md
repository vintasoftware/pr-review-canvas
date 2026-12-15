# The viewer keeps the GitHub session in an encrypted first-party cookie

Status: proposed

ADR 0005 had each viewer tab sign in on its own and keep its access token and refresh token in its
own `sessionStorage`, with a Worker on its own `workers.dev` address doing the code exchange. That
had costs:

- A browser restores `sessionStorage` with a restored or reopened tab, so a tab closed without
  signing out came back signed in, with a refresh token that lasts six months.
- `sessionStorage` is written to the browser profile on disk, and any script in the page reads it.
- A duplicated tab copied the token pair. A refresh token works once, so the second tab to renew
  was signed out.
- Sign-out reached only the tab it was pressed in.

GitHub's tokens are bearer tokens and cannot be bound to a browser. What the design controls is
where the tokens rest, who can read them, and how long a stolen one stays useful.

## Decision

The auth service keeps the tokens in a cookie that page script cannot read, and the page holds
only the access token, in memory.

- **Same origin.** The service answers at `/__auth/*` on the viewer's own address, so its cookie is
  first-party. A cookie set by `workers.dev` would be a third-party cookie, which browsers block.
  The CSP's `connect-src` is `'self' https://api.github.com`.
- **The cookie.** `__Host-pr-review-viewer-session`, with `HttpOnly; Secure; SameSite=Strict;
Path=/`. Its value is the access token, the refresh token, the token's expiry and the time of
  sign-in, encrypted and authenticated with AES-GCM under `COOKIE_KEY`, a Worker secret. `__Host-`
  ties it to the exact origin, so another `vinta.dev` site can neither set nor read it.
- **Seven days.** The service refuses a session seven days after sign-in, and the cookie's
  `Max-Age` ends then too. Renewals do not extend it. The service checks the sign-in time inside the
  sealed value, so a copied cookie stops working on that date too.
- **Routes.** All are `POST` with a JSON body, and the `Origin` must be the viewer's. `/token`
  trades the code and PKCE verifier and sets the cookie. `/session` answers the access token, and
  renews the pair first when the token has a minute left or less, the margin at which the page asks: renewing ends the old access token at GitHub, so no tab may still be using it. `/revoke` revokes the token on
  GitHub, which ends its refresh token too, and drops the cookie. `/token` and `/session` answer the
  access token and its lifetime, never the refresh token.
- **The page** asks `/session` on load. Before the token expires it asks again, and every tab makes
  its calls to the service inside one Web Lock, so one tab at a time spends the refresh token and
  the others read the renewed cookie. Nothing about the session goes to `sessionStorage` or
  `localStorage`; the pending sign-in's state and PKCE verifier stay in `sessionStorage` until GitHub
  redirects back.

### Where the service runs

Pages Functions cannot hold the Worker's rate-limit binding, and the rate limit is what stops a
script from spending the app's GitHub quota for everyone. So the Worker stays, with no public
address of its own (`workers_dev = false`), and a one-line Pages Function at `/__auth/*` hands each
request to it over a service binding. The Pages project's `viewer/wrangler.toml` names the binding.

## Considered options

- **The whole service as Pages Functions.** One deployable, but no rate limit.
- **A Worker on a route of the viewer's domain** (`pr-viewer.vinta.dev/__auth/*`). Same origin with
  the rate limit, but the deploy token would need the Workers Routes permission on the `vinta.dev`
  zone, which reaches every site on it, and the zone would have to sit in the viewer's Cloudflare
  account.
- **Moving the viewer to Workers static assets.** One Worker serves the page and `/__auth`, but a
  custom domain on a Worker needs the zone in the same account, as the route does.
- **Telling other tabs at sign-out** with a `BroadcastChannel`. GitHub stops taking a revoked token
  within about a minute, and the other tabs then find they are signed out, so it was left out.

## Consequences

- One sign-in serves every tab of the browser. It ends after seven days or at sign-out, and
  sign-out ends it in every tab, each one at its next call to GitHub. A reader who revokes the app
  on GitHub keeps a cookie that still opens: until the token's renewal fails, up to eight hours,
  each load signs in and then says the sign-in ended, and signing in again replaces it.
- A restored or duplicated tab shares the browser's session instead of carrying a copy of it.
- The page asks GitHub for the reader's login once per token, so storing a review mark waits on no
  request. A tab that only makes marks notices a revoked token at its next request to GitHub.
- What a script in the page could take is the access token, while the page is open, for eight hours
  at most. The refresh token is never in reach of page script.
- A copied cookie still works, until the seven days are up or the reader signs out, as most sites'
  session cookies do.
- Each page load makes one call to `/session`, which reaches GitHub only to renew. Only calls that
  reach GitHub count against the rate limit.
- `COOKIE_KEY` is a second Worker secret. Changing it signs every reader out, which makes it the
  kill switch.
- The service writes the cookie only when it changes, at sign-in and renewal, so a call that read
  the old cookie cannot write it back over a newer one.
- This supersedes ADR 0005's `sessionStorage` decision and its Worker on `workers.dev`. The rest of
  ADR 0005 stands.
