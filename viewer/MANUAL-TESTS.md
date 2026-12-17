# Static viewer: manual tests

The checks to run by hand against real GitHub, a real GitHub App, a real Cloudflare deploy, and
browsers other than Chromium. Unit tests (`viewer/*.test.ts`, `worker/*.test.ts`) cover the routes,
the auth Worker, and review state against fakes. The Playwright specs in `browser/viewer/` run the
production build under its CSP in Chromium, with GitHub, its sign-in page, and the Worker's GitHub
calls faked; they run in `pnpm verify`.

Add a step here only when the unit tests and Playwright specs cannot show it (or where a quick
visual check across layouts or skins is needed), and put it under the trigger that calls for it.
Record each run in the table at the bottom, and remove any item from "Never run" once a run covers
it.

## Setup

- `viewer/.env.local` filled from `viewer/.env.example`, with the app's Client ID (it starts with
  `Iv`), its client secret, and its slug. The slug is optional for the viewer, but without it
  "Reading changes" step 2 shows no install link.
- The GitHub App is registered as [README.md](README.md#register-the-github-app) describes: Contents
  read-only, Pull requests read and write, **Expire user authorization tokens** on, **Enable Device
  Flow** off, installable on **Any account** (a private app signs in only its owner, so the second
  account gets a 404), and installed on the private test repository.
- For local checks: `pnpm viewer:dev`, then http://127.0.0.1:4174 (not `localhost`: the callback URL
  names `127.0.0.1`).
- A private test repository with a pull request that has a canvas comment generated with the CLI,
  and a second GitHub account that did not open that pull request. For "Every deploy" step 6, the
  canvas's summary or a layer's rationale, or a Markdown file the pull request changes, holds a
  Mermaid diagram: the pull request's description renders none.

## Every deploy

Run on the hosted site after every `viewer-v*` deploy (about 10 minutes):

1. **Headers and no injected script**: check with `curl -sI` that the viewer's address (`/`), a path
   under it, and one hashed asset under `/assets/` carry `Content-Security-Policy`,
   `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, and the other headers in
   `viewer/headers.ts`. Confirm HTML sends
   `Cache-Control: public, max-age=0, must-revalidate, no-transform`, `/assets/*` sends
   `Cache-Control: public, max-age=31536000, immutable`, and the fetched HTML holds no script
   Cloudflare added (such as Web Analytics).
2. **`/__auth` binding and origin check**:

   ```bash
   curl -s -X POST -H 'Origin: https://example.com' -H 'content-type: application/json' -d '{}' https://pr-viewer.vinta.dev/__auth/session
   curl -s -X POST -H 'Origin: https://pr-viewer.vinta.dev' -H 'content-type: application/json' -d '{}' https://pr-viewer.vinta.dev/__auth/session
   ```

   They answer `{"error":"origin_not_allowed"}` (403) and `{"error":"signed_out"}` (401). A 500
   means the Pages Function has no binding to the Worker: wrangler deploys the site without it when
   it cannot read `viewer/wrangler.toml`.

3. **Redirects and no public Worker address**:
   - `http://pr-viewer.vinta.dev/` redirects to `https://`.
   - The `pages.dev` address redirects to the viewer's domain, including a `POST` to a
     per-deployment `<deploy-hash>.pr-viewer-1r7.pages.dev/__auth/token` (the rate-limit bypass the
     Bulk Redirect exists to close). The deploy job's log names that address in its "Deployment
     complete!" line:

     ```bash
     curl -sI https://pr-viewer-1r7.pages.dev/ | grep -i '^location'
     curl -s -o /dev/null -D - -X POST -H 'Origin: https://pr-viewer.vinta.dev' -H 'content-type: application/json' -d '{}' https://<deploy-hash>.pr-viewer-1r7.pages.dev/__auth/token | grep -iE '^(http/|location:)'
     ```

   - The auth Worker has no public `workers.dev` or preview URL (`workers_dev = false`,
     `preview_urls = false`): the deploy job's log says "No targets deployed" for it.
4. **Rate limiting rule**: send 40 empty sign-ins, ten at a time; the Worker refuses each itself.
   Never send made-up codes: those go on to GitHub, and a burst of them could get the app blocked.

   ```bash
   seq 40 | xargs -P 10 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Origin: https://pr-viewer.vinta.dev' -H 'content-type: application/json' -d '{}' https://pr-viewer.vinta.dev/__auth/token | sort | uniq -c
   ```

   Some answers are 429 and the rest 400 (Cloudflare counts loosely, so more than 20 can get
   through). Sign-in works again from that network after ten seconds.

5. **Footer commit**: open the hosted site and check that the footer reads
   `pr-review <version>+<commit>`, matching the tagged commit.
6. **Live smoke**: sign in with GitHub (in devtools Network, `/__auth/token` answers `expiresIn`
   near `28800`, not `null`), open the private test pull request, confirm a Mermaid diagram renders
   with no Content-Security-Policy or console errors, post one comment and verify it on GitHub, then
   sign out.

## Auth changes

Run when changing `viewer/auth.ts`, `viewer/account.ts`, `worker/`, `viewer/functions/`, or the
GitHub App settings:

1. **Sign-out, token revocation, and copied-cookie replay**: sign in on two tabs. Before signing
   out, copy the `__Host-pr-review-viewer-session` cookie value and, from the Network tab, the
   access token an `api.github.com` request sends. Sign out on tab 1: it returns to the sign-in page
   and stays signed out on reload. A minute later, tab 2's next action says the GitHub sign-in
   ended, and GitHub answers 401 to the copied token. Replaying the copied cookie against
   `/__auth/session` returns only that same revoked token:

   ```bash
   curl -s -X POST -H 'Origin: https://pr-viewer.vinta.dev' -H 'content-type: application/json' \
     -H 'Cookie: __Host-pr-review-viewer-session=<value>' -d '{}' \
     https://pr-viewer.vinta.dev/__auth/session
   ```

   (Point `Origin` and the URL at `http://127.0.0.1:4174` when running locally.)

2. **Revoking the app on GitHub**: revoke the app in GitHub (Settings, Applications, Authorized
   GitHub Apps) and refresh. The page returns to the sign-in page and says the GitHub sign-in ended;
   no request went out to `api.github.com` without a token (other than CORS preflights). Sign in
   again and confirm the session recovers cleanly.
3. **Token renewal after eight hours**: sign in, let the 8-hour access-token lifetime pass (for
   example, come back the next day), then reload and post a comment with a second tab open. Both
   tabs stay signed in without re-authorizing.
4. **Arriving from GitHub while signed in**: follow the "Open the canvas in the viewer" link on a
   GitHub pull request's canvas comment while already signed in. The pull request opens signed in
   across the cross-site navigation (`SameSite=Strict` cookie).
5. **Firefox and Safari (hosted HTTPS)**: sign in, open a second tab, and reload. Confirm the
   session holds across tabs under `Cross-Origin-Opener-Policy: same-origin`, Web Locks, and the
   `__Host-` cookie.
6. **Second account**: sign in with the second GitHub account and verify the app authorizes an
   account other than its owner.

## Posting changes

Run when changing comments, pending reviews, review sign-off, or self-review. Check each posted
comment and review on GitHub:

1. **Single comments (REST)**: post a comment on one line of the new side, a range (drag across
   several lines), a deleted line on the old side, a reply in an existing thread, a comment on the
   whole pull request, and a comment from an attention point. Reload: the attention point shows as
   posted.
2. **Pending review (GraphQL) and review body**: add drafts on a multi-line range, a deleted line,
   an attention point, and as a reply to an existing thread; edit one and delete one. On GitHub's
   own page, confirm they appear as your pending review, and add one line draft and one whole-file
   comment there. Reload the viewer: both the GitHub line draft and the whole-file-comment warning
   appear, and the sign-off dialog counts them all and links the comment posted in step 1. Submit a
   comment-only review: all drafts (including the whole-file comment) arrive inside that one review,
   the second account gets no email until submission, and after a reload the attention point shows
   as posted.
3. **Pending review started on GitHub after load**: with no pending review when the viewer loaded,
   start one on GitHub's page, then try posting a single comment from the still-open viewer tab. It
   is refused with the viewer's pending-review message (confirming `pendingReviewRefusal` matches
   GitHub's live error wording).
4. **Discard pending review**: write new drafts, delete one, and discard the rest; the page asks
   first, its pending count drops at once, without a reload, and GitHub shows no pending review
   afterward.
5. **Second-account approval**: as the second account, mark every layer reviewed and approve. The
   approval arrives on GitHub.
6. **Interop with the local app**: with a draft open in the viewer, open the pull request in the
   local review app (its points and line comments offer only **add to review**), add a draft there,
   and sign off: the dialog counts the viewer's draft, and both arrive on GitHub inside one review.
7. **Drafts across a push**: after each push, generate and share a canvas of the new head. On a
   canvas of an older commit the page posts nothing and shows drafts only in the review panel.
   - With a draft written before a push that changes only other files, reload: the draft stays on
     its line, not under "Written on an earlier diff". Approve as the second account: the drafts go
     out as a comment review, then the approval as a second review of the head.
   - With a draft written before a push that changes its line, reload: it sits under "Written on an
     earlier diff". Submit a review: GitHub posts it as an outdated comment.
8. **Self-review**: as the pull request's author on a canvas of the head whose comment carries a
   viewer link (when testing locally, publish with `sharing.viewerLink: https://example.com` to
   check the rewrite too), resolve a point with "also post the reason as a comment on this line"
   ticked. The reason arrives on the point's line on GitHub, the canvas comment's resolved count
   goes up, and its viewer link points at _this_ viewer (`http://127.0.0.1:4174/?pr=…` locally, or
   the hosted origin). Reload at once: the point shows as resolved. Resolve another point: the
   canvas comment counts both. Open each and reopen it; the canvas comment follows.

## Reading changes

Run when changing `viewer/github-client.ts`, canvas loading, diffs, or rendered Markdown:

1. **Private repository**: signed in, open the private test pull request. It opens like a public
   one, a Markdown file renders in its document view, and a review thread resolved on GitHub shows
   as resolved.
2. **Private repository without the app**: open a private pull request in a repository the app is not
   installed on. The page says it was not found, or the app is not installed, and links the install
   page.
3. **Public repository without the app**: signed in, open a public pull request with a canvas in a
   repository the app is not installed on. Reading works; attempting to post is refused and names
   the permission and installation the app needs.
4. **Fork pull request**: open `?pr=vintasoftware/pr-review-canvas/107`, choose "view stale canvas",
   and open a Markdown file's rendered view (GitHub serves the fork commit through the base
   repository).
5. **Merged pull request**: open a squash-merged pull request with a canvas whose head branch has
   been deleted. The diff and canvas load.

## Rare

Run only when changing the relevant permission, build guard, CSS, or anonymous mode:

- **Read-only permission**: with the test app's Pull requests permission set to read-only, posting
  fails and names the permission the app needs. _(Note: raising the permission back afterward
  requires each installation's owner to re-accept the permission update on GitHub.)_
- **Missing `VITE_GITHUB_CLIENT_ID` guard**: stop the dev server, move `viewer/.env.local` aside,
  and run `pnpm viewer:dev` and `pnpm viewer:build`. Both stop with an error naming
  `VITE_GITHUB_CLIENT_ID`. Put the file back. _(Remove once covered by a unit test.)_
- **Stranger's canvas comment**: on a public test repository of your own with a pull request that
  has a canvas, have a second GitHub account with no role on that repository post a copy of the
  canvas comment. Open the pull request in the viewer: it still shows the author's canvas and warns
  naming the second account. Add the second account as a collaborator and reload: its canvas loads.
  _(Verifies GitHub's real `author_association` values.)_
- **Visual check of viewer-only UI**: glance at the landing page, `.viewer-account` strip,
  error/notice text, and "resolving in another tab" bar (`viewer/viewer.css`) at narrow widths and
  across skins and light/dark themes. Playwright runs the viewer specs only at 1440 px in the
  default skin.
- **Anonymous build** _(only if a deploy sets `VITE_REQUIRE_SIGN_IN=false`)_: run
  `VITE_REQUIRE_SIGN_IN=false pnpm viewer:dev` (noting GitHub's 60 anonymous requests/hour limit).
  Open a public pull request with a canvas and a resolved review thread: the canvas loads
  anonymously, and the resolved thread shows as open while signed out and resolved once signed in.

## Never run

Checks not yet run against real GitHub, Cloudflare, or browsers. Remove an item here once a run in
the table below covers it:

- The second-account steps (sign-in, approval, two-review approval after a push, stranger canvas).
- Token renewal after eight hours.
- Firefox and Safari on the hosted site.
- A public repository where the app is not installed.
- A merged pull request (squash-merged with a deleted head branch).
- More than 100 comments on a pull request that has a canvas.
- A pull request large enough for GitHub to refuse its diff (422); a unit test covers the error
  shown.
- A Markdown file over 1 MB; a unit test covers the refusal shown.

## Runs

Rows before 2026-12-17 refer to the earlier section headings. New rows name the trigger group and
steps run.

| Date       | Commit    | Who | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | --------- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-23 | `e53405a` |     | Sign-in, reading a private pull request, and one comment: all worked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-12-07 | `79b6d27` |     | "The rendered view of a Markdown file" steps 1 to 4, signed out on the built page: all worked. Step 5 and the mermaid block of step 6 were not run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-15 | `583869b` |     | The hosted site, `viewer-v0.1.0`: its headers and `/__auth` checks, sign-in and sign-out, reading a private pull request, one comment, two drafts in one comment-only review, and resolving a point. Worked, except: a point resolved within a minute before a reload was lost when another was resolved, some sign-ins failed with a 502, and Cloudflare added its analytics script, which the CSP blocked. Not run: the rate limit, a mermaid diagram, a second account, and a copied cookie or token after sign-out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-12-16 | `45a1fd5` |     | The hosted site, `viewer-v0.1.1`: the headers and `/__auth/session` checks, signing in and out, and "Self-review" step 3 all worked, and the page loads no analytics script. Resolving a point took 6 to 7 seconds. The rate limit was not run: the test then in the README sent made-up codes to GitHub.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-12-16 | `e8ca5a1` |     | The hosted site, `viewer-v0.1.2`: the headers and `/__auth` checks, "Self-review" step 3, and the link to a just-posted comment in the review body all worked. Resolving a point took about 4 seconds. The Worker's rate limit never applied: 150 empty sign-ins in 4 seconds, then 300 in 94 seconds, all got through. With the rate limiting rule added to the domain, 11 of 40 were blocked, and sign-ins got through again 15 seconds later. The `pages.dev` addresses redirect. Not run: a new sign-in, a mermaid diagram, a second account, and a copied cookie or token after sign-out.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-12-16 | `aaad2dc` |     | The hosted site, `viewer-v0.1.3`: the headers and `/__auth` checks, the `pages.dev` redirects, and signing out and in all worked. After sign-out, GitHub answered 401 to another tab's token, and that tab said the sign-in had ended. The rate limiting rule blocked 20 of 40 empty sign-ins. Run on `viewer-v0.1.2` the same day, and worked: signing out and in, a draft that survived a reload, a comment-only review with it, and a mermaid diagram, added to a file's text in the browser. Not run: a second account, and a copied cookie after sign-out.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-12-17 | `aaad2dc` |     | The hosted site, `viewer-v0.1.3`, on `fjsj/pr-review-viewer-test`: Every deploy 1 to 6, Auth 1, 2 and 4, Posting 1 to 4, 6 and 8, Reading 1, 2 and 4, and the `VITE_GITHUB_CLIENT_ID` guard all worked. Auth 1 covered the copied cookie: after sign-out it returns only the revoked token, and GitHub answers 401 to it. Reading 2 used a repository that does not exist; Reading 5 used a pull request merged with a merge commit. Found: after a discard or a deleted draft the pending count stayed until a reload, since GitHub read back what it had just deleted, and Chrome warned about `interest-cohort` in `Permissions-Policy` (both fixed since); the step 3 `curl -sI` with `-d` failed; and the pending bar leaves out a whole-file draft, which the page warns about and the sign-off dialog counts. Not run: a Mermaid diagram (the test pull request has none), Posting 7 (it needs a canvas of each new head), a deleted line, a second account, and the visual check beyond the landing page. |
