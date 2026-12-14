# Static viewer (proof of concept)

A static page that opens the canvas published on a GitHub pull request, with nothing to install.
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
out a token for a code when the request carries the app's client secret, so the Worker in
[`worker/`](../worker/auth-worker.ts) does that one exchange, and the refresh before the token's
eight hours run out. The Worker keeps no token and sees no API traffic.

On the page:

- The token and its refresh token live in `sessionStorage` and end with the tab. Sign-out forgets
  them; the app stays authorized on GitHub until the reader revokes it in their settings.
- GitHub answers read with the token stay in the page's memory. Only anonymous answers are kept
  in `sessionStorage` between reloads.
- While sign-in is required, the page sends GitHub nothing without a token: the landing page asks
  the reader to sign in, and comes back to the pull request they asked for. When GitHub stops
  accepting the token, the page goes back to that sign-in page and says so.
- With sign-in off, when GitHub stops accepting the token, the page signs out, says so, and
  carries on anonymously.
- A private pull request the reader cannot see is reported as not found, with a link to install
  the app when the build names its slug.

### Register the GitHub App

In GitHub, open Settings, then Developer settings, then GitHub Apps, then New GitHub App:

- Callback URL: `http://127.0.0.1:4174/` for local work, plus the hosted viewer's URL. GitHub
  redirects only to these, and the host must match the one in the address bar (`127.0.0.1`, not
  `localhost`).
- Leave "Expire user authorization tokens" on. Turn the webhook off.
- Repository permissions: Contents read-only, and Pull requests read and write, which posting
  comments and reviews needs. Metadata read-only is added on its own. When you raise a permission
  on an app that is already installed, each installation's owner has to accept the change before
  it applies there.
- Generate a client secret.
- "Where can this GitHub App be installed?": Any account. An app kept to "Only on this account"
  signs in only its owner; for anyone else GitHub's authorize page answers 404. The app's
  settings page can change this later, under Advanced.

Install the app on each account or organization whose private pull requests should open.

### Run it locally

Copy `viewer/.env.example` to `viewer/.env.local` and fill in the Client ID (it starts with `Iv`;
the numeric App ID above it on the settings page is not it), the client secret, and optionally the
app's slug. `pnpm viewer:dev` then runs the Worker inside the dev server at
`/__auth`. The secret stays in the dev server's process: only names that start with `VITE_` reach
the page.

### Run the built page locally

`pnpm viewer:build` then `pnpm viewer:preview` serves the production build at
http://127.0.0.1:4174 with the same response headers Cloudflare Pages sends, including the
Content-Security-Policy. The preview server runs the Worker at `/__auth` too, so sign-in works there
the same way it does under `pnpm viewer:dev`. Stop the dev server first: both use port 4174.

## Hosting

The viewer is static files on Cloudflare Pages, and the auth Worker runs on Cloudflare Workers.
The build writes `dist-viewer/_headers` (see `headers.ts`), which Pages sends with every page:

- `Content-Security-Policy`: script only from the page's own origin, no inline script, network
  requests only to `api.github.com` and the auth Worker, images only from GitHub, and no framing.
  GitHub's image hosts are `github.com`, `*.githubusercontent.com`, and, by its exact name, the S3
  bucket an uploaded image's address redirects to (`github-production-user-asset-6210df`).
  Inline styles are allowed, as the local app allows them, for computed widths and colors and the
  style element mermaid draws with each diagram.
- `Referrer-Policy: no-referrer`, since the address holds a pull request's name, and GitHub's
  sign-in code on the way back from GitHub.
- `X-Content-Type-Options`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`,
  and `Strict-Transport-Security`.

The footer names the build as `<version>+<commit>`, so the code running can be matched to a commit.

### Deploy

`.github/workflows/viewer.yml` tests and builds the viewer on every pull request and push to main
that touches it, and deploys only from a `viewer-v*` tag on a commit of main, through the
`viewer-production` GitHub environment. Nobody deploys from a laptop.

The deploy job runs wrangler from `.github/deploy-tools`, which has its own `package-lock.json`, so
wrangler and every package under it are pinned. To move to a newer wrangler, change its version in
`.github/deploy-tools/package.json`, then refresh the lockfile:

```bash
npm install --prefix .github/deploy-tools --package-lock-only --ignore-scripts
```

One-time setup:

1. In Cloudflare, create a Pages project for the viewer, and an API token that can edit that
   project and Workers on the account, and nothing else.
2. Set the Worker's client secret once, with the locked wrangler:

   ```bash
   npm ci --prefix .github/deploy-tools --ignore-scripts
   ```

   ```bash
   .github/deploy-tools/node_modules/.bin/wrangler secret put GITHUB_CLIENT_SECRET --config worker/wrangler.toml
   ```

3. In the repository's settings, add the `viewer-production` environment, limited to `viewer-v*`
   tags, with the secret `CLOUDFLARE_API_TOKEN`. Add the repository variables
   `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_PAGES_PROJECT`, `VIEWER_ORIGIN` (the Pages site, as
   `https://viewer.example.com`), `VIEWER_AUTH_WORKER_URL`, `VIEWER_GITHUB_CLIENT_ID`, and
   `VIEWER_GITHUB_APP_SLUG`. The build on every pull request reads them too, and fails without the
   client ID and the Worker URL while sign-in is required. `VIEWER_REQUIRE_SIGN_IN` set to `false`
   lets readers open public pull requests anonymously.
4. Add `VIEWER_ORIGIN` followed by `/` to the GitHub App's callback URLs.

Then a release is a tag:

```bash
git tag viewer-v0.1.0 && git push origin viewer-v0.1.0
```

## Limits

- A canvas whose diff GitHub refuses to generate (422) does not open: the page shows GitHub's
  error. Read that pull request in the local app.
- A signed-in reader has GitHub's 5,000 requests an hour of their own. A cold load of a pull
  request costs about six requests, and the rendered view of a Markdown file costs one more for
  each version of the file, the first time it shows. Answers are reused for five minutes, and the
  page's refresh command asks again. With sign-in off, anonymous reads are limited to 60 requests an
  hour per address, shared by everyone behind it, and GitHub counts a 304 against that too.
  The page never asks on a timer: a canvas published after the page loaded shows on refresh, and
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
- Marks follow a new canvas only along canvases this browser opened: a canvas published and
  replaced before the reader opened it breaks the line, and the marks stay on the older canvas.
  Following them costs one more request, the diff of the canvas the marks were made on, once.
- The Web Lock reaches the tabs of one browser on one viewer address. The local app, another
  browser, or the viewer on another address can revise the same canvas comment meanwhile, and the
  revision shared last wins: the viewer does not read the comment again before it revises it. One
  read of the comment by id took about 0.7 s and one request, or about 0.6 s and no request when
  GitHub answers 304.
- With sign-in off, anonymous readers see resolved review threads as open: GitHub's GraphQL API,
  which reports them, needs a token.
- A draft whose line a push changed goes out as an outdated comment on the commit it was written
  on, as GitHub posts it; the local app instead refuses the review until the draft is moved. A
  draft on a whole file, which only GitHub's page writes, is counted and goes out with the review,
  but the page does not draw it.
- While the reader has a pending review on GitHub, GitHub takes no single comment or review from
  them, the local app's included (#173): submit or discard the review first.
- On an outdated canvas, posting is off until the author publishes a canvas of the current head:
  line numbers of the older commit mean something else on the head. A comment on the whole pull
  request names no lines, so the head check does not apply to it.
- The page leaves out the local app's commands: regenerate, export zip, generating a canvas for
  the head, and dropping a canvas zip. Its settings dialog has the Reading tab only. The
  bootstrap's `viewer: true` tells the shared page code to draw none of them (`isViewer` in
  `static/js/host.js`). With no canvas, the page shows the author the `/pr-review-canvas` command
  to run in their clone.
