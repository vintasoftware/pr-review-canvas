# Static viewer

A static page that opens the canvas shared on a GitHub pull request, with nothing to install.
It is the first step of [ADR 0005](../docs/adr/0005-static-read-only-viewer.md). A reader signs in
with a GitHub App before any pull request opens, so each reads on their own rate limit and can open
the private repositories the app is installed on. A build with `VITE_REQUIRE_SIGN_IN=false` lets
anyone open public pull requests without signing in, as ADR 0005 first had it.

```bash
pnpm viewer:dev
```

The dev server, like the build, refuses to start while sign-in is required and no GitHub App is
configured: fill in `viewer/.env.local` (see [Run it locally](#run-it-locally)), or run
`VITE_REQUIRE_SIGN_IN=false pnpm viewer:dev` to read public pull requests anonymously.

Then open http://127.0.0.1:4174/?pr=vintasoftware/pr-review-canvas/110. The `pr` parameter takes
`owner/repo/123`, `owner/repo#123`, or the pull request's URL. `pnpm viewer:build` writes the static
files to `dist-viewer/`.

Before a change ships, run the checks in [MANUAL-TESTS.md](MANUAL-TESTS.md), and add to it when a
feature lands.

## How it works

The page boots the same `static/js/app.js` the local server serves. `main.ts` replaces `fetch` for
the page's `/api` calls, and `viewer-api.ts` answers them in the browser:

- The pull request, its comments, and the diff come from GitHub's REST API (`github-client.ts`),
  read with the server's own mappers (`src/github/pr.ts`, `src/github/comments.ts`) and diff parser
  (`src/git/diff-collector.ts`).
- The diff is GitHub's compare diff, which held 964 files and 4 MB when tried. For a range it
  refuses, GitHub answers 422, "The diff is taking too long to generate", and the page shows that
  error: such a pull request needs the local app, which diffs a clone.
- The canvas comes from a canvas comment on the pull request written by its author or by an owner,
  member, or collaborator of the repository (the local app's rule, from `src/host/canvas-author.ts`),
  read with `readCanvasComment` and `readCanvasZip` like an import. A canvas comment from anyone
  else is skipped, with a warning naming its author. With several, the viewer ranks them as the
  local app does (`rankCandidates`): a canvas of the head first, then one exported for this pull
  request, then the newest. It shows as ready, carried over, or outdated by the same rules as the
  local app.
- Review marks, dismissals, hidden threads, the choices the header saves (skin, theme, diff
  layout, and the inline switch), and every field of the settings dialog's Reading tab stay in
  `localStorage`. The dialog draws only that tab: the viewer reads no project config. No name a
  reader could read is written there: the storage key holds the SHA-256 of the repository, the
  pull request number, and the login, and a mark holds the SHA-256 of its layer key and file. The
  viewer reads marks back through the canvas on screen. Commit SHAs, point fingerprints, and
  comment ids are opaque and stay as they are. The browser keeps no comment text.
- Marks made on a canvas follow a later canvas generated from it, by the local app's rules
  (`marksFrom` in `src/review/carry-marks.ts`): a file mark where the file's diff is unchanged, a
  layer mark where the layer holds the same files and none changed. The page says where the marks
  came from. The browser keeps the commit of each canvas it opened with the commit of the canvas it
  was generated from, and the layer keys and paths of the canvas the marks were made on, hashed;
  the diff of that canvas comes from GitHub's compare. The state follows the local app's own
  rules (`src/store/state-store.ts`); only the storage differs (`review-state.ts`).
- A signed-in reader posts comments (on a line, as a reply, or on the pull request) and submits
  reviews with the server's own GitHub code (`src/github/post-comment.ts`,
  `src/github/post-review.ts`). The same checks run first: the line must be in the diff, the page
  must show the current head, an approval needs every layer reviewed, and the author cannot
  approve their own pull request. The head check reads the pull request again before the write, so
  a page left open across a push is refused instead of posting on the old head's lines. A refused
  write shows the hint that says what to do. The review body the page offers ends "Reviewed with
  the pr-review canvas viewer."
- The pending review is the reader's own pending review on GitHub (`src/github/pending-review.ts`):
  each draft and draft reply is a GraphQL write to it, one at a time and a second apart, and a
  review the reader started on GitHub's page shows in the viewer too. GitHub shows the drafts to
  the reader alone and notifies no one until the review is submitted, and it moves them to a new
  head itself. Submitting sends that review; a verdict on a review started before a push goes out
  as a second review of the head, after the first is sent as a comment, because GitHub keeps a
  pending review on the commit it began on. The browser keeps only which point each draft came
  from, under a hashed key.
- The pull request's author, signed in, resolves and reopens attention points on a canvas of the
  head, as in the local app's self-review. The viewer runs the local app's settle route
  (`src/server/routes/self-review-routes.ts`) with the same checks (`NOT_AUTHOR`,
  `CANVAS_STALE`), writes the settlement into the canvas (`withSettlement`), and shares the canvas
  comment again with the server's code (`shareGithubCanvas`), keeping the viewer link the comment
  already has. The reason can also go on the point's line as a comment. Revisions run one at a
  time. One tab of the browser resolves at a time: it holds a Web Lock named for the pull request
  and the canvas commit while it is open (`resolve-lock.ts`). Another tab says resolving is open
  elsewhere and offers "resolve here", which takes the lock over and refreshes the page first; the
  tab that loses the lock refreshes and says the same.
- Errors show GitHub's status and message, such as `HTTP 403: …`, without the local app's CLI
  wording.
- AI chat, generation, and import answer `NOT_IMPLEMENTED`.

## Sign in with GitHub

Sign-in uses a GitHub App and the authorization-code flow with PKCE (`auth.ts`). GitHub only hands
out a token for a code when the request carries the app's client secret, so the auth Worker in
[`worker/`](../worker/auth-worker.ts) does that exchange, the renewal before the token's eight
hours run out, and the revocation at sign-out
([ADR 0006](../docs/adr/0006-viewer-session-cookie.md)). It answers on the viewer's own origin at
`/__auth`, through the Pages Function in `functions/`, and has no address of its own. It stays a
Worker apart from the Pages project so that the client secret and the cookie key live only there:
every Pages deployment keeps an address of its own, and a secret changed on Pages reaches only the
next deployment, while a new cookie key in the Worker signs every reader out at once. It sees no API
traffic and stores nothing: the reader's tokens live in a cookie it encrypts. It answers only the
viewer's origin, which keeps other sites' pages out but not a script, which can claim any origin,
so a Cloudflare rule on the viewer's domain also limits sign-ins per address (see "Deploy").

On the page:

- The cookie, `__Host-pr-review-viewer-session`, holds the token and its refresh token, encrypted,
  and page script cannot read it. The page holds the access token alone, in memory, and asks
  `/__auth/session` for it on load and again before it expires. Neither `localStorage` nor
  `sessionStorage` holds either token.
- One sign-in serves every tab of the browser, and a restored or duplicated tab shares it. Tabs
  renew the token one at a time, under a Web Lock. The session ends seven days after sign-in,
  however often it was renewed, and the reader signs in again.
- Sign-out ends it in the browser: the Worker revokes the token on GitHub, which ends its refresh
  token at once and the token itself within about a minute, and drops the cookie. Other tabs find
  out at their next call to GitHub once it refuses the token. Other devices stay signed in, and the
  app stays authorized.
- The page asks GitHub for the reader's login (`GET /user`) once per token and keeps it in memory,
  where it keys the reader's review state, so storing a mark sends no request. A tab that only
  makes marks therefore notices a revoked token at its next request to GitHub, not before.
- GitHub answers read with the token stay in the page's memory, out of the browser's own cache too
  (`cache: 'no-store'`), so a reload asks GitHub again. Only anonymous answers are kept in
  `sessionStorage` between reloads.
- When GitHub fails a sign-in, the page names GitHub's HTTP status, as `github_unavailable_429`.
- While sign-in is required, the page sends GitHub nothing without a token: the landing page asks
  the reader to sign in, and comes back to the pull request they asked for. When GitHub stops
  accepting the token, the page goes back to that sign-in page and says so.
- With sign-in off, when GitHub stops accepting the token, the page signs out, says so, and
  carries on anonymously.
- A private pull request the reader cannot see is reported as not found, with a link to install
  the app when the build names its slug.

### Register the GitHub App

In GitHub, open Settings, then Developer settings, then GitHub Apps, then New GitHub App:

- Callback URL: the hosted viewer's URL, with a trailing `/`, and nothing else. For local work,
  register a second app whose callback URL is `http://127.0.0.1:4174/`. GitHub redirects only to
  these, and the host must match the one in the address bar (`127.0.0.1`, not `localhost`).
- Leave "Expire user authorization tokens" on (the settings page calls it "User-to-server token
  expiration"). Turn the webhook off.
- Leave "Enable Device Flow" off: with it on, anyone can get a reader's token with the public
  client ID alone. Leave "Request user authorization (OAuth) during installation" off and the
  Setup URL empty.
- Generate no private key: the viewer needs none, and a key gets tokens for every installation.
- Repository permissions: Contents read-only, and Pull requests read and write, which posting
  comments and reviews needs. Metadata read-only is added on its own. When you raise a permission
  on an app that is already installed, each installation's owner has to accept the change before
  it applies there.
- Generate a client secret.
- "Where can this GitHub App be installed?": Any account. An app kept to "Only on this account"
  signs in only its owner; for anyone else GitHub's authorize page answers 404. The app's
  settings page can change this later, under Advanced.
- Create the app under the organization (its Settings, Developer settings, GitHub Apps), or
  transfer it there, so organization owners manage it. "Revoke all user tokens", on its settings
  page, signs every reader out at once.

Install the app on each account or organization whose private pull requests should open.

### Run it locally

Copy `viewer/.env.example` to `viewer/.env.local` and fill in the Client ID (it starts with `Iv`;
the numeric App ID above it on the settings page is not it), the client secret, and optionally the
app's slug. `pnpm viewer:dev` then runs the Worker inside the dev server at `/__auth`. The secret
stays in the dev server's process: only names that start with `VITE_` reach the page. The cookie
key is new each time the server starts, so a restart signs the browser out.

### Run the built page locally

`pnpm viewer:build` then `pnpm viewer:preview` serves the production build at
http://127.0.0.1:4174 with the same response headers Cloudflare Pages sends, including the
Content-Security-Policy. The preview server runs the Worker at `/__auth` too, so sign-in works there
the same way it does under `pnpm viewer:dev`. Stop the dev server first: both use port 4174.

## Hosting

The viewer is static files on Cloudflare Pages, with one Pages Function,
`functions/__auth/[[path]].ts`, that hands `/__auth/*` to the auth Worker over a service binding
named in `viewer/wrangler.toml`. The Worker runs on Cloudflare Workers with no public address.
The build writes `dist-viewer/_headers` (see `headers.ts`), which Pages sends with every page:

- `Content-Security-Policy`: script only from the page's own origin, no inline script, network
  requests only to `api.github.com` and the page's own origin, images only from GitHub's avatar host, and
  no framing. Markdown shows an image hosted on GitHub as a link to it ("View image on GitHub"),
  and the page never requests it, so text in a pull request cannot track who reads it. Inline
  styles are allowed, as the local app allows them, for computed widths and colors and the style
  element mermaid draws with each diagram.
- `Referrer-Policy: no-referrer`, since the address holds a pull request's name, and GitHub's
  sign-in code on the way back from GitHub.
- `X-Content-Type-Options`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`,
  and `Strict-Transport-Security`.
- `Cache-Control` with `no-transform`, which keeps Cloudflare from adding its Web Analytics script
  to the page when the domain has analytics on.

The footer names the build as `<version>+<commit>`, so the code running can be matched to a commit.

### Deploy

`.github/workflows/viewer.yml` tests and builds the viewer on every pull request and push to main
that touches it, and deploys from a `viewer-v*` tag, through the `viewer-production` GitHub
environment, once a required reviewer of that environment approves the run. Nobody deploys from a
laptop. The workflow names the viewer's address and the GitHub App, and `viewer/wrangler.toml`
names the Pages project and its binding to the Worker, so changing any of them takes a commit,
which the reviewer sees. The job deploys the Worker first, then the site with its function.

The approval is the check that holds. A tag push runs the workflow file of the tagged commit, so
whoever pushes a tag can rewrite the workflow's own "tag is on main" step. Approve a run only for
a tag on a commit of main that you know.

The deploy job runs wrangler from `.github/deploy-tools`, which has its own `package-lock.json`, so
wrangler and every package under it are pinned. To move to a newer wrangler, change its version in
`.github/deploy-tools/package.json`, then refresh the lockfile:

```bash
npm install --prefix .github/deploy-tools --package-lock-only --ignore-scripts
```

One-time setup, as the hosted viewer was set up, to repeat it on another account or after losing
one of the pieces:

1. Register the GitHub App (see "Register the GitHub App"), with the viewer's address as its
   callback URL.
2. In Cloudflare, with the locked wrangler, on the account that hosts the viewer:

   ```bash
   npm ci --prefix .github/deploy-tools --ignore-scripts
   .github/deploy-tools/node_modules/.bin/wrangler login
   ```

   - Create the Pages project. `--force` is needed: without it, this wrangler creates a Workers
     project, which `wrangler pages deploy` cannot deploy to.

     ```bash
     .github/deploy-tools/node_modules/.bin/wrangler pages project create pr-viewer --production-branch=main --force
     ```

   - In the dashboard, add the viewer's domain under the Pages project's Custom domains.
   - Add a rate limiting rule to the domain's zone, under Security rules: block an address for 10
     seconds after 20 requests in 10 seconds that match
     `starts_with(http.request.uri.path, "/__auth/") and http.request.uri.path contains "token"`.
     The Free plan allows one such rule per zone.
   - Redirect the project's `pages.dev` address to the viewer's domain with a Bulk Redirect (301),
     with "Include subdomains", "Subpath matching", "Preserve path suffix" and "Preserve query
     string" on. Every deployment keeps a `pages.dev` address of its own that reaches the Worker,
     and the rate limiting rule does not cover those.
   - Set the Worker's secrets: the app's client secret, typed at the prompt, and the cookie key,
     32 random bytes. The first `secret put` offers to create the Worker; answer yes. A new cookie
     key signs every reader out, so setting one is also how to end every session at once.

     ```bash
     .github/deploy-tools/node_modules/.bin/wrangler secret put GITHUB_CLIENT_SECRET --config worker/wrangler.toml
     openssl rand -base64 32 | .github/deploy-tools/node_modules/.bin/wrangler secret put COOKIE_KEY --config worker/wrangler.toml
     ```

   - Create an API token with the account permissions "Cloudflare Pages: Edit" and "Workers
     Scripts: Edit", for this account only. Cloudflare has no narrower scope: the token can change
     every Pages project and Worker on the account, and so can every member of the account with
     those rights. An account that holds only the viewer keeps the rest out of reach.

3. In the repository:
   - Write the viewer's address and the app's client ID and slug in the `env` block of
     `viewer.yml`, and the Pages project's name in `viewer/wrangler.toml`. The build on every pull
     request uses them too.
   - Write the Cloudflare account's ID there too. It is no secret: without a token it opens
     nothing. Setting `VITE_REQUIRE_SIGN_IN: 'false'` in the Build step lets readers open public
     pull requests anonymously.
   - Add the `viewer-production` environment: deployment tags `viewer-v*`, required reviewers,
     and "Allow administrators to bypass configured protection rules" off. Add the API token as
     its secret, typed at the prompt:

     ```bash
     gh secret set CLOUDFLARE_API_TOKEN --env viewer-production
     ```

   - Add a tag ruleset on `refs/tags/viewer-v*` that restricts creations, updates, and deletions,
     with the repository admin role as its only bypass. A ruleset on `main` requires a pull
     request for every change, and refuses force pushes and deletion.
   - `release.yml` publishes to npm from `v[0-9]*.*.*` tags, and the `npm-release` environment
     allows the same, so a `viewer-v*` tag never starts it.

4. Install the app on each account or organization whose private pull requests should open.

Then a release is a tag, and its run waits for a reviewer's approval under "Review deployments"
on the run's page:

```bash
git tag viewer-v0.1.0 && git push origin viewer-v0.1.0
```

After a deploy, check with `curl -sI` that the viewer's address, a path under it, and one of its
assets send `Content-Security-Policy`, and that `/__auth` reaches the Worker and refuses another
origin:

```bash
curl -s -X POST -H 'Origin: https://example.com' -H 'content-type: application/json' -d '{}' https://pr-viewer.vinta.dev/__auth/session
curl -s -X POST -H 'Origin: https://pr-viewer.vinta.dev' -H 'content-type: application/json' -d '{}' https://pr-viewer.vinta.dev/__auth/session
```

They answer `{"error":"origin_not_allowed"}` and `{"error":"signed_out"}`. A 500 instead means the
function has no binding to the Worker: wrangler deploys the site without it when it cannot read
`viewer/wrangler.toml`.

Check that the `pages.dev` address redirects, and that the rate limiting rule applies. Send 40 empty
sign-ins, ten at a time; the Worker refuses each one itself. Send no made-up codes: those go on to
GitHub, and a burst of them could get the app blocked.

```bash
curl -sI https://pr-viewer-1r7.pages.dev/ | grep -i '^location'
seq 40 | xargs -P 10 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Origin: https://pr-viewer.vinta.dev' -H 'content-type: application/json' -d '{}' https://pr-viewer.vinta.dev/__auth/token | sort | uniq -c
```

Some answers are 429 and the rest 400. Cloudflare counts loosely, so more than 20 can get through.
Sign-in works again from that network after ten seconds.
Then follow "Built page" in `MANUAL-TESTS.md` on the hosted site.

## Limits

- A canvas whose diff GitHub refuses to generate (422) does not open: the page shows GitHub's
  error. Read that pull request in the local app.
- A signed-in reader has GitHub's 5,000 requests an hour of their own. A cold load of a pull
  request costs about six requests, and the rendered view of a Markdown file costs one more for
  each version of the file, the first time it shows. Answers are reused for five minutes, and the
  page's refresh command asks again. With sign-in off, anonymous reads are limited to 60 requests an
  hour per address, shared by everyone behind it, and GitHub counts a 304 against that too.
  The page never asks on a timer: a canvas shared after the page loaded shows on refresh, and
  so do the author's resolutions.
- A canvas names each hunk by its place in its file, as the author's `git diff` split it, and the
  viewer draws GitHub's diff. The two split the same way under git's default settings. When the
  author's git config splits hunks another way (`diff.interHunkContext`, for one), a hunk can be
  missing from the page or sit under another hunk's notes, and the viewer does not check for it.
- GitHub lists at most 250 commits of a comparison, so on a pull request with more, a
  `Settled-decision` line in a commit GitHub leaves out is not compared.
- The viewer does not read `pr-review.config.yml`, so two project settings do not reach it:
  - `canvas.keepForIdenticalDiff: false`. A canvas whose diff is identical to the head's, with
    the same `Settled-decision` lines in its commits, always stands for the head. In such a
    project the local app marks that canvas outdated and the viewer does not.
  - `sharing.mentionCanvas: false`. What a reader posts from the viewer still names the canvas:
    the review body's "Reviewed with the pr-review canvas viewer.", "from the pr-review
    canvas" on a posted attention point, and "from the pr-review canvas self-review" on the
    reason of a resolved one.
- Marks follow a new canvas only along canvases this browser opened: a canvas shared and
  replaced before the reader opened it breaks the line, and the marks stay on the older canvas.
  Following them costs one more request, the diff of the canvas the marks were made on, once.
- The Web Lock reaches the tabs of one browser on one viewer address. The local app, another
  browser, or the viewer on another address can revise the same canvas comment too. The viewer reads
  the comment again before it revises it, and keeps what was resolved there since. Two revisions
  within the same second or so can still cross, and then the one shared last wins.
- With sign-in off, anonymous readers see resolved review threads as open: GitHub's GraphQL API,
  which reports them, needs a token.
- A draft whose line a push changed goes out as an outdated comment on the commit it was written
  on, as GitHub posts it; the local app instead refuses the review until the draft is moved. A
  draft on a whole file, which only GitHub's page writes, is counted and goes out with the review,
  but the page does not draw it.
- While the reader has a pending review on GitHub, GitHub takes no single comment from them, so the
  page offers only the review. The local app does the same, and its sign-off submits that review
  with the local drafts added.
- On an outdated canvas, posting is off until the author shares a canvas of the current head:
  line numbers of the older commit mean something else on the head. A comment on the whole pull
  request names no lines, so the head check does not apply to it.
- The page leaves out the local app's commands: regenerate, export zip, generating a canvas for
  the head, and dropping a canvas zip. Its settings dialog has the Reading tab only. The
  bootstrap's `viewer: true` tells the shared page code to draw none of them (`isViewer` in
  `static/js/host.js`). With no canvas, the page shows the author the `/pr-review-canvas` command
  to run in their clone.
