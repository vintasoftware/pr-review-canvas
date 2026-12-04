# Reviewers read a published canvas in a hosted static viewer

Status: proposed

Today a reviewer has to install the CLI and run `pr-review serve` to read a canvas, even though the
author already published it on the pull request: the canvas comment carries the zip (`manifest.json`
and `review.json`) in its raw body. We add a **static viewer**, a build of the existing browser app
that runs with no local server. It reads the canvas from that comment, fetches the diff from the
host's API, and keeps review state in the browser. Reviewers open a URL and sign in with GitHub or
GitLab. Authors still generate and publish with the CLI, and the local app keeps every feature it
has now.

The first version reads GitHub only. This record describes GitLab too, so that the design covers
both hosts, but GitLab sign-in, its diff, and its comments are not built yet. Until they are, a
GitLab merge request's canvas comment does not link the viewer.

This narrows ADR 0001. The public website and the local app stay separate. The viewer is a third
piece: it shows real canvases of real pull requests but never runs an AI agent.

## Each project opts in

The viewer is a page hosted by a third party, Vinta, that reads a project's repository with the
reviewer's token. Whether a project may use it depends on that project's client terms, security
requirements, and, for some clients, HIPAA obligations, so each project decides for itself. Nothing
in this ADR approves the viewer for any project. A project that has not decided, or that decides
against it, keeps using the local app, which this ADR does not change.

Two controls enforce this:

- The project config gets `sharing.viewerLink`, false by default. Only when it names a viewer's
  address does the canvas comment link to the viewer. It takes an address rather than `true`, so a
  project that hosts its own copy of the viewer links that one. It is a project setting with no
  personal override, because the decision belongs to the project and not to one reviewer.
- On GitHub, the viewer cannot read a private repository until an admin of its organization
  installs the GitHub App, so installing the app is the project's approval. GitLab has no such
  step: a reviewer's own sign-in reaches every project they can see, so for GitLab projects the
  config setting and the team's own rules are the only controls.

## What the viewer does and does not do

The viewer covers reading and reviewing:

- Layers, files, folds, background, and attention points, rendered by the same modules in
  `static/js/`.
- Review progress, dismissals, and hidden threads.
- Existing review threads, a pending review, and submitting it with a verdict.

It leaves out everything that needs the reader's machine:

- Generating a canvas, incremental or not, because generation runs Claude Code or Codex through
  acpx.
- Chat, because it runs the same agents in a review checkout (ADR 0004).
- Reviews of a branch or of uncommitted work, because neither exists on the host.
- Self-review, because resolving a point republishes the canvas, which the CLI does.

Those controls are hidden in the viewer, with a short note pointing to the local app.

## How it works

### Canvas

The viewer lists the pull request's comments and picks a canvas comment the way the local app picks
among canvases it finds (`rankCandidates`): a canvas of the pull request's head first, then one
exported for this pull request, then any other, and a canvas named for another pull request last;
the newer comment wins a tie. It decodes the chosen comment with the existing envelope
(`<!-- pr-review-canvas:v1`) and `readCanvasZip`, the check the local import runs on a zip, and
moves on to the next one if that fails, or if the canvas is for another repository or pull request.
With no canvas comment, the page says so and links to the setup docs.

Anyone can comment on a public pull request, and between two canvases of the same head the viewer
opens the newer one, so a stranger could otherwise post a forged canvas that every reviewer then
reads. The viewer takes a canvas comment only from the pull request's author or from someone GitHub
reports as an owner, member, or collaborator of the repository (the comment's `author_association`).
It skips any other canvas comment and names its author in a warning on the page.

### Diff

The canvas stores hunk headers, not diff text. The viewer fetches the diff between the manifest's
`mergeBaseSha` and the canvas's head from the host API (`compare` on GitHub, the repository compare
endpoint on GitLab) and draws the canvas over it. The canvas names each hunk by its place in its
file, as the author's `git diff` split it. The host's diff splits the same way under git's default
settings, and the viewer does not check that the two agree. If the head
moved, the carried-over and outdated rules apply as they do locally: an identical diff whose commits
carry the same `Settled-decision` lines shows the canvas as current, and anything else shows the
outdated bar. The viewer reads those lines from the commit messages the host's compare lists.

The viewer uses the compare diff because the pull request diff refuses more than 300 files. The
compare diff has its own limit: it answers 422 when a range takes too long to generate. The viewer
then shows the host's error, and that pull request needs the local app.

### Review state

Progress, dismissals, and hidden threads live in `localStorage`, keyed by repository, pull request,
and the signed-in GitHub login, so two accounts in one browser keep separate reviews. The pending
review lives in `sessionStorage` under the same key: its comments can quote private code, so they
end with the tab, as the token does, and a reader who closes the tab before submitting loses them.
The viewer applies the local app's own state rules (`src/store/state-store.ts`)
over that storage. One difference: when a new canvas replaces the one the marks were made on, the
viewer starts the marks over, while the local app carries them along an incremental canvas's line
of descent, which the viewer has no history to trace. The state stays in that browser: moving
between machines, or between the viewer and the local app, does not carry it.

Answers from the GitHub API are cached by ETag. Anonymous answers, which are public data, go in
`sessionStorage`; answers fetched with a token stay in memory. So no code, diff text, or comment
text the host sends of a private repository is written to browser storage, and what the reader
writes about it, the pending review, is gone when the tab closes. `localStorage` holds the marks,
and they name things of the repository: the key holds the repository, the pull request number, and
the reader's login, and under it are the canvas's layer keys and the paths of the files marked
reviewed, the commit SHAs of the canvas the marks belong to, point fingerprints, and comment ids.

### API seam

`static/js/api.js` is the one place the browser calls the server, and it does so with `fetch`. The
viewer leaves that file as it is: before the app loads, it replaces `window.fetch` with a version
that answers the app's API paths in the browser, against the host API and browser storage, and
passes every other request through. It reuses the server's own code for mapping pull requests,
reading the canvas zip, checking inline comment targets, and building review bodies, and it answers
generation, chat, and import as not available. The page's bootstrap carries `viewer: true`. The
shared page code reads it in one place (`isViewer` in `static/js/host.js`) to hide the local app's
commands (regenerate, export, settings, the drop zone), to word errors and the footer without a
clone or a CLI, and to ask the API on the reader's refresh only, never on a timer.

## Sign-in

GitHub's OAuth flow needs a client secret to exchange the authorization code for a token, so a
static page cannot complete it alone. A Cloudflare Worker does that one step:

1. The viewer sends the user to GitHub's authorize URL with a `state` value it keeps in
   `sessionStorage`, plus a PKCE challenge.
2. GitHub redirects back to the viewer with a code.
3. The viewer posts the code and verifier to the Worker. The Worker adds the client secret, calls
   GitHub's token endpoint, and returns the token. It also refreshes expired tokens.

The Worker holds the client secret and nothing else. It stores no tokens, logs no request or
response bodies, and accepts requests only from the viewer's origin. The viewer calls the GitHub API
directly from the browser; the Worker never proxies API traffic and never sees code or comments.

We register a GitHub App rather than an OAuth App. An OAuth App needs the `repo` scope for private
repositories, which grants write access to all of the user's code. A GitHub App asks only for what
the viewer uses (pull requests read and write, contents read, metadata read), and its user tokens
expire after eight hours. The cost is that an organization admin has to install the app before its
members can open private pull requests.

GitLab sign-in is not built yet. GitLab.com supports the authorization-code flow with PKCE for
public applications, with no secret, so GitLab sign-in will run entirely in the browser and does not use the Worker. A self-managed GitLab
instance needs its own application registered there, so the viewer will take the instance URL and
application ID as settings.

The token lives in memory and `sessionStorage`, never in `localStorage` or IndexedDB, so it ends
with the tab session.

## Hosting

The viewer and the Worker both deploy to Cloudflare: the viewer on Cloudflare Pages, the Worker
beside it. GitHub Pages cannot set response headers, and the viewer needs a strict Content Security
Policy in a header: scripts from its own origin only, `connect-src` limited to the host APIs and the
Worker, no inline scripts, and `frame-ancestors 'none'`. The marketing site stays on GitHub Pages.

Canvas text is author-written markdown that the viewer renders while holding a token able to post
reviews. Every rendered fragment already goes through DOMPurify; the viewer keeps that and adds the
CSP so a sanitizer gap cannot load script from elsewhere. Mermaid runs at its strict security level,
as it does locally.

The CSP does not protect against the host itself. Whoever can deploy to the Pages project or change
its headers can ship JavaScript that reads every repository a signed-in reviewer can reach, and the
next page load runs it. The local app has the same exposure only when a user upgrades from npm; the
viewer has it on every load. Deploy access is therefore the main control:

- Only the CI workflow deploys. It runs from a `viewer-v*` tag on a commit of protected `main`,
  through a GitHub environment that holds a scoped Cloudflare API token, so no developer machine
  holds deploy access.
- The token never shares a job with the project's dependencies. One job installs, tests, and
  builds with no secret in reach, then packs the site and records its SHA-256. The deploy job
  checks the archive against that digest, refuses links and paths outside the site, unpacks it away
  from the checkout, and runs only wrangler, with install scripts off. Every action is pinned by
  commit.
- The Cloudflare account requires MFA and has as few members as the work allows.
- The viewer's footer shows its version and the commit it was built from, so a reviewer or auditor
  can tell which code is running.
- The viewer loads no third-party scripts, analytics, or error reporting. Every dependency is
  bundled at build time from the lockfile.

## Considered options

- Personal access tokens pasted into the page. This is fully static, with no Worker, but users would
  have to create a token by hand, many would grant more than needed, and a long-lived token would
  sit in browser storage.
- A backend that proxies the host API. It would let the viewer hide tokens from the browser, but we
  would run a service that sees every reviewed pull request's code and comments.
- An OAuth App instead of a GitHub App. Organizations would not have to install anything, but the
  `repo` scope is far wider than a read-mostly viewer needs.
- Rebuilding a diff the host refuses (422) from its file lists. No pull request tried needed it, one
  of 964 files and 4 MB loaded whole, and the rebuild has to refuse file names and patches that
  could read as other diff text. Such a pull request needs the local app.
- Keeping the CLI as the only way in. There is no new surface to secure, but every reviewer has to
  install Node, the CLI, and `gh` to read something the author already published.

## Consequences

- In a project whose `sharing.viewerLink` names a viewer, the canvas comment on a GitHub pull
  request links to the viewer's page for it and keeps "run `pr-review serve`" as the second option.
  Every other project's comment, and every GitLab merge request's, stays as it is now.
- Every feature the viewer offers must keep working in the local app. A project that cannot use
  the viewer loses nothing but the convenience.
- Vinta runs a GitHub App registration, a Cloudflare account, and a Worker holding a secret. The
  secret needs an owner and a rotation procedure, and the Cloudflare account becomes as sensitive as
  the GitHub App, since control of either reaches reviewers' repositories.
- The viewer and the local app keep separate review state, so a reviewer who switches between them
  starts with no marks on the other side.
- A pull request whose diff GitHub refuses to generate needs the local app.
- `pnpm verify` gains a viewer build and browser tests that run the app with the browser adapter and
  a mocked host API.

## Open questions

- Before the Worker and GitHub App go live, the project lead should review the token handling, the
  CSP, and the deploy controls. A hosted page that holds host tokens is a new surface for our SOC 2
  baseline.
- HIPAA: code, diffs, and comments never reach Vinta's infrastructure. Cloudflare Pages serves
  static files and the Worker sees only authorization codes and tokens, so the data path is the one
  the local app already has, with browser storage in place of `~/.pr-review`. Our reading is that this
  adds no new party that creates, receives, keeps, or transmits PHI, provided the viewer and Worker
  keep to the no-analytics, no-error-reporting, no-logging rules above. The compliance owner has to
  confirm that reading, and each project still decides on its own, since client BAAs and security
  terms can restrict which tools may access a repository whether or not a given pull request holds
  PHI.
- What a project needs to decide. A short checklist in the docs would help: who may approve the
  viewer for a client, what the data path is, what the reviewer's device stores, and how to set
  `sharing.viewerLink`. Code is rarely PHI, but fixtures copied from production, SQL dumps, logs, or
  screenshots in a pull request can be, and a generated canvas can quote them. The viewer shows and
  stores that text as GitHub and the local app already do, under the same device rules (disk
  encryption, no shared browser profiles).
- Whether review state should later sync through the pull request itself (for example a hidden
  comment per reviewer), so marks follow a reviewer between machines.
