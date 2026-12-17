# Static viewer: manual tests

The checks to run by hand before a viewer change ships. Unit tests cover the routes and the
sign-in flow against fakes. The Playwright specs in `browser/viewer/` run the production build
under its CSP, with GitHub, its sign-in page, and the auth service faked in the browser; they run in
`pnpm verify`. These checks cover what only a real GitHub, a real GitHub App, and a real Cloudflare
deploy show. Add a section when a feature lands, and record the last run at the bottom.

## Setup

- `viewer/.env.local` filled from `viewer/.env.example`, with the app's Client ID (it starts with
  `Iv`), its client secret, and its slug. The slug is optional for the viewer, but without it
  "Reading a private repository" step 2 shows no install link.
- The GitHub App has Contents read-only and Pull requests read and write, can be installed on any
  account (a private app signs in only its owner, so the second account below gets a 404), and is
  installed on the test repository.
- `pnpm viewer:dev`, then http://127.0.0.1:4174 (not `localhost`: the callback URL names
  `127.0.0.1`). This build requires sign-in. For "Reading without signing in", run
  `VITE_REQUIRE_SIGN_IN=false pnpm viewer:dev` instead.
- A private test repository with a pull request that has a canvas comment, generated with the
  CLI. For the sign-off tests, a second GitHub account that did not open that pull request.

## Sign-in required

With the default build (`pnpm viewer:dev` with `viewer/.env.local` filled in):

1. Open http://127.0.0.1:4174. The landing page asks to sign in and shows no pull request field.
2. Open `?pr=vintasoftware/pr-review-canvas/110` signed out. The page names that pull request and
   asks to sign in. In devtools, no request has gone to `api.github.com`.
3. Sign in. The page comes back to #110 and opens it. Every request to `api.github.com` carries an
   `Authorization` header.
4. Revoke the app in GitHub (Settings, Applications, Authorized GitHub Apps) and refresh. The page
   goes back to the sign-in page and says the GitHub sign-in ended; no request went
   out without a token.
5. Stop the dev server, move `viewer/.env.local` aside, and run `pnpm viewer:dev` and
   `pnpm viewer:build`. Both stop with an error naming `VITE_GITHUB_CLIENT_ID`. Put the file back.

## Reading without signing in

Run these on a build with `VITE_REQUIRE_SIGN_IN=false`. GitHub allows 60 anonymous requests an
hour per address, and one page load takes about six. Run these first, and save the signed-out half
of "Reading a private repository" step 3 for when the limit has room; the page says when it runs
out.

1. Open a public pull request whose canvas matches its head, such as
   `?pr=vintasoftware/pr-review-canvas/110`. The canvas opens ready, with layers, diffs, and points.
2. Open one whose canvas is older, such as `/123`. The page says the canvas is outdated, and
   "view stale canvas" shows it with its own diffs.
3. Open one with no canvas comment, such as `/131`. The page says there is no canvas.
4. Mark a file reviewed, switch the diff layout and the inline switch, and reload. The mark and
   both choices are still there, and no command said it could not save.
5. The top strip reads "Reading anonymously: public pull requests only." and posting is off, with
   "sign in with GitHub to post comments and reviews".
6. Open a private pull request. The page says it was not found, or is not public, and suggests
   signing in.
7. On every screen (ready, outdated, no canvas, and an outdated canvas opened with "view stale
   canvas"), the header has refresh, settings, and help but no regenerate or export zip; nothing
   offers to generate a canvas or to drop a zip; and the footer says "hosted viewer". With no
   canvas, the page shows the author `/pr-review-canvas <number>` to run.

## Reading settings

1. Open a pull request with a canvas and press settings. The dialog has one tab, Reading.
2. Change every field: Hide code by default, Background, Diff layout, Show layers, Read by
   attention points, Start collapsed, Compact attention points, Full-width text, Point colors, the
   kinds Hide comments hides, and Going to a hidden item. Save. The page follows each one.
3. Reload. Each field holds its value and the page opens by it.
4. Sign out and sign in again. The fields still hold their values.

## Marks on a new canvas

1. Mark a layer and a file in another layer reviewed. As the author, push a commit that changes
   one file of the marked layer, and publish a canvas for it from the earlier one (an incremental
   canvas).
2. Refresh. The page says the review progress carried over from the earlier canvas: the file
   mark whose diff did not change is still there, and the layer mark is gone.
3. Reload. The carried marks are still there.

## Nothing readable in localStorage

1. Signed in, open a pull request with a canvas. Mark a layer and a file reviewed, dismiss a point,
   and hide a thread.
2. In devtools, read every `localStorage` entry. None names the repository, the pull request
   number, your login, a layer, or a file path: the review state's key ends in a 64-character hash,
   and each mark reads `layer:<hash>` or `layer:<hash>/file:<hash>`.
3. Reload. The marks, the dismissal, and the hidden thread are still there.

## Sign-in

1. Click "sign in with GitHub". GitHub's authorize page names the app; approve it. The page comes
   back to the same pull request and the strip shows "Signed in to GitHub as @login."
2. Cancel on GitHub's authorize page instead. The page comes back and says the sign-in was
   cancelled.
3. Open the viewer in a new tab, and duplicate a tab. Both are signed in, with no sign-in of their
   own. In devtools, Application shows the cookie `__Host-pr-review-viewer-session` as HttpOnly,
   Secure, SameSite Strict, and neither local nor session storage holds a token.
4. Close a signed-in tab, sign out in another, and reopen the closed tab from the browser's
   history. It is signed out.
5. Sign in on two tabs. Before signing out, copy the cookie's value and, from the Network tab, the
   access token a request to `api.github.com` sends. Sign out on one tab. The page goes back to
   asking for sign-in (with sign-in off, the strip goes back to reading anonymously), and a reload
   stays signed out. A minute later, the other tab, at its next action, says the GitHub sign-in
   ended, and GitHub answers 401 to the copied token. The copied cookie gets
   nothing better: `/__auth/session` answers it the same revoked token (`curl -X POST -H 'Origin:
http://127.0.0.1:4174' -H 'content-type: application/json' -H
'Cookie: __Host-pr-review-viewer-session=<value>' -d '{}' http://127.0.0.1:4174/__auth/session`).
6. With sign-in off, revoke the app in GitHub (Settings, Applications, Authorized GitHub Apps) and
   reload. The strip says the GitHub sign-in ended, and the page carries on
   anonymously.

## Reading a private repository

1. Signed in, open the private test pull request. It opens like a public one.
2. Open a private pull request in a repository the app is not installed on. The page says it was
   not found, or the app is not installed, and links the install page. The footer says "hosted
   viewer", and nothing mentions a clone.
3. Resolve a review thread on GitHub and refresh. Signed in, it shows as resolved; signed out, as
   open.

## Comments

Check each one on GitHub after posting.

1. A comment on one line of the new side.
2. A comment on a range: drag across several lines.
3. A comment on a deleted line, on the old side.
4. A reply in an existing thread.
5. A comment on the whole pull request.
6. A comment from an attention point. After a reload, the point shows as posted.
7. With the app's Pull requests permission set to read-only, posting fails and names the
   permission the app needs.

## Self-review

1. As the pull request's author, open a pull request whose canvas is of the head. The overview
   says how many points are yours, and each point offers resolve.
2. Resolve one with a reason, with "also post the reason as a comment on this line" ticked. The
   reason arrives on the point's line on GitHub, and the canvas comment updates: its count of
   resolved points goes up, and its viewer link is the one it had.
3. Reload at once. The point shows as resolved. Resolve another point: the canvas comment counts
   both. Open each and reopen it; the canvas comment follows.
4. Open the pull request in a second tab of the same browser. It says resolving is open in
   another tab, and offers no resolve. Press "resolve here": this tab offers resolve, and the
   first tab says resolving is open in another tab.
5. As the second account, the page offers no resolve.
6. Push a commit that changes the diff. The outdated canvas offers no resolve.

## Pending review and sign-off

1. Add two drafts, edit one, delete the other, and add a draft reply to a thread. On GitHub's
   page, the pull request shows them as your pending review. Open the pull request in a new tab:
   the drafts are there, read from GitHub, and the devtools' storage holds no draft text.
2. Add a draft on GitHub's own page, then reload the viewer: it lists that draft too. Submit a
   comment-only review. All drafts arrive on GitHub inside that one review, and the pending list
   empties. The second account gets no email until that moment.
3. Write new drafts and discard them; the page asks first. GitHub's page shows no pending review.
4. As the pull request's author, try approve and request changes. Both are refused with "You
   opened this pull request…"; a comment-only review still goes through.
5. As the second account, approve before marking every layer reviewed. It is refused and names
   the layers left. Mark them, approve again, and it goes through.
6. Write a draft as one account, sign out, and sign in as the other in the same tab. The
   draft and the marks are not there, and a review submitted now carries no comments. Sign back
   in as the first account: the draft is back.
7. With a draft open, the viewer's attention points offer only **add to review**. Open the pull
   request in the local app: its points and line comments do too. Add a draft there and sign off:
   the dialog counts the viewer's draft, and both arrive on GitHub inside one review.

## New commits on the pull request

1. Push a commit that leaves the diff the same, such as merging the base in. The canvas stays
   current, marked as carried over.
2. Push a commit that changes code. The canvas shows as outdated.
3. With the canvas current, leave a tab open and push a commit that leaves the diff the same, such
   as an empty one. From the open tab, post an attention point. It is refused: the pull request has
   a new head. (A comment on the whole pull request names no lines, so it still goes through.)
4. With a draft written before a push that changes only other files, reload. The draft is on its
   line, not under "Written on an earlier diff". With a canvas of the new head, approve: the
   drafts go out as a comment review, then the approval as a second review of the head.
5. With a draft written before a push that changes its line, reload. It is under "Written on an
   earlier diff". Submit a review: GitHub posts it as an outdated comment. While the canvas is
   outdated, posting is off altogether and "finish your review" says so.
6. Push an empty commit whose message carries a `Settled-decision` line. The canvas shows as
   outdated, as in the local app: the decision is not in it.

## Forks and long threads

1. Open a pull request from a fork, such as `?pr=vintasoftware/pr-review-canvas/107`. The author's
   canvas opens (outdated there), and "view stale canvas" draws its diffs.
2. Open a pull request with more than 100 comments, such as `?pr=jig-harness/jig/1889` (177
   comments, 322 review comments). Every comment loads: compare the counts with GitHub's.

## The rendered view of a Markdown file

Signed out, each version of a file costs one request of the hourly limit, the first time its
rendered view shows.

1. Open a public pull request whose canvas matches its head and changes a Markdown file, such as
   `?pr=vintasoftware/pr-review-canvas/110` (`docs/reference.md`). Press the document icon in that
   file's header. The file renders whole, with a red bar beside each removed block and a green bar
   beside each added one. In devtools, two requests went to `contents/docs/reference.md`: one whose
   `ref` is the head commit, and one whose `ref` is the merge base.
2. Press the code icon, then the document icon again. The views switch and no request is sent.
3. Open an outdated canvas, such as `/123`, with "view stale canvas", and press the document icon.
   The two `ref`s are the canvas's own commit and its merge base, not the pull request's head.
4. Do the same on a pull request from a fork, such as `/107`. The canvas's commit is the fork's,
   and GitHub serves the file through this repository.
5. Signed in, press the document icon on a Markdown file of the private test pull request. It
   renders.
6. On the built page (see "The built page and its headers"), repeat step 1, and press the document
   icon on a Markdown file with a mermaid block. The diagram draws, and the console shows no
   Content-Security-Policy error from the rendered view.

## Large pull requests

1. Open a pull request with several hundred files, such as `?pr=microsoft/TypeScript/65291` (964
   files). The whole diff loads and no banner shows.
2. GitHub refuses a diff with 422 only for a change set far larger than most pull requests. When
   one turns up, open it and check: the page shows GitHub's error and nothing else.

## A canvas comment from a stranger

On a public test repository of your own (not this one), with a pull request that has a canvas:

1. From a second GitHub account with no role on that repository, post a copy of the canvas
   comment's body as a new comment on the pull request.
2. Open the pull request in the viewer. It still shows the author's canvas, and a warning names the
   second account and says its comment was skipped.
3. Add the second account as a collaborator and reload. Its canvas is the one shown now.

## The canvas comment's link

1. In the test repository's `pr-review.config.yml`, set `sharing.viewerLink:
http://127.0.0.1:4174`, and publish a canvas. The canvas comment on the pull request opens
   with "Open the canvas in the viewer", which opens that pull request in the viewer.
2. Remove the setting and publish again. The comment says only to run `pr-review serve`.
3. Set `viewerLink: true`. `publish` fails with an error naming `sharing.viewerLink` and posts
   nothing.
4. Set `viewerLink: https://example.com` and publish. As the pull request's author, open it in
   the viewer and resolve a point. The revised comment links `http://127.0.0.1:4174/?pr=…`, the
   viewer it was revised from, not example.com.

## The built page and its headers

Run `pnpm viewer:build` and `pnpm viewer:preview` (with the dev server stopped), then open
http://127.0.0.1:4174.

1. Open a pull request with a canvas, sign in, and post a comment. Everything works as under
   `pnpm viewer:dev`, and the console shows no Content-Security-Policy errors.
2. Open a canvas with a mermaid diagram. It draws.
3. Open `?pr=vintasoftware/pr-review-canvas/107`, whose description holds an uploaded screenshot,
   and "view stale canvas". The description links the image ("View image on GitHub"), as the
   local app does, and the link opens it. In devtools, the page never requests the screenshot,
   and the console shows no Content-Security-Policy error.
4. The footer reads `pr-review <version>+<commit>`, with the commit the build was made from.
5. In devtools, the page's response carries `Content-Security-Policy`, `Referrer-Policy:
no-referrer`, and the other headers in `viewer/headers.ts`.
6. After a deploy, repeat 1 to 5 on the hosted site, where `Strict-Transport-Security` is sent too.

## Not covered yet

- A pull request large enough for GitHub to refuse its diff (see "Large pull requests"); a unit
  test covers the error the page shows.
- A canvas comment past a pull request's first 100 comments.
- A Markdown file over 1 MB; a unit test covers the refusal the page shows.

## Runs

| Date       | Commit    | Who | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------- | --------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-23 | `e53405a` |     | Sign-in, reading a private pull request, and one comment: all worked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-12-07 | `79b6d27` |     | "The rendered view of a Markdown file" steps 1 to 4, signed out on the built page: all worked. Step 5 and the mermaid block of step 6 were not run.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-15 | `583869b` |     | The hosted site, `viewer-v0.1.0`: its headers and `/__auth` checks, sign-in and sign-out, reading a private pull request, one comment, two drafts in one comment-only review, and resolving a point. Worked, except: a point resolved within a minute before a reload was lost when another was resolved, some sign-ins failed with a 502, and Cloudflare added its analytics script, which the CSP blocked. Not run: the rate limit, a mermaid diagram, a second account, and a copied cookie or token after sign-out.                                                                        |
| 2026-12-16 | `45a1fd5` |     | The hosted site, `viewer-v0.1.1`: the headers and `/__auth/session` checks, signing in and out, and "Self-review" step 3 all worked, and the page loads no analytics script. Resolving a point took 6 to 7 seconds. The rate limit was not run: the test then in the README sent made-up codes to GitHub.                                                                                                                                                                                                                                                                                      |
| 2026-12-16 | `e8ca5a1` |     | The hosted site, `viewer-v0.1.2`: the headers and `/__auth` checks, "Self-review" step 3, and the link to a just-posted comment in the review body all worked. Resolving a point took about 4 seconds. The Worker's rate limit never applied: 150 empty sign-ins in 4 seconds, then 300 in 94 seconds, all got through. With the rate limiting rule added to the domain, 11 of 40 were blocked, and sign-ins got through again 15 seconds later. The `pages.dev` addresses redirect. Not run: a new sign-in, a mermaid diagram, a second account, and a copied cookie or token after sign-out. |
| 2026-12-16 | `aaad2dc` |     | The hosted site, `viewer-v0.1.3`: the headers and `/__auth` checks, the `pages.dev` redirects, and signing out and in all worked. After sign-out, GitHub answered 401 to another tab's token, and that tab said the sign-in had ended. The rate limiting rule blocked 20 of 40 empty sign-ins. Run on `viewer-v0.1.2` the same day, and worked: signing out and in, a draft that survived a reload, a comment-only review with it, and a mermaid diagram, added to a file's text in the browser. Not run: a second account, and a copied cookie after sign-out.                                |
