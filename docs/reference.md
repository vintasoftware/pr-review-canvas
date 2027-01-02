# CLI and configuration reference

This reference covers command options, configuration, and troubleshooting for local PR reviews.
For setup and the basic review workflow, see the [README](../README.md).

- [CLI options](#cli-options)
- [Project config](#project-config)
- [Local settings and storage](#local-settings-and-storage)
- [Review controls](#review-controls)
- [AI Chat](#ai-chat)
- [Network access and permissions](#network-access-and-permissions)
- [Troubleshooting](#troubleshooting)

## CLI options

### Repository and runtime options

| Option                           | Applies to                               | Default and behavior                                                                                             |
| -------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--repo <dir>`                   | All commands                             | Uses the current directory when omitted; resolves the repository root from there                                 |
| `--data-dir <dir>`               | All except `install-skill` and `upgrade` | Overrides `PR_REVIEW_DATA_DIR`, then the default `<main checkout>/.pr-review`                                    |
| `--port <n>`                     | `serve`                                  | Overrides `PR_REVIEW_PORT`, then `3010`; accepts 1–65535                                                         |
| `--no-open`                      | `serve`, `open`                          | Does not open the canvas in the default browser; the browser also stays closed when `CI` is set                  |
| `--chat-agent claude\|codex`     | `serve`, `open`                          | Overrides the saved AI Chat agent for this project; not canvas generation. `--agent` is a deprecated alias       |
| `--chat-model <id>`              | `serve`, `open`                          | Overrides the saved AI Chat model for this project; not canvas generation. `--model` is a deprecated alias       |
| `--fixture-canvas <review.json>` | `serve`                                  | Development preview: uses the supplied canvas for every requested PR, with its head replaced by the live PR head |
| `PR_REVIEW_HOST=gitlab`          | Environment                              | Treats a non-github.com origin as GitLab (self-hosted hosts whose name does not contain `gitlab`)                |
| `PR_REVIEW_HOME=<dir>`           | Environment                              | Where the server keeps `server.json` and its project list; default `~/.pr-review`                                |

Repository operations require an `origin` remote on **github.com** or **GitLab** (gitlab.com, a
hostname that contains `gitlab`, or any host with `PR_REVIEW_HOST=gitlab`). GitHub Enterprise Server
hosts are not supported. Fetching a PR or merge request does not check out its branch. Use `--pr`
for both GitHub pull request numbers and GitLab merge request IIDs.

### One server for every project

```text
pr-review serve [--port <n>]                    # in a project: starts the server and opens it
pr-review open [<n>|branch|uncommitted]         # adds another project to the running server
```

`pr-review serve` in a project starts the server and opens that project, as it always did; one
server then serves every project you add to it. Each project answers under its own path:
`/r/<owner>/<repo>/` for the main checkout of a clone, and `/r/<owner>/<repo>~<worktree>/` for a
linked worktree, because its branch and uncommitted work differ. `<worktree>` is git's name for
the worktree: its folder's name, unless another worktree of the clone had that name first (see
`.git/worktrees/`). The pages and features under that path are the same as before.

`http://localhost:3010/` lists the projects by repository, one row per checkout, and the logo on
every page leads there; the project's name next to the logo leads to its home page. Every page has
the same header. The list's **health** (`/api/health`) gives the server's version and port and
where each project's own health check answers (`<project>/api/health`: git, the host login, the
chat agent). **remove** takes a project off the list: its
canvases and review state stay in its `.pr-review/`, and `pr-review open` adds it again. A project
whose folder no longer exists leaves the list by itself. The list and each project's home page
have the **skin** and **theme** commands of the review page; a project saves its look in its
`.pr-review/settings.yml`, and the list in `~/.pr-review/appearance.json`.

- `pr-review serve` inside a repository adds that project and opens it. When a server already
  runs, `serve` adds the project to it and exits, unless `--port` names another port, which starts
  a second server. Outside a repository it starts the server alone.
- `pr-review open` adds the checkout it runs in to the running server and opens it. With a number,
  `branch`, or `uncommitted`, it opens that review. With no server running it fails with
  `SERVER_NOT_RUNNING`. With `--json`, or on a pipe, it prints `{ url, project, dataDir, server }`.
- The server runs git, `gh`, `glab`, and the agent of each project with the environment of the
  shell that last ran `open`, `serve`, or `generate` for it, such as a project's own `GH_TOKEN`, ssh agent, or
  `PATH`. It keeps that environment in memory only. After a restart, a project opened from a
  bookmark runs with the server's own environment until you run `open` in it again. Its flags
  (`--data-dir`, `--chat-agent`, `--chat-model`), the data dir it resolved, and the shell's
  `PR_REVIEW_HOST` are saved with it and still apply, so it reads the same canvases and review
  state. This matters only when the project's shell sets something of its own: a token for
  another account can post comments as that other account, and a `PATH` of its own can leave the
  agent or the host CLI not found. The server logs it, and a **server env** badge next to the
  project's name in the page header opens a dialog that says so, with the command to run `open`
  in the project's folder.
- Running `open` again reloads `pr-review.config.yml` and takes the shell's environment again. A
  chat turn or a generation that is running finishes under the settings it started with, and its
  page keeps showing it. The flags given now replace the ones before; when that moves the project
  to another data dir, `open` says where its canvases and review state until then are.
  `generate` also takes the shell's environment again, but keeps the saved flags unless you pass
  `--data-dir`, which replaces them as `open` does.
- The worktrees of one clone share its `.pr-review/` data dir. One generation runs at a time across
  them, and one chat turn per pull request; each worktree's `branch` and `uncommitted` reviews are
  its own (see [worktrees](#reviewing-before-the-pull-request-exists)).
- The server writes `~/.pr-review/server.json` (readable by its owner only), with its port and a
  token. Commands read it to find the server; only a command that can read that file can add a
  project. `projects.json` next to it lists the projects, so their URLs keep working after a
  restart.
- `publish` prints a `reviewUrl` under the project's path and on the running server's port.

When the browser opens a project, the server asks the forge for an open PR or MR whose head is the
checked-out branch. When one exists, the browser opens its review at `<project>/review/<number>`;
otherwise, and on a detached HEAD or a failed lookup, it opens the project's home page. The lookup
matches branches of this repository only, so a PR from a fork opens the home page.

### Prepare, validate, and publish

These commands support custom generation workflows. The bundled
[generation skill](../skills/pr-review-canvas/SKILL.md) describes the complete sequence and model rules.

```text
pr-review prepare (--pr <n> | --branch | --uncommitted | --base <ref> --head <ref>) [--base <ref>] [--force]
pr-review validate <model.json|review.json> --canvas <dir> [--human] [--fix]
pr-review publish <canvasDir> --agent <id> [--model <id>] --harness claude-code|codex|other [--allow-stale]
```

`validate` and `publish` use the data directory that holds their canvas dir (`--canvas` and
`<canvasDir>`), so a canvas prepared with `--data-dir <dir>` is validated and published there
without the flag, and nothing is written outside it. Neither command creates a data directory:
they work in the one prepare made. For `publish`, a `--data-dir` or
`PR_REVIEW_DATA_DIR` that names another data directory fails with `CANVAS_ELSEWHERE` instead of
writing to it.

`prepare` returns `canvasDir`, `headSha`, `mergeBaseSha`, `promptPath`, `contextPath`, `models` (the project's `generation.models`), `sharing` (`"shared"` or `"off"`), and `status`.
`sharing` describes whether publish will attempt to share the canvas.
A status of `exists` means that head already has a canvas. With `--force`, preparation clears the
previous generation's working files while keeping the published canvas available until a new
publish succeeds. `--force` also skips the [incremental update](#incremental-canvases), so omit it
when regenerating for a new head.

### Reviewing before the pull request exists

Run the installed skill in Claude Code or Codex:

```text
/pr-review-canvas branch          # the current branch against the default branch
/pr-review-canvas uncommitted     # the same, with your working-tree edits and new files on top
```

With `pr-review serve` running, the project's home page links to them under **Before the pull
request**; `pr-review open branch` or `pr-review open uncommitted` in the project's folder opens
one directly.

There are two reviews of the work in a clone, and they are separate targets:

```bash
pr-review prepare --branch        # served at <project>/review/branch
pr-review prepare --uncommitted   # served at <project>/review/uncommitted
```

`--branch` describes the tip of the current branch. `--uncommitted` describes the working tree as
it stands, with the edits and the untracked files on top of that tip; with a clean tree the two
build the same canvas. Each keeps its own canvas, review progress and chat threads, so preparing
one never disturbs the other.

- **Base.** Both compare against the repository's default branch, resolved from `origin/HEAD` and
  falling back to `origin/main`, `origin/master`, `main`, then `master`. `--base <ref>` overrides
  it. Preparation fails with a hint when none of them resolve.
- **Uncommitted work.** `--uncommitted` stages the working tree into an index of its own and
  writes a commit from it, so the diff covers files that are not committed yet. Nothing the user
  staged is touched, ignored files stay out, and the commit is anchored at
  `refs/worktree/pr-review-snapshot` so `git gc` cannot collect it before `publish`. Publishing
  gives that canvas an anchor of its own under `refs/worktree/pr-review-canvas/`, so a later
  snapshot cannot leave it collectable. The same working tree always hashes to the same commit.
- **Staleness.** Committing after `--branch`, or editing a file after `--uncommitted`, moves the
  head, so `publish` answers `CANVAS_STALE`, exactly as a push does for a pull request. The page
  reads the head again when it is opened and when `refresh` is pressed, and offers to regenerate.
  Its background polls answer about that same head, so they never contradict what the page shows;
  they read the work again only once a new canvas has been prepared.
- **Worktrees.** Each worktree of a clone has its own `branch` and `uncommitted` reviews: their
  review progress, chat threads, review checkout, and the canvases they fall back on are that
  checkout's own. A canvas belongs to its commit, so two checkouts at the same commit show the
  same one, each with its own progress on it. In the clone's `.pr-review/`, a linked
  worktree's local reviews go by `branch~<worktree>` and `uncommitted~<worktree>`, the same label
  its path on the server carries; the main checkout's keep the bare names. The snapshot index and its
  anchor are per worktree as well. A pull request's review is the same in every worktree.
  Local reviews prepared in a linked worktree before this layout lived under the bare names, which
  are now the main checkout's; prepare them again in the worktree.
- **No forge side.** A local canvas posts nothing: comments, sign-off, canvas import, and
  attachment discovery are refused for it. The page draws no import drop zone and no shared-canvas
  callout, and the comment and sign-off commands stay disabled with the reason. A canvas of a working-tree
  snapshot is never offered as a pull request's canvas, or as the branch review's, because its
  commit is on no branch.

For a comparison between two commits that both exist, name them instead:

```bash
pr-review prepare --base origin/main --head HEAD
```

`validate` checks the supplied file against the context in `--canvas`. By default it returns
`{ ok, errors }`; `--human` prints readable diagnostics. A `review.json` is checked for
correctness only. The folding rules (`FOLD_MISSING`, a test file collapsed at `light`) apply only
to a `model.json`, because older canvases predate them. `--fix` edits overlong titles by removing
the explanation after the first `:` or `—` and reports the changes. Titles that still exceed the
limit and overlong prose require rewriting. On a `model.json`, `--fix` also repairs three
`FOLD_INVALID` errors and reports each change: a fold that crosses or runs past its chunk is clipped
to the assigned chunk its first line is in (or dropped when that line is in no assigned chunk), a
fold that repeats an earlier fold's range is dropped, and a fold that would hide an attention point
is shrunk around it (or dropped when that leaves no single range). Partly overlapping folds,
reversed ranges, and `FOLD_MISSING` still need the author.

`publish` returns `status`, `headSha`, `reviewJsonPath`, `attempts`, `sharing`, and a `reviewUrl`
for PR and local runs.
Its `--agent`, `--model`, and `--harness` describe who generated the canvas; they do not launch or
select an agent, and they are unrelated to the chat settings. `--allow-stale` permits publishing for the prepared commit after the PR head has
moved. Use it only when that older commit is the intended review target.

For more than 400 changed files or 50,000 added/deleted lines, preparation leaves diffs out of the
prompt and directs the generator to read patch files individually. Smaller diffs are inlined up
to `generation.inlineDiffMaxLines`.

### Automatic sharing and ZIP fallback

For PR/MR targets, `publish` saves the validated canvas locally, then posts its compressed ZIP
as base64 inside a hidden HTML comment on GitHub or GitLab. The visible comment identifies the
commit, counts what the canvas leaves open, and explains how to open it. The counts are the
attention points left for the reviewer by level, how many the author resolved, and how many the
author has not resolved yet (see [Self-review](#self-review)). Publishing again updates the
existing canvas comment owned by the current CLI account; another author's comment is left alone.
The payload contains the same `manifest.json` and `review.json` as an export, including the PR/MR
description, review notes, and the author's resolutions. Hidden markup is not private: anyone who can read the comment can retrieve the payload.
No generated files enter Git history and no storage service or CI workflow is required.

Check the `sharing` result even when the process exits successfully:

- `{ "status": "shared", "url": "..." }`: the host accepted the comment.
- `{ "status": "failed", "warning": "...", "zipPath": "..." }`: the canvas is saved locally,
  but automatic sharing failed. The CLI also prints a warning to stderr and exports a fallback ZIP.
  Upload that ZIP into the PR/MR description in the browser and save; replace an older attachment
  link if present. A host failure can have an uncertain outcome, so check the comment before retrying.
- `{ "status": "local" }`: a refs-only target has no PR/MR to publish to.
- `{ "status": "off" }`: `sharing.canvasComment` is off, or `generate --out` turned sharing off for
  the run, so nothing was posted. The canvas is
  saved locally and opens with `pr-review serve`; `pr-review export` makes a ZIP when you want to
  hand it over another way.

### Turning sharing off

Some projects must not get a canvas comment, or any mention of the tool, on their PRs/MRs. Two
switches cover this, both on by default:

- `sharing.canvasComment`: `false` makes `publish` skip the canvas comment and return
  `sharing.status: "off"`. [Resolving](#self-review) then writes only the local canvas.
- `sharing.mentionCanvas`: `false` keeps the canvas out of everything the review page posts. An
  attention point's comment and a resolution's posted reason drop their credit line, and the sign-off dialog
  opens with an empty body for you to write, since the suggested body describes the canvas.
  Posting comments and reviews from the page still works. GitHub needs a body to request changes
  or to post a comment-only review, so write one.

Set them for everyone in `pr-review.config.yml`, or for yourself as `canvasComment` and
`mentionCanvas` in `.pr-review/settings.yml`. A personal value of `true` or `false` wins over the
project's; `null` follows it.

### Linking the static viewer

The static viewer (`viewer/` in this repository) opens a canvas from its PR comment in a browser,
with nothing to install; see [ADR 0005](adr/0005-static-read-only-viewer.md). Set
`sharing.viewerLink` to its address, such as `https://viewer.example.com`, and the canvas comment on
a GitHub pull request opens with a link to the viewer's page for that pull request, followed by
the `pr-review serve` instructions. GitLab merge requests get no link, since the viewer reads GitHub
only. The address must be `https`, or `http` on `localhost` or `127.0.0.1` for trying a viewer out,
with no query or fragment.

The viewer is a page a third party hosts that reads the repository with the reviewer's GitHub
token, so each project decides whether its client terms allow it. That is why the setting is the
project's alone, with no personal override in `.pr-review/settings.yml`, and why it is off by
default.

A scratch `--data-dir` or `PR_REVIEW_DATA_DIR` changes storage, not sharing. Disable
`sharing.canvasComment` or personal `canvasComment` to keep a PR test run local. For one run only,
[`pr-review generate <n> --out <file|dir>`](#generating-from-the-terminal) posts nothing and writes
the canvas zip; in the [review app](#generating-from-the-review-app), untick **Share the canvas**.

The entire comment must fit the host limit: 65,536 characters on GitHub and 1,000,000 on GitLab.
Base64 uses roughly four characters per three compressed bytes, leaving slightly under 48 KiB
for a GitHub ZIP after the envelope and visible text. Oversize canvases are never split or truncated.
Permission, login, network, and host-policy errors use the same ZIP fallback. A sharing failure
keeps exit code 0 because local publication succeeded; validation errors still exit 5.
The generation skill must report the warning and manual-upload instructions on sharing failure.

`export` remains a local-only command for backups and manual sharing. For refs-only canvases,
export with `--head <sha> --pr <n>` once the PR exists, or regenerate for the PR to share automatically.

### Export and import options

```text
pr-review export (--pr <n> | --head <ref|sha>) [--out <file|dir>]
pr-review import <zip> [--pr <n>] [--force]
```

- `export --head` selects a specific commit. With both `--head` and `--pr`, the PR number labels
  the archive; it does not select the commit.
- `--out` defaults to the data directory's `exports/` folder. Supply an existing directory to
  keep the generated filename, or a full `.zip` file path to choose a name.
- Generated names follow `pr-<number>-<YYYYMMDDTHHmmssZ>-<sha8>-<owner>-<repo>-canvas.zip`,
  for example `pr-42-20260910T110000Z-aaaaaaaa-acme-widgets-canvas.zip`. The timestamp is the
  canvas generation time in UTC, to seconds, so exports sort chronologically within each PR.
  Before a PR exists, `ref-` replaces `pr-<number>-`. Re-exporting the same canvas keeps its name and replaces the ZIP at that path. Use `--out`
  with a different filename to keep an earlier export. Refs-only exports omit the PR upload hint.
- Export returns `status`, `path`, `name`, `headSha`, and `prNumber` when supplied or stored.
- `import --pr` compares the imported canvas with that PR's current head, and refuses a canvas
  exported for a different pull request with `CANVAS_PR_MISMATCH`. `--force` does not lift that
  refusal: a canvas is stored under the pull request it names, so importing the same ZIP without
  `--pr` stores it under its own PR instead. Without `--pr`, import does not check against a live
  PR. A canvas generated before the PR existed names none and joins the pull request it is
  imported for. A stored canvas that was imported for another pull request with the same commit
  is replaced, since this pull request's page cannot read it.
- Import refuses, with `CANVAS_INVALID`, a canvas dated more than a day ahead of this machine's
  clock, and one whose dates are not ISO times in UTC to the millisecond, as pr-review writes them.
  The newest copy of a commit's canvas wins by the dates the canvas itself states, so one dated
  ahead would never be replaced. A stored canvas dated that way, which an earlier version could
  import, is replaced by the next canvas imported for its commit.
- Import returns `ready`, `stale`, or `exists`, plus commit information and warnings. `exists`
  keeps a stored canvas generated at the same time or later. `derivable: false` means the canvas
  was accepted but its source diffs could not be rebuilt from Git.
- `import --force` allows a canvas from another repository. It does not force an older canvas to
  replace a newer one, and does not allow a canvas of another pull request.

Imports accept archives up to **20 MiB**. The required `manifest.json` and `review.json` entries
must be at the archive root, pass format validation, and agree on the commit and the pull request
they describe. If the necessary commits are missing,
the tool attempts to fetch them; a failed fetch can leave the notes available without diffs.

### Skill installation options

```text
pr-review install-skill [--claude-dir <dir>] [--codex-dir <dir>] [--force]
```

Custom directories replace the destination for the named host; both hosts are still installed.
Relative custom paths resolve from the command's working directory. For example:

```bash
pr-review install-skill --codex-dir ~/.codex/skills
```

Installation copies every bundled skill on every platform. The copies and their `.pr-review-install`
marker files can be committed to Git. Re-running the command refreshes managed copies and replaces
legacy symlinks. An unmanaged directory requires `--force` to replace it.

Each installed `SKILL.md` records `metadata.body-sha256` in its YAML frontmatter. The SHA-256 hash
covers the body after the closing frontmatter delimiter, with CRLF normalized to LF. It tells a copy
from another pr-review version apart from an edited one.

`doctor` compares each copy's body, and the other files the skill ships, against the skill bundled
with the running CLI. A copy that matches passes however it was installed, `npx skills add` or a
symlink included. Any outdated, modified, or missing copy in `.claude/skills` or `.agents/skills` fails
the skill check, even if the other copy is current. The hint is `pr-review upgrade`, or
`pr-review install-skill --force` when a failing copy is one `upgrade` leaves alone because
`install-skill` did not make it. Both replace any changes the project made to the copies they
refresh; `--force` replaces every copy. `doctor` checks the two default directories only: refresh a
copy in a custom one with `install-skill` and the same directory flags.

`doctor`'s `settings` check reads your [`settings.yml`](#local-settings-and-storage). It fails when
the file is not YAML, and names each key or value that this version skips or that has a new name.

`doctor`'s `config` check (`prompts` in `--json`) fails when `pr-review.config.yml` is invalid, or
when one of the project's own prompt templates lacks a token any release up to the running one
added to the bundled template, or its [base line](#prompt-templates) names another version of the
bundled template. Its hint says what to fix, add, or merge.

`serve` runs the skill and `config` checks automatically and prints failures with a repair hint
to stderr.
Warnings do not prevent the server from starting. Use `doctor --all-checks` for full diagnostics.
The `.gitignore` update always applies to the selected repository root, even with custom skill
directories.

### Upgrade options

```text
pr-review upgrade [--yes] [--only package,acpx,skill] [--repo <dir>]
```

`upgrade` checks three things, prints a plan to stderr, and asks `Proceed? [y/N]`:

| What               | When it changes                                                                            | How                                                        |
| ------------------ | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| pr-review          | npm has a newer version, and this copy is the global npm install                           | `npm install -g @vintasoftware/pr-review-canvas@<version>` |
| acpx               | npm has a newer version, and the acpx on PATH is the global npm install                    | `npm install -g acpx@<version>`                            |
| The project skills | A copy in `.claude/skills` or `.agents/skills` differs from the bundled one, or is missing | The same copies `install-skill` makes                      |

When pr-review itself upgrades, the skill step covers every copy, since the new version may ship
a new skill. After installing, it runs the new version as
`pr-review upgrade --yes --from <old version> --only <kinds>` with the confirmed steps, none when
none are left, so the new version copies its own skill and takes only the steps the plan showed.
If the install fails, the current version runs the remaining steps itself.

Last, `upgrade` checks the project's own [prompt templates](#prompt-templates). For each token a
release after the old version added to a bundled template, a custom copy that lacks it is named
with the token and the heading the bundled template has it under, for you to add. Run at the
latest version with nothing to upgrade, it names the tokens that version added; so does a run
whose plan is declined or not applied. It also names each copy whose [base line](#prompt-templates)
names another version of the bundled template, with a link to what changed and the line to paste
once you merge it. It never edits a template.

- `--only` limits the run to the named kinds, skipping checks and upgrades for the rest.
- `upgrade` does not install a missing acpx or add a missing skill copy. It prints the command
  that does.
- An unmanaged skill directory is left alone; replace it with `install-skill --force`.
- A pr-review run from a clone or through `npx` is left alone, with a note to update it the way it
  was installed.

Without a terminal, `upgrade` prints the plan and changes nothing. `--yes` applies it without
asking. The plan and each step's outcome go to stderr. With `--json`, or when stdout is a pipe,
stdout is one JSON line with `applied`, `prompts`, the tokens the project's templates lack, and,
after applying, `ok` and each step's `status` (`done` or `failed`, with a `detail`). The exit
code is `1` when a step fails; a missing token does not change it. When a skill copy changes,
stderr says to commit and push it.

### Output and exit codes

Help prints to stdout, so `pr-review --help | less` works.
`prepare`, `validate`, `publish`, and `tour` print a JSON result on stdout: the skill reads it.
Preparation progress goes to stderr. `validate --human` prints text, and a failed `publish` prints
validation diagnostics before its JSON error. `serve` stays running and writes its startup message
to stderr.

`install-skill`, `generate`, `export`, `import`, `clean`, and `upgrade` print text at a terminal.
With `--json`, or when stdout is a pipe, they print the JSON result instead, so scripts and agents
read the same fields as before.

`doctor` prints a checklist. Each check is `ok` or `failed`, and a failed check includes its
hint, so a person and an agent read the same report. It wraps to a terminal; on a pipe each
detail and hint stays on one line. `doctor --json` prints that report as one
JSON line: `ok`, `version`, `cli` (`gh` or `glab`, the CLI the `gh` and `ghAuth` checks ran), and
a `checks` object. Unlike the commands above, a piped `doctor` still prints the checklist.

Command failures use `{ "error": { "code", "message", "hint" } }`, with `hint` optional, wherever
the command prints JSON. At a terminal they print `error: <message> (<code>)` and `hint: <hint>`
on stderr.
Validation failures from `validate` use its report format instead.

| Exit code | Meaning                                                                  |
| --------- | ------------------------------------------------------------------------ |
| `0`       | Success                                                                  |
| `1`       | Error, including a failed `doctor` check                                 |
| `2`       | Command usage error, such as an unknown command or missing required flag |
| `4`       | GitHub CLI (`gh`) or GitLab CLI (`glab`) missing or unauthenticated      |
| `5`       | Validation failed in `validate`, `publish`, or `generate`                |

`doctor` reports failed checks with exit `1`, including authentication failures.

## Project config

All keys are optional. See the [example configuration](../pr-review.config.example.yml) for a
starting file. A file that is not YAML, or that has an invalid value, stops the command with an
error naming each value: no default stands in for a setting the project wrote. `serve` and `open`
do not add the project. After a server restart, the project's page says why it could not be
opened; reload the page once the file is fixed. `doctor` reports the file as a failed check,
`upgrade` still runs and says it left your own prompt templates unchecked, and `install-skill`
reads nothing from the file. A server that already has the project open keeps the config it read
until the project is opened again.

A valid file can still produce warnings, such as an empty `tests.patterns`. They show on the
review page and in the server log, and the one-shot commands (`prepare`, `validate`, `publish`,
`export`, `import`, `clean`) print them on stderr.
Lists you supply replace their defaults.

Path patterns match repository-relative paths. `**` crosses directories; `*` and `?` match
within one path segment.

| Key                             | Default                                                                     | Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `version`                       | `1`                                                                         | The only supported configuration version                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `rulebook`                      | Unset                                                                       | Path to a Markdown file of project code standards, resolved from the repository root; these standards take precedence over bundled standards. Unset, the first of `REVIEW.md`, `code_review.md`, and `code-review.md` at the repository root, in any letter case, is the rulebook                                                                                                                                                                                                                                  |
| `layers`                        | `[]`                                                                        | Optional review guidance; each entry has `id`, `title`, `description`, and optional `paths` patterns. The agent may combine, split, or reorder groups. When omitted or empty, it chooses semantic sections from the change                                                                                                                                                                                                                                                                                         |
| `highRisk`                      | `[]`                                                                        | Entries with a `pattern` glob and `label`; matching changes receive risk labels and cannot go in the Other layer                                                                                                                                                                                                                                                                                                                                                                                                   |
| `generation.mode`               | `strict`                                                                    | See [generation modes](#generation-modes)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `generation.maxRepairRounds`    | `3`                                                                         | Failed validation rounds allowed by the generation skill                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `generation.inlineDiffMaxLines` | `1500`                                                                      | Maximum diff length to include directly in the generation prompt                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `generation.smallPrHunks`       | `10`                                                                        | At or below this hunk count, the prompt asks for one layer unless concerns differ                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `generation.caps`               | See below                                                                   | Overrides individual text limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `generation.models`             | `{ claude: opus }`                                                          | The model each agent generates canvases with, keyed by the agent id `publish --agent` records (`claude`, `codex`; not the harness name `claude-code`). Entries replace the default per agent, so `codex: gpt-6-sol` alone keeps `claude: opus`. The skill passes the value to its host as written: chat model families and `pin:` do not apply. Any other agent with no entry keeps the session's model; see [the skill's model rules](../skills/pr-review-canvas/SKILL.md#model-choice). AI Chat does not read it |
| `tests.patterns`                | Test directories and file-name shapes across stacks; see the example config | Paths treated as tests for review ordering, labels, and the light reading level                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `chat.enabled`                  | `true`                                                                      | Set to `false` to disable AI Chat                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `canvas.keepForIdenticalDiff`   | `true`                                                                      | Keep the canvas current for a later head whose diff is identical to the canvas's; see [outdated canvases](#outdated-canvases). Set to `false` to mark it outdated on every commit                                                                                                                                                                                                                                                                                                                                  |
| `canvas.incremental`            | `true`                                                                      | Regenerate a canvas for a new head by updating the newest canvas of a commit the head was built on; see [incremental canvases](#incremental-canvases). Set to `false` to generate every canvas from a blank page                                                                                                                                                                                                                                                                                                   |
| `sharing.canvasComment`         | `true`                                                                      | Set to `false` to keep canvases local: `publish` posts no PR/MR comment; see [turning sharing off](#turning-sharing-off)                                                                                                                                                                                                                                                                                                                                                                                           |
| `sharing.mentionCanvas`         | `true`                                                                      | Set to `false` to keep the canvas out of what the review page posts                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sharing.viewerLink`            | `false`                                                                     | The [static viewer](#linking-the-static-viewer) the canvas comment links to on GitHub pull requests: its `https` address, or `false` for none                                                                                                                                                                                                                                                                                                                                                                      |
| `prompts`                       | Bundled templates                                                           | See [prompt templates](#prompt-templates) for supported keys and behavior                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Generation's numeric options and text caps must be positive integers. A key not listed here, such
as a misspelled `sharing.canvasComent`, makes the file invalid like a wrong value does. An empty
`layers` list provides no suggested groups; an empty `tests.patterns` list recognizes no files as
tests.

Preparation saves the rules used to validate that generation. Changes to the configuration do
not change an already prepared generation or an existing canvas.

### Generation modes

- **`strict`** focuses on code-quality findings.
- **`surfacing`** provides a walkthrough of decisions, trade-offs, and maintenance concerns,
  with code-quality findings included.

Both modes read the project rulebook and use the same validation and review controls. The mode
affects canvas generation; chat answers the reviewer's selected question.

### Prompt templates

Set the `prompts` map in `pr-review.config.yml` to use your own templates:

```yaml
prompts:
    generation-format.md: review-prompts/generation-format.md
    generation-surfacing.md: review-prompts/generation-surfacing.md
    chat-seed.md: review-prompts/chat-seed.md
```

For an npm global install, copy the bundled templates to start editing:

```bash
mkdir -p review-prompts
cp "$(npm root -g)/@vintasoftware/pr-review-canvas/prompts/"*.md review-prompts/
```

Edit the copies and configure the templates you want to replace. Then run `pr-review doctor` and
give each copy it names the first line it prints for that copy. Commit the config and referenced
files together.

The `prompts` map in `pr-review.config.yml` accepts these keys:

| Key                                   | Purpose                                                     |
| ------------------------------------- | ----------------------------------------------------------- |
| `generation-format.md`                | Schema and output rules                                     |
| `generation-strict.md`                | Instructions for strict mode                                |
| `generation-surfacing.md`             | Instructions for surfacing mode                             |
| `generation-strict-incremental.md`    | Strict mode, updating an existing canvas                    |
| `generation-surfacing-incremental.md` | Surfacing mode, updating an existing canvas                 |
| `judging-strict.md`                   | Strict mode's judging rules, shared by both of its tasks    |
| `judging-surfacing.md`                | Surfacing mode's judging rules, shared by both of its tasks |
| `quality-standards.md`                | Bundled code standards                                      |
| `layering-guidance.md`                | Guidance for grouping related changes                       |
| `writing.md`                          | How generated text is written                               |
| `chat-seed.md`                        | Opening AI Chat instructions                                |
| `tour.md`                             | How a [tour](#the-tour) is written                          |

Each configured file replaces a whole template. Paths resolve from the project root,
including when running from a subdirectory or using `--repo`. Absolute paths work for
personal templates shared across projects. Omitted entries use the installed package's
defaults. A configured file that cannot be read causes an error.

`generation.mode` selects the generation wrapper. The project rulebook takes precedence
over code standards. Configured layers and caps supply data to the templates.

Preserve `{{TOKENS}}`, including `{{FORMAT}}` in generation wrappers, so generated prompts
include the context and output requirements. Unknown generation tokens fail rendering;
chat leaves unknown tokens as written. Prompt edits do not change the output schema or
validation rules enforced by the tool.

Run `prepare` again to apply generation edits (use `--force` for an existing canvas).
Restart the server after changing the config; chat template edits apply to new threads.
Custom templates persist across tool upgrades. A copy's first line names the bundled template it
was copied from, with the start of that file's SHA-256:

```markdown
<!-- pr-review-canvas 0.11.1 generation-format.md 8da76a1e136d -->
```

pr-review drops the line before rendering, so prompts are the same with or without it.
`pr-review upgrade` and `pr-review doctor` compare it with the installed bundled template. When
that template changed, they link the changes on GitHub and give the new line to paste once you
merge them. A copy without a line counts as copied from 0.10.0, the last release before these
lines. When a release adds a token to a bundled template, they also name each copy that lacks it
and where it goes.

### Text limits

Set any of these keys under `generation.caps`. Prose limits count visible characters, so Markdown
link targets, backticks, and asterisks do not count. Fold titles and background topic names are plain text and count in full.
`diagram` counts raw Mermaid source characters. A stored canvas holds at most four times each
default as raw text, so a higher cap stops there.

| Key                     | Default |
| ----------------------- | ------- |
| `summary`               | 1200    |
| `layerTitle`            | 60      |
| `rationale`             | 300     |
| `decisions`             | 600     |
| `checkByHand`           | 400     |
| `annotation`            | 240     |
| `pointTitle`            | 90      |
| `pointBody`             | 600     |
| `testBehavior`          | 120     |
| `backgroundTopic`       | 60      |
| `backgroundExplanation` | 400     |
| `diagram`               | 1500    |

The canvas has a separate limit of 12 attention points, including entries generated from missing
tests, and a separate limit of 10 background topics. Increasing text caps does not increase either
limit. `decisions` and `checkByHand` remain
accepted for compatibility; new canvases use attention points. Use the `diagram` field for node
links, or a Mermaid fence in the rationale, with only one of these per layer.

### Test conventions

A `missing` test entry creates an attention point. Optional `audience` defaults to `reviewer`;
optional `anchor: { "path": "src/file.ts", "line": 42, "side": "new" }` places it in a chunk
assigned to its layer (`side` may also be `old`). Without an anchor, publish uses the first
changed row of the source matched by `testPath`, then falls back to the layer's first changed row.
It never defaults to context. Optional `title` uses the point-title cap; otherwise the title is
the behavior's name, shortened at a word boundary. The entry's `note` is the point's body and uses
the `pointBody` cap; without a note, the body reads "No test covers this behavior." Published entries retain their title, audience, and anchor when
carried, including older generated points and their resolutions. Author and
reviewer counts include these generated points, including counts reported for refs runs.

For a small change set, one real layer is the default; optional Other is extra. A test whose
subject is outside the diff goes in the most relevant real layer.

Custom patterns replace the JavaScript/TypeScript defaults. For example, a Python project can use:

```yaml
tests:
    patterns: ['**/test_*.py', '**/tests/**']
```

Test recognition controls ordering, but matching a test to its source file currently follows
`.test`, `.spec`, and `__tests__` naming. With other conventions, validation may miss a test
placed in Other while its source is in a regular layer.

## Local settings and storage

The data directory's `settings.yml` accepts these keys and values. An empty file reads as the
defaults.

pr-review writes this file, and another version may have written it last. So a key not listed here,
or a value that does not fit, is skipped: that setting has its default, and the review page, each
command, and `doctor` say so. A save changes only the settings you changed, and leaves what was
skipped for the version that knows it.

A skipped line may be a mistyped `canvasComment: false`. So canvases are not shared, and what you
post does not name one, while the file has a value for `canvasComment` or `mentionCanvas` that does
not fit, or a key not listed here with any value but `null`. Fix or remove the line to share again.
A `canvasComment` or `mentionCanvas` that is `true` or `false` in the file still applies.

A file that is not YAML, or not a list of keys and values, stops every command and page that reads
it with an error; fix it by hand.

| Key                    | Default     | Accepted values                                                                  |
| ---------------------- | ----------- | -------------------------------------------------------------------------------- |
| `version`              | `1`         | `1`                                                                              |
| `skin`                 | `github`    | `terminal`, `github`, `olive`                                                    |
| `theme`                | `auto`      | `auto`, `light`, `dark`                                                          |
| `foldLevel`            | `light`     | `light`, `moderate`, `aggressive`                                                |
| `diffLayout`           | `unified`   | `unified`, `split`                                                               |
| `layerView`            | `all`       | `all`, `one`                                                                     |
| `readByPoints`         | `false`     | `true`, `false`                                                                  |
| `pointColors`          | `classic`   | `classic`, `action`                                                              |
| `backgroundOpen`       | `off`       | `off`, `others`, `all`                                                           |
| `startCollapsed`       | `false`     | `true` opens only the first layer and no file; `false` opens them all            |
| `compactPoints`        | `false`     | `true` lists each point as one line until opened; `false` draws them whole       |
| `fullWidthText`        | `false`     | `true` lets the summary, rationale and PR description fill their panel           |
| `hideInline`           | `false`     | `true` hides the inline items; see [Hiding inline items](#hiding-inline-items)   |
| `hideInlineKinds`      | all four    | One or more of `points`, `comments`, `pending`, `annotations`                    |
| `hiddenItemClick`      | `reveal`    | `reveal` shows only the item gone to; `show-all` turns `hideInline` off          |
| `toastCorner`          | `top-right` | `top-right`, `bottom-left`; see [Notifications](#notifications)                  |
| `chatAgent`            | `claude`    | `claude`, `codex` (2)                                                            |
| `chatModel`            | `null`      | A model ID, or `null` for the agent's default (1) (2)                            |
| `chatTimeoutSec`       | `600`       | Integer seconds, 30–3600                                                         |
| `maxTurns`             | `null`      | Integer 1–100, or `null` for the agent's default                                 |
| `chatThreadPerPlace`   | `true`      | `true` opens the thread of the place asked about; `false` uses the open one      |
| `chatStartMinimized`   | `false`     | `true` starts AI Chat minimized on a wide screen; `false` opens it as last left  |
| `checkoutEnabled`      | `true`      | `true` reads a [review checkout](#review-checkouts); `false` reads your checkout |
| `checkoutIdleDays`     | `7`         | Integer 1–365, or `-1` to never remove an idle checkout                          |
| `checkoutSweepMinutes` | `60`        | Integer minutes, 5–1440, between `serve`'s idle sweeps                           |
| `canvasComment`        | `null`      | `true`, `false`, or `null` to follow the project (3)                             |
| `mentionCanvas`        | `null`      | `true`, `false`, or `null` to follow the project (3)                             |

(1) A model ID names a family; see [Model families](#model-families).
(2) `chatAgent` also picks the agent that [generates canvases from the review
app](#generating-from-the-review-app). `chatModel` is AI Chat only: generation reads
`generation.models` in the project config instead. A file written before these keys were renamed
keeps working: `agent` and `model` are read as
`chatAgent` and `chatModel`, with a warning, and the next save renames them in the file.
(3) Overrides `sharing.canvasComment` or `sharing.mentionCanvas` in the project config for you; see
[turning sharing off](#turning-sharing-off). Edit these in the file; the settings dialog does not
show them.

URL parameters `?skin=github&theme=light` can override appearance for one page load without
saving it.

#### Model families

These rules apply to the chat model only. Each chat turn runs the newest model of the saved chat
model's family. A trailing `[...]`, such as
`[1m]` or `[high]`, is kept.

- **Claude:** an Anthropic model ID becomes its family alias, which the `claude` CLI resolves to
  its newest model. `claude-opus-4-8[1m]` runs as `opus[1m]`, and `claude-haiku-4-5-20251001` runs
  as `haiku`.
- **Codex:** a GPT model follows the `upgrade` links in the Codex model catalog
  (`codex debug models`) to the model that replaced it, even under a new name: `gpt-5.6-terra` runs
  as `gpt-6-sol`. A model with no `upgrade` link runs as saved.
- **Blank model:** the agent's default applies. A thread still on a replaced model moves to its
  replacement.

To pin an exact version, prefix the ID with `pin:`. The ID is then sent as written, for either
agent:

| Agent  | Example                   | Runs                       |
| ------ | ------------------------- | -------------------------- |
| Claude | `pin:claude-opus-4-8`     | Opus 4.8                   |
| Codex  | `pin:gpt-5.6-terra[high]` | GPT-5.6 Terra, high effort |

The agent must still offer the model. Claude Code refuses some combinations, for example
`claude-opus-4-8[1m]`, and the turn fails with the agent's error.

Bedrock and Vertex Claude IDs, such as `us.anthropic.claude-opus-4-8-v1:0` or
`claude-opus-4-8@20260801`, run as written without `pin:`. They work only when Claude Code is set
up for that provider, for example with `CLAUDE_CODE_USE_BEDROCK=1` or `CLAUDE_CODE_USE_VERTEX=1`.

Claude chat runs the `claude` CLI on PATH, or the Claude Code bundled with acpx when there is none.
To use another binary, set `CLAUDE_CODE_EXECUTABLE` before `pr-review serve`.

By default, Git worktrees of the same clone share the main checkout's data directory. Separate
clones have separate data. An explicit data-directory override also relocates `settings.yml`,
canvases, review progress, and chat history.

The data directory contains exported archives, saved canvases, generation inputs, cached GitHub or
GitLab data, source diffs, and personal review progress. Its own `.gitignore` excludes its contents.
Deleting the directory loses saved preferences, canvases, progress, and chat history.

## Review controls

### Links to specific code

Append a fragment to `<project>/review/<pr-number>`:

| Target              | Fragment example            |
| ------------------- | --------------------------- |
| Layer               | `#layer:data-access`        |
| File                | `#file:src/store.ts`        |
| Hunk                | `#hunk:src/store.ts#2`      |
| New-side line range | `#line:src/store.ts:40-52`  |
| Old-side line       | `#line:src/store.ts:40:old` |

Use the layer key and file path from the canvas. Links open the target file when needed; if a
line is unavailable, navigation uses the nearest visible row. A line or a point's row in the diff is
outlined for two seconds when a link or an address leads to it. Following a link moves the keyboard
focus to where it lands, so `Tab` and a screen reader carry on from
there, and the keys that act on the card in focus, such as `r` and `o`, act on it. With no item in
focus on screen, those keys act on the card at the top of the screen. Recipients need their own
running server and the corresponding canvas to use a localhost link.

### Background

The overview's **Background** block, under the summary, lists the topics the change builds on for
a reader new to the project or its stack: project concepts, languages, frameworks, libraries, and
tools. Each topic has a short explanation of what it is and how the change uses it, with links to
the code and, when the generator is sure of one, to official documentation. The block starts
closed. Under **Settings → Reading → Background**, choose **Open except on my PRs** to open it
when the signed-in account differs from the author, or **Open for all PRs** to open it on every
review, including local work. You can always toggle the block by hand. A canvas with no topics
omits Background. External links open in a new tab.

### Collapsed diffs

The page opens with every layer and file open, except a layer or file marked reviewed and a file
the reading level hides whole. With `startCollapsed: true` in `settings.yml` (**Start collapsed**
in the settings dialog), it opens with the first layer open and the others closed, and every file
closed under its name, its counts, and its **reviewed** box: click the name or the chevron, or
press `o` on it, to read its diff. The rail, the keys that step through layers and files (`j`,
`k`, `n`, `p`), and any link into a layer or a file open what they land on. When you mark a file
reviewed, the focus moves to the next file that is not reviewed. That file opens too, unless the
reading level hides it whole. A click or an `o` that opens or closes a file or a point, and a mark that
closes a file, keep its title where it is on screen, so the file reads from its start; only closing one at
the very end of the page moves it, as the page gets shorter than the scroll. What you, or a link, opened or
closed stays so through a reload and **refresh**, until you mark it reviewed or change the reading level.

Import-only changes, whitespace changes, moved code, and ranges selected by the generator may
start collapsed. Click the summary to expand them. Moves are detected within a file; moves
between files appear as deletions and additions. Edited moves keep their changed text visible.
Collapsing content does not mark it reviewed.

### Reading levels

The **Hide code** control, beside the review progress, sets how much of the canvas is hidden. The
levels nest: whatever `light` hides, `moderate` and `aggressive` hide too. The generator gives each
fold and each collapsed file the lowest level at which it hides.

| Level        | What it hides                                                                            |
| ------------ | ---------------------------------------------------------------------------------------- |
| `light`      | Imports, whitespace, moves, and wholly generated files (the default)                     |
| `moderate`   | Also test bodies under their titles, helpers, adapters, boilerplate, mappings and wiring |
| `aggressive` | Also any block its title explains, so the change reads as pseudo-code                    |

The control shows what the chosen level hides and how many lines that is. Each layer shows its count
in its Files heading, and the sign-off dialog records the total.

The page opens at `foldLevel` from `settings.yml` (`light` by default), which the **Hide code by
default** field in the settings dialog sets. The control and the `f` key change the level for the
current page only. Changing the level redraws the visible diffs and re-applies file collapse,
including cards opened by hand. With `startCollapsed`, it only closes the files it hides whole and
never opens one: lowering the level leaves closed files closed.

These always stay visible:

- Attention points, comment threads, and pending review drafts. A file with a thread or a draft
  folds nothing.
- Files with an annotation or an attention point. No level closes them whole.
- Annotations, except under an `aggressive` fold that covers the whole annotation and no other. That
  fold shows the annotation's text instead of its title.
- Test files at `light`, except snapshots and fixtures. From `moderate`, each test body folds under
  its own title, or the file collapses whole.

Validation fails with `FOLD_MISSING` when the generator hides too little.
These thresholds count diff rows in assigned chunks, including context, using the longer side
of each chunk. They do not use additions plus deletions. Folds on a collapsed file apply when
you open that file. A mechanical `--fix` repair drops a fold left with fewer than three lines.

- A file with more than 20 diff rows in its chunks outside its annotations and no attention point hides
  nothing at any level.
- An open file over 60 diff rows folds less than half of its lines outside attention points by
  `aggressive`. Annotated lines count, since an aggressive fold may hide them.
- A layer over 100 diff rows in its chunks leaves more than 20 lines open at `moderate` (outside attention
  points) and hides nothing more at `aggressive`. Smaller layers only need to pass the file rules.

A `light` fold may cover at most 40 lines of generated content.

Files with patches longer than 2,000 lines wait behind **show diff**. A link into the file opens
it automatically.

### Diff layout

A diff reads in one of two layouts, as on GitHub:

- **unified**: one column, each deleted line above the line that replaced it (the default).
- **split**: the old file on the left and the new file on the right. In each run of changes, the
  first deleted line sits beside the first added line, the second beside the second, and the
  shorter side is left blank. Long lines wrap.

The layout button in the header, beside skin and theme, shows the layout on screen. It, the `s`
key, and **Diff layout** in the settings dialog switch every diff, in the layers and in the stops
of [one point at a time](#one-point-at-a-time), and save the choice as `diffLayout` in
`settings.yml`. What you opened or closed, an open comment box, and your place stay as they were.

Split needs a diff column at least 900px wide. Narrower, as at 1440px with the AI Chat pane
docked, the page draws unified and keeps the saved choice: the button is disabled and says why,
and split comes back once the column is wide enough.

In split, each side has its own line numbers, comment button and selection; a selection stays on
one side, and so does the text you drag over to copy. Comments, attention points and annotations
span both sides under their line.

### Rendered Markdown

A Markdown file (`.md` or `.markdown`, not `.mdx`) has two view buttons in its header, between
the change counts and **reviewed**, as GitHub has its rich diff: the code icon (`<>`) shows the
source diff, and the document icon shows the whole file as it renders. The view on screen is
highlighted. The rendered view fills the card, centered between equal margins, and compares the
two versions block by block (a heading, a paragraph, a list, a table, a code block): an unchanged
block shows once, a removed block shows with a red bar on its left, and the block that replaced it
follows with a green bar. A screen reader names them "Removed" and "Added". A change to one item of
a list marks the whole list.

The view is per card and is not saved. Comments, attention points, annotations and folds stay on
the source view; a link to a line of the file goes back to it. A ` ```mermaid ` block draws as a
diagram, as the summary's diagrams do: in the page's theme, with the same safety rules, so one that
sets mermaid options (`%%{init: …}%%`) shows its source instead. Raw HTML in the file goes through
the same sanitizer as a pull request description: an image shows only from an `https` address,
and a link stays a link only to an `http` or `https` address or an anchor on the page. A file that
was not saved locally (binary, or over 1 MB) says so beside the command and stays on source.

### Hiding inline items

To read the code before the attention points and comments shape what you think of it, turn on the
**Hide comments** switch beside the **Hide code** control, or press `i`. The diff then hides its
inline attention points, review comments (earlier and carried), pending drafts, and annotations.
This changes only the view. The layer summary, the review panel, counts, and statuses stay as they
are, and nothing is dismissed or deleted. Switch it off to get back the same items. Points stay in
the layer summary and drafts in the review panel. Comments, annotations, and the points of the
Other layer show only in the diff, so they come back when you switch it off; `]` also reaches
Other-layer points. Code lines, folds, and line links do not move, and the code in the middle of the
screen stays in place. You can still comment on a line while items are hidden: the composer opens
as usual, and the review panel lists the draft.

The choice is saved as `hideInline` in `settings.yml`, so the next page opens the same way. In the
settings dialog, **what it hides** picks the kinds (`hideInlineKinds`); at least one stays
checked, so to hide nothing you leave the switch off. **Going to a hidden item**
(`hiddenItemClick`) sets what happens when you follow a point's link in the layer summary or a
draft's link in the review panel, press `]` onto a hidden point, or open its address. **show only that item** brings
back that one row and keeps the rest hidden until the next switch. **turn hiding off** shows
everything again.

### One layer at a time

By default the canvas is one page: the overview, then every layer in order. Set **Show layers**
to **one at a time** in the settings dialog to see the overview or a single layer at once. The rail
moves between them and marks the one that shows, `j` and `k` step through the layers, and any
link into a layer, from the overview, a diagram, another layer, or the AI Chat, shows that layer
first. `k` on the first layer returns to Overview. Landing on Other or a reviewed layer opens its body.
Marking the last open file of a layer reviewed keeps you on that layer. The choice is saved as
`layerView` in `settings.yml`, applies to the open page at once, and holds for every review until
changed.

Both ways, the address names the layer, point or file that a link or a layer key led you to, and a copied
address opens the canvas there. Once you scroll, a reload, **refresh**, Back and Forward return to the line
you were reading, at the same height on screen, also when a file above it draws its diff. A file draws when
it comes on screen; until then it is a box of about its height that says so. When a new
canvas no longer has the line, the nearest one of its file stands for it. After a reload, Back or Forward,
`Tab` carries on from that line too. A switch of the diff layout, of
the reading level or of **Hide comments** keeps the line too.
Your browser keeps the place with the tab's history, as an id made from the file's path and the line number.

A bar over and under the layer leads back and on, as in [One point at a time](#one-point-at-a-time):
back to the previous layer by its title, or to the overview from the first layer, and on to the
next layer by its title. On the overview it leads to the first layer. After the last layer, where
`j` stops, it leads to the first other layer you have not marked reviewed, by its number and title,
or says that all other layers are reviewed. A link to a layer, its address, `j`, `k` and `g o`,
and every switch to one layer at a time, from **Attention points** or from the settings, put
the bar at the top of the screen, with the layer or the overview right under it. A switch from a
point's stop puts that point at the top of the screen instead, as with all the layers at once. A switch
in the settings from one layer at a time to all at once keeps the line you were reading.

### One point at a time

With **Read by attention points** turned on in the settings dialog (`readByPoints`, off by default),
a review opens on its attention points, one stop at a time. A stop is its layer's section seen
through a lens, always open, with no chevron to fold it:

- Each layer with points or tests opens with a stop of its own: its heading with the **reviewed**
  mark and **ask about this layer**, its description, and its tests table.
- Each point's stop shows the layer's heading, the point's card, and its file with only the chunk
  that holds its lines. The file stays open there even when marked reviewed.
- A layer's points come from the most severe: decide, then check, then fyi, a decide point's impact
  worst first. A point you acted on keeps its stop, and dims in the rail. So does a point the author
  resolved, which the layers hide until **show the N resolved**: its stop shows it folded under the
  author's reason.
- A layer's stop opens its tests table; leaving the stop closes it again when the layers had it
  closed.
- A bar over and under each stop leads back and on: to the previous point, to the opening of the
  stop's own layer by its title, or to the previous layer, and on in the same words. After the last
  point, **the rest of the diff, by layer** switches to **Layers**, on the first layer. On the
  overview it leads to the first stop. After a step from the bar, the keyboard focus is on the same
  way in the new bar over the stop, so `Enter` again moves on.
- The step keys walk the stops: `j` and `k` the layers' opening stops, `n` and `p` every stop, and
  `]` and `[` the stops of the open points. On a point you reached by the rail or a link, the first
  `]` puts the focus on it, so `c`, `d` and `o` act on it.

The view opens on its first stop. The rail lists the stops and marks the one that shows; on a narrow
screen, where the rail is a strip of chips, the strip scrolls to that chip. A stop takes the place
of the one before under a page that stays at the top, from its links and its keys alike, and the URL
names it with the same fragment the layers use (`#layer-…`, `#point-…`), so a reload, back and
forward, and a switch of view keep your place. The overview opens the same way, from its link or with
`g o`. Back or forward to a place you read as a stop, while **Layers** shows, goes to its layer or card
there. Since a stop shows the layer's own cards, whatever you do there is what the layer has. Whatever
leads to a line, a chunk, a file or a point (a link, **go to code**, `c`, a proposed comment) opens the
stop that shows it; when none does, the page moves to your layers, goes there, and a note says so. On a
canvas with no point the view shows the overview and the layers, one at a time.

On a canvas with points, a switch at the head of the rail moves between **Attention points**,
**Layers** and **Files** (see [Changed files](#changed-files)), and keeps the keyboard on the button
you pressed. **Layers** shows the layer view **Show layers** chooses, all at once or one at a time.
The switch changes the open page only; a reload opens on what the settings say. Turning **Read by
attention points** on or off in the settings dialog moves the open page the same way, and the URL
names where it lands. With **Read by attention points** off, or on a canvas with no point, a review
shows its layers, and the switch offers **Layers** and **Files** alone.

### Changed files

**Files**, at the head of the rail next to **Layers**, lists the files the change touches as a folder
tree, laid out as GitHub's **Files changed** tab does: folders before files, and a chain of folders
with one child each as one row (`src/git/`). Names sort by character code, so capitals come first
(`README.md` before `app.ts`) and `file10` before `file2`. A click on a folder folds what it holds,
and a folded folder stays folded as you mark progress and switch lists, until a reload; it is marked
when it holds the file you read. It is an index into the same page, not a reading mode of its own:
the diff stays grouped by layer, in the layer view **Show layers** chooses, and **Files** from the
attention points opens that view. Like the rest of the switch, it lasts until a reload. Each file
shows:

- Its status, as an icon in the status's color, as GitHub draws it: a page with `+` for added, a dot
  for modified, `−` for deleted, an arrow for renamed, and `01` for a binary file. A renamed file
  shows its new name; its tooltip, and a screen reader, give the old path.
- A mark per layer that holds a part of it, in that layer's color, filled once you marked that part
  reviewed. A file can be split across layers, so it can carry several marks; one in **Other
  changes** is a gray ring. A click on the file goes to its first part; a click on a mark goes to
  that layer's part. One layer at a time shows the layer it goes to.
- The icon of its open attention points' most demanding level, named with their count.
- A file whose every part in a layer you marked reviewed reads dimmed, as does a file that only
  **Other changes** holds. A file the diff changes without a chunk to show, such as a pure rename or
  a binary file, is listed with nothing to go to, at full strength, since a move is what a change of
  code organization is about.

Each file and folder keeps to one line, and its tooltip holds the whole path. A long file name is cut
in the middle, so its ending, the extension and what tells `upload.test.ts` from `upload.ts`, always
shows: `tracked-file-up….test.ts`. A long folder name is cut at its end. As you scroll, the file at
the top of the screen is marked, its row highlighted and the mark of the part you read ringed, and
the rail scrolls to keep that row, or the folded folder that holds it, in sight.

With the keyboard in the list, `↑` and `↓` move by row, and `Home` and `End` go to the first and the
last. `→` opens a folder, or goes from a file to the marks of its other parts; `←` goes back, closes a
folder, or goes up to the folder around. `Tab` still stops at every file and folder.

On a narrow screen, where the rail is a strip of chips, the files are a list of whole paths under
the strip, one per line, the folders a path shares with the one before it grayed out. A path too
long for its line is cut at the front, so the file's name shows, and a name too long alone is cut in
its middle, as in the tree. The list is kept short and scrolls on its own, following the file you
read.

### Notifications

What a command did shows as a notification at the window's top right, over the header and the side
pane at every width. Its tone has an icon and a color of its own: **done** (a check) for something
you did that worked, **note** (an i) for news or a hint, such as the reading level `f` chose, and
**failed** (an !) for something that did not happen. A notification stays up while the pointer is
on it and for five seconds after it leaves. A click on it clears it, so the next click reaches what
it covered; a click on its link opens the link and clears it. While a dialog is open, the
notification shows inside the dialog. Screen readers hear it as a polite status.

**Notifications appear** in the settings dialog (`toastCorner`) moves them to the bottom left, over
the foot of the rail and no wider than it. With the side pane minimized, or on a narrower window,
marking a file reviewed brings the next file's checkbox to the top right, under the notification; the
bottom left keeps off it. Where the rail is a strip above the page (1000px and narrower), the
notification covers the page there. In a dialog it stays at the top right. Nothing else about it
changes.

### Finding shared canvases

Recent entries with no published canvas say **no canvas yet**.

Discovery reads compressed canvas comments and checks the PR description and comments for legacy
canvas ZIP links. Both use the same ZIP validation and import path. It prefers a filename
matching the current head, then the PR number, then the most recently edited source text.
If a candidate fails, it tries other matching canvases. Keep the exported filename so the
canvas can be recognized. **Refresh** also checks for regenerated canvases at the same head commit.

Discovery takes a canvas only from the PR's author or from someone with a role on the repository.
On GitHub that is an owner, member, or collaborator, as the comment's `author_association` says.
On GitLab, where a note carries no role, discovery asks the project's members API, once per
commenter. Anyone can comment on a public PR, so a canvas from anyone else, whether a canvas
comment or a ZIP link, is skipped, and the page warns with the commenter's name. When GitLab's
membership check fails, that commenter's canvases are skipped with a warning too.

One canvas is stored per commit, and two pull requests can have the same head commit. The author
of one is not trusted to explain the other, so a canvas imported for one pull request is shown on
that pull request only; a branch review at that commit does not show it either. A canvas found on a
pull request fills an empty place or replaces that pull request's own canvas, which an imported
canvas that names no pull request yet also is, and changes nothing else. A canvas generated on
this machine for another review stays as it is, and still shows wherever its commit is the head. A
canvas imported for another pull request stays too: the page then says the commit's canvas is
another pull request's. Generate a canvas for this one, or drop its ZIP on the page, and it
replaces the stored one.

An attachment exported for a different pull request is reported rather than imported, and is not
downloaded at all when its filename already names the other PR. The page says so and offers the
drop zone, which applies the same check: a ZIP whose name or manifest belongs to another PR is
refused.

When automatic download fails, download the archive in GitHub or GitLab and use the page's drop
zone or `pr-review import <zip> --pr <n>`.

### Attention point levels and impact

Each attention point has a level, which says what it asks of you rather than how bad it is. Its
icon shows the level by shape:

- **decide** (a diamond): a choice only a person can make, or a structural problem that holds the
  merge until the author justifies it.
- **check** (a checked box): a real problem that does not hold the merge, or something to verify
  by hand.
- **fyi** (an info circle): context worth knowing.

A `decide` point also has an impact: what shipping the wrong call would do to users, their data, or
callers, whatever it takes to change the code back. **critical** cannot be taken back once it
ships, such as data lost or exposed, content shared that was not meant to be, an outage, or a break
for callers. **high** shows users or callers wrong behavior until a fix ships. **low** goes
unnoticed outside the code: the cost is rework or readability.
Its card shows the impact next to the title, in the color of the **decide** icon: filled for
**critical**, outlined for **high**, and dashed for **low**. `decide` points list the worst impact
first. A canvas generated before impact existed shows its `decide` points without one.

The icons are red, amber, and gray by default. Set **Point colors** in the settings dialog to
**action** for purple, blue, and gray instead, so no level reads as a warning. The choice is saved
as `pointColors` in `settings.yml`.

### Attention point status

Each attention point shows where it stands for you. A point you have not acted on is **open**.
Acting on it changes its status:

- **in your review**: you added it, or a comment AI Chat tied to it, to the pending review. It goes
  out when you submit. A point can hold more than one draft; the card lists them all.
- **posted**: you posted it (or a comment AI Chat tied to it), or it went out with a submitted
  review. Drafts for it that still wait show on its card too.
- **resolved**: the author answered it with a reason. Every reader sees this status, and the point
  starts hidden for every reader (see below).
- **dismissed**: you took it off your own list. Other readers still see it open.

When more than one applies, the point shows the first one in this order: resolved, posted, in your
review, dismissed. A resolved point keeps the drafts you added before the author resolved it: its
line says your draft still waits, the expanded point lists it, and the draft itself says the author
resolved the point. Send or delete it as you choose.

A point you acted on stays in its layer and on its line in the diff. It collapses to its title, its
status, and one line: the start of the reason, the comment link, or a note that the draft waits.
**show** expands it. You then see the point's text, what was done with it (the author's reason, or
in the layer, your draft with **edit** and **delete**; in the diff the draft has its own row right
under the point), and the commands that undo it: **reopen**, **restore**, or
deleting the draft. The point collapses again when its status changes. A reload also collapses it.

A layer's list draws each open point whole. With `compactPoints: true` in `settings.yml`
(**Compact attention points** in the settings dialog), every point in the list starts as one line:
its level, title, a `decide` point's impact, kind, audience, and location, with **show** at the end
of the line however far the rest wraps. Saving the setting applies to the open page at once. Click the
title or **show** to read it and use its commands. **show details** in the heading of a list shows every
open point whole, in every layer, and **compact** goes back; the browser remembers the choice. A
point on its line in the diff is always drawn whole while it is open.

The counts in the rail, the layer headings, and the overview's level counts include only open
points. The overview line **Attention points: 2 open · 1 in your review · 1 resolved by the author ·
…** counts each status, and adds **(N with your draft in the review)** after the resolved ones that
still hold a draft. Resolved points start off the page for every reader, the author too: **show
the N resolved** brings them back, collapsed in place, until you click it again. A layer whose
points are all resolved drops its **Attention points** heading while they are hidden. A link to a
resolved point shows that one point, and a point you just resolved stays shown until the next load.
The line's **hide the N acted on** command removes your other collapsed points from the page until
you click it again; **edit** on an AI Chat proposed resolution brings its point back while the
reason box is open. `]` and `[` step only through open points. `o` on a point drawn as one line
expands it or collapses it again.

### Self-review

The author reads the canvas before asking for review. Every attention point names its audience:

- **author** (shown as **yours** to the author): a question the author can answer alone, such as
  whether anything uses an API yet, known debt, or a test gap to fill or explain.
- **reviewer**: a trade-off to agree on or a risk to verify, which needs someone else's judgment.

When the login that runs `pr-review serve` wrote the pull request, or the review is of local work,
every attention point has a **resolve** command. Resolve an author point you can answer, or a
reviewer point that does not apply, such as a false positive. Leave a reviewer point that needs
someone else's judgment open; it stays on the reviewer's list. Write why the point needs no
reviewer decision and click **resolve**. On a pull request, **also post the reason as a comment on
this line** is checked by default; the reason then also appears as a review comment on the point's
line.

**Dismiss** is available to every reader, the author too. It collapses the point on your own page
only. It does not resolve the point: reviewers still see it, and the self-review note still counts
it. To resolve a point you dismissed, **restore** it first.

A resolution is written into the canvas itself:

- The point leaves every reader's open list and starts hidden. **show the N resolved** shows it
  collapsed where it is, with the author's reason and, when posted, a link to the comment. A
  reason posted as a comment does not mark the point posted, so a reopened point is open again.
- Your canvas comment is read again first, so a point of the same canvas that you resolved or
  reopened since, in another clone or in the viewer, stays that way. When it holds a newer
  canvas, shared from elsewhere, the point is not resolved and the message says to **refresh**. When the
  comment cannot be read, nothing is written and the message says why.
- The canvas comment is shared again at once, with the new counts. A reviewer's page reads it back
  when it opens and every two minutes after while its tab is in view, hides the newly resolved
  points, updates the Conversation card, and says so. When one of them holds a draft in the
  reviewer's pending review, the message says the review keeps it. Each read fetches the pull
  request's comments, and downloads the canvas only when they changed. When the author shared a newer canvas for the
  same commit, the page says to **refresh** and stops reading. The author's Conversation card updates
  immediately and stays current after reload.
  When sharing fails, the resolution stays in your local canvas and the message says why. It is
  shared the next time you resolve or reopen a point here, unless you changed one elsewhere in
  between: the newest copy wins, and the point is open again.
  With [`canvasComment` off](#turning-sharing-off), the comment is neither read nor shared again, and
  reviewers do not see the resolution.
- **reopen** on the expanded point takes a resolution back and shares the canvas again. A posted comment
  stays on the forge.
- A resolution follows the pull request to every later canvas, `--force` and canvases after a
  rebase included. Each new canvas starts from the resolutions of the pull request's newest canvas,
  a canvas generated for the pull request winning over a branch review of the same work:
  the generator is told each resolved point and its reason, and writes a concern that still applies
  under the same kind, path, and title, which keeps it resolved wherever its lines moved. It reopens
  a point only when it reads the new code and the reason no longer holds: the point comes back open
  under a new title, with what changed in its body. A point whose code is gone is left out. A
  resolution the author takes back with **reopen** stays taken back, because only the newest canvas
  counts.
- When you tell AI Chat how you decided a point, it can propose a resolution instead of a comment:
  a **proposed resolution** card names the point and the reason. **resolve** saves that reason as
  it stands and does not post it as a comment; **edit** opens the point's own reason box with it,
  where you can change it and choose to post it. The card offers these where the point itself
  offers **resolve**: on a resolved point it says so, and on a dismissed one it asks you to restore
  the point first. AI Chat proposes this only to a reader who may resolve: the author, on the
  canvas of the current head. A thread learns this from its first message, and again when it
  changes, as when a push leaves the canvas outdated. The page shows the card only to that reader
  and only for a point of this canvas.

Only the author can resolve: the server refuses anyone else with `NOT_AUTHOR`. An outdated canvas
offers no **resolve**:
regenerate it for the current head first.

### Settled decisions

A question the author already answered, before the canvas existed, can be recorded in the commit
that carries the answer, so the canvas shows it as resolved instead of asking it again. Add one
`Settled-decision` line per decision to the commit message, after the prose that explains it:

```text
fix(app): keep the sum in run()

The spec says sum; a product would double-count retries.

Settled-decision: src/app.ts:4 Should run() multiply instead? No: the spec says sum, not product
Co-Authored-By: Claude <noreply@anthropic.com>
```

- `<path>:<line>` is the line the decision is about, in that commit's version of the file. Write
  `<path>:<line>:old` for a line the change deleted, numbered as in the commit's parent. A colon
  after the number and a leading `./` on the path are allowed. A line that does not read this way
  is not a decision and is skipped.
- The rest of the line is the question the decision answers, then the decision and its reason.
  The question runs to the first `?` followed by a space, and titles the point; the answer after
  it becomes the resolution's reason. Leave the question out and the whole text is both. Either
  part longer than the reason limit is cut. Only a `?` followed by a space, outside backticks,
  ends the question, so one inside a URL or quoted code such as `` `x ?? 0` `` does not, but a
  reason with a `?` mid-sentence and no question in front is split there: start such a line with
  its question. A line that ends with its question gives no answer, so it settles nothing: the
  canvas gets no point for it, and the generator is told the question was raised and left open,
  until a later line answers it.
- The line counts wherever it sits in the message, at the start of a line or indented, in any
  letter case. It
  need not be in the block git reads as trailers, so a blank line before `Co-Authored-By` loses
  nothing.
- `prepare` reads the decisions of `merge-base..head` from the commits whose author email is the
  one whoever runs it commits as (`GIT_AUTHOR_EMAIL`, else `user.email`), so a commit someone else
  pushed to the branch cannot answer the author's questions. On a pull request it reads them only
  when that person is the pull request's author, the same rule as **resolve**; a canvas anyone
  else generates resolves no decision.
- A new-side line is carried from its commit to the head, and an old-side line from the commit's
  parent to the merge base (under the file's old name when the pull request renamed it, in the
  parent too when the same commit did), while it reads the same at both ends: a commit that
  changes the line and a later one that changes it back leave the decision on it. An old-side decision also needs
  the diff to still delete its line, so a later commit that restores the line ends it. When the
  line no longer reads the same, is no longer deleted, or is outside the diff, the decision is
  context: the generator does not raise its question again unless the code contradicts the answer,
  and the canvas gets no point for it. A rebase rewrites the versions the numbers refer to while the lines keep their
  text, so after one a decision can land on another line, or be lost; regenerate with care, or
  write the decision again.
- Two decisions on the same line that ask the same question, or that both ask none: the later one
  stands, which is how a decision is revised. Later means later in the history, parents before
  children, whatever the commit dates say. Two questions about one line are two decisions, each
  its own point with its own answer. There is no line that withdraws one. To ask its question
  again, **reopen** its point on the canvas: every later canvas keeps it open, until a later
  commit answers the same question on the same line again, which resolves it with that answer.
  Changing the line it is about also makes the decision context.
- Publish adds each decision in the diff to the canvas as a `decision` point for the author,
  titled with its question (or with the decision when the line asks none), on its line, and
  resolved with its reason as of its commit. The point's text names the commit and gives its
  answer, so a copy of the point and what AI Chat is told about it carry the answer too. A
  reopened one says the author reopened it on the canvas, with the commit's answer below as
  context. These points are not the generator's to write and do
  not count toward its attention points. A canvas holds at most 36 of them; past that, the oldest
  are context. A reason the author wrote on the canvas for such a point stands over the commit's
  when the canvas is generated again, while its `Settled-decision` line reads the same; a later
  commit that changes its question or answer replaces it. A reason an earlier canvas took from a
  commit gives way to the decisions read now.
- The review loop skill in this repository writes these lines for the decisions its gate asks.

### Comments and sign-off

You can post inline comments, replies, PR-level comments, and attention points. Inline comments
must target lines in the diff. Posting uses your `gh` or `glab` account and remains subject to its
repository permissions.

GitLab runs a line that starts with `/`, a quick action, as a command in your name when you post it.
In the canvas's text, in a comment AI Chat proposes, and in the comment that resolves a point, such a
line is posted with a space before it, so GitLab does not run it. In a comment you type it runs as
usual. On GitHub the space stops only a bot that reads a command at the very start of a line.

Click a line number to comment on one line. Shift-click a second line number, or drag across a
range, to select several lines: the comment then covers the whole range, and posts as a multi-line
comment (`start_line` on GitHub, a `line_range` position on GitLab). A range must stay inside one
chunk of the diff. This holds for a comment AI Chat proposes too: see
[Pending reviews](#pending-reviews).

### Pending reviews

A pending review holds comments on your machine until you submit them together.

- **post to github** on a diff-line comment posts it at once. **start a review** adds it to a new
  pending review instead.
- While a review is open, a diff-line comment can only **add review comment**, so no comment
  publishes ahead of the review. Replies and pull-request comments are not part of a forge review,
  so they still post at once.
- An attention point keeps both **post to github** and **add to review**, since its text is written
  in advance. A point in the review collapses with **in your review**. Edit or delete its draft on the
  expanded point in its layer, on its line, or in the review tab. After submission, the point collapses with
  the comment it became.
- While you have a review on GitHub that you began on its page and did not submit, GitHub takes no
  single comment or reply from you. Diff-line comments, attention points, and proposals then offer
  only the review, and your drafts go out with that one; a reply has to wait until it is out. The
  page learns of that review when it reads the comments, so use **refresh** after you submit or
  discard it on GitHub. If you begin one while the page is open, posting a single comment says why
  GitHub refused it.
- A comment the AI Chat proposes works the same way: it offers **post to github** and **add to
  review**, and shows **in your review** once it is queued. After submission it shows **view
  comment** when the comment link is known, or **submitted** when the receipt could not be loaded.
  Neither state offers to submit that proposal again. **refresh** recovers the link when GitHub
  supplies the submitted review's comments. Older submitted records without a saved review ID
  stay **submitted**, since they cannot be matched safely to a specific review.
  Each proposal gets a fingerprint from its original text and anchor, so identical proposals in
  other turns share the same status. The fingerprint follows its draft and identifies the posted
  comment, so its link survives draft edits, GitHub edits, and later commits moving the lines.
  Delayed receipts and older records use GitHub's complete original range to find the comment.
  When the proposal's range crosses two chunks, the card says so and names the chunk ranges of
  that side, as a `#line:` link check does, with a button for the part of the range inside each
  chunk. **post to github** and **add to review** stay disabled until you choose one; the card
  then shows that range and sends the comment on it, and still offers the other parts. **edit**
  and **copy** work throughout. The card does not choose a chunk for you: the comment may be about
  one chunk only.
- AI Chat can tie a proposed comment to an attention point when the comment acts on it, for
  example when it answers what the point asks you to decide. The card then says **about the
  point "…"**. AI Chat decides this from the conversation: the context chip names where the talk
  started, so when it has moved to another topic, the comment is not tied even if the chip still
  names a point. The page ties a comment only to a point of this canvas. **unlink** on the card
  takes the tie off before you send the comment. A tied comment acts on its point like the point's
  own text: once you add it to the review, the point collapses as **in your review** and lists it
  among its drafts, even when it sits on another line; once it is posted, the point shows
  **posted**. The review tab says **proposed by AI Chat about the point "…"**.
- A bar under the progress line shows how many drafts are waiting. Each draft appears on its line
  with a **pending** badge and edit and delete commands. Drafts are saved in the local review state
  and survive a reload. **discard** drops the whole review; nothing was sent to the forge.
- **see the list** in the bar opens the **Your review** tab of the side pane, next to **AI Chat**.
  The tab lists the drafts of the current commit by file. Each draft shows its lines, where it
  came from (an attention point, AI Chat, or you), and the same **edit** and **delete** commands.
  The tab also has **finish your review** and **discard**. Its count shows how many drafts wait.
  With AI Chat off, the pane holds the review alone. It stays minimized until you open it, and its
  launcher shows only while drafts wait.
- When the head moves, a draft follows it when its file has the same patch in the diff it was
  written on and in the new diff, since its lines then name the same code. This happens when the
  page loads and before a review goes out, and needs `canvas.keepForIdenticalDiff` on.
- The other drafts of an earlier diff are listed after the current ones in the tab, with their
  original location, commit, and origin; the bar counts them. A review is refused while one waits.
  Each has **copy** and **delete**, and one of two moves:
  - **move to the point**, when its attention point is in the canvas: a draft with the same text
    takes its place on the point's current line. Like posting, it is off while the canvas on screen
    is outdated, since the point's line is then the older commit's.
  - **move to the summary** otherwise: it goes out as text at the top of the review body, under the
    line and commit it was written on. The tab lists it under **In the review summary**, and the
    sign-off dialog shows it in the body, where you can still edit it.
- A draft added or edited during submission stays pending.

**finish your review** opens the sign-off dialog, which shows how many drafts go out with the
review:

- **GitHub:** the drafts are the comments of the single call that creates the review. If you have a
  review on GitHub that you did not submit, the dialog says how many comments it already has, and
  the drafts are added to it one by one before it goes out. When that fails midway, GitHub keeps the
  added drafts unsubmitted, and the next try adds only the rest. If that review began before the
  last push, a verdict goes out as a second review, on the head. When only the verdict fails, the
  dialog says so and keeps your summary to submit again.
- **GitLab:** the inline comments and summary are staged as draft notes and published in one batch.
  Finish or discard any review already pending in GitLab first. Approval is a separate call; if it
  fails after publication, the comments stay published and the page asks you to approve in GitLab.

A refused submission keeps the local drafts. On GitLab it also removes the remote drafts that attempt
staged.

### Sign-off

Sign-off offers three verdicts: **approve**, **request changes**, and **comment**, which posts a
review with no verdict. Each opens a
dialog previewing an editable review body summarizing reviewed layers, dismissed attention points,
and comments posted from the canvas, so an approval or a rejection always carries a comment.
With `sharing.mentionCanvas` off, the dialog opens with an empty body for you to write.

Once the review is posted, the dialog closes and a notification says what was posted, such as
**review posted with 2 comments**, with a link to the review on the forge; the page already shows
what it changed. When the forge answered with a warning, such as comments it could not load back,
the dialog stays open and says the same thing, then the warning.

Approval requires every layer except **Other changes** to be reviewed for the current head.
Requesting changes and a comment-only review do not require that completion.

The author cannot sign off. When the signed-in login opened the pull request, **approve** and
**request changes** are disabled with the reason "You opened this pull request. Sign-off comes from
another reviewer." GitLab says "merge request". The server also refuses both with
`SIGNOFF_BY_AUTHOR`. **comment** stays available. GitHub refuses both from the author anyway, with a
422; the canvas says so before the review is written. On GitLab the rule is stricter than the forge:
it also applies on a project that lets authors approve their own merge requests, so approve those
in GitLab itself. This is intentional and has no setting.

The server may not know the login, for example after a transient `gh api user` failure, or with a
GitHub App installation token that cannot read `/user`. The server then sends the review, and the
forge applies its own rule.

On GitLab,
**approve** calls GitLab's approve API; **request changes** and **comment** post the review body
as a merge request note. If the head moves before submission, reload and review the current
commit.

### Outdated canvases

A canvas describes one head commit. When the pull request moves to another commit, the page
shows **Canvas is outdated**, offers the older canvas read-only, and disables posting from it.

An identical diff is the exception. When the head's diff against its merge base is the same as
the canvas commit's diff against its own, file by file and byte for byte, the canvas is carried
over: the page shows it under a **Canvas still applies** note, review progress carries over, and
sign-off, comments, and AI Chat keep working. The note says how many commits later the head is,
when the head was built on the canvas's commit. Merging the base branch in (**Update branch**) keeps
the diff identical as long as the base did not touch the changed files. The rule does not care how
the head reached that diff, only that it did; a diff that differs anywhere, even a hunk moved down
by a base change, marks the canvas outdated as before, because the canvas's layers, hunk ids, and
attention points describe the diff it was generated from. It needs `canvas.keepForIdenticalDiff`
(the default) and both commits in the local clone: the canvas's own commit has to be there for its
diff to be rebuilt, and without that diff there is nothing to compare, so the canvas reads outdated.
Two empty change sets are not compared either. The commit messages count as well: a head whose
commits carry other [`Settled-decision`](#settled-decisions) lines than the canvas's commits marks
the canvas outdated, since the canvas does not show those decisions. `pr-review publish` and `pr-review import` apply the
same rule, so the CLI never calls a canvas stale that the page shows as current.

AI Chat also answers on an outdated canvas: it quotes the diff of the canvas's own commit, the
one on screen.

Each bar above the canvas has a **dismiss** command: **Canvas is outdated**, **Canvas still
applies**, and **Review progress carried over**. The browser remembers a dismissed bar by the
commits it names, so it stays closed after a reload and shows again when the head or the canvas
moves. The stale screen still says the canvas is outdated before it opens the older canvas, posting
from it stays disabled, and **regenerate** stays in the header.

## Incremental canvases

When a canvas is regenerated for a new head, `pr-review prepare` starts from the **basis canvas**:
the newest canvas of a commit the head was built on. A canvas of a commit the head no longer
contains is never a basis. `--force` starts from a blank page, and `canvas.incremental: false`
turns this off for the project.

`prepare` writes `basis-model.json` with only model fields for copying carried content. The prompt
lists current point coordinates; chunk IDs are recomputed, so a new chunk shifts later IDs.
Carried layers keep their prose, but model risk tags may be added or removed for the new change set.

`prepare` compares the basis diff with the head diff file by file. A file whose patch is
byte-identical is untouched. The prompt tells the generator to copy, word for word:

- whole layers whose files are all untouched;
- in other layers, the notes, folds, annotations, and attention points of untouched files.

An attention point in a changed file is carried too when its own lines are unchanged: the same
text, shown by the head diff with the same `+`, `-`, or context marker as before, as one block that
only moved up or down. `prepare` finds the block by a line-by-line match of the file's two versions
on the point's side, and the prompt gives the lines the point now sits on.

A carried point's body is copied word for word, so it must still be true of every file it links
to. A point the generator wrote whose body links to a file the head changed or dropped, with a
`#file:`, `#hunk:`, or `#line:` link, is decided again wherever it sits. A `#layer:` link does not
count. A missing-test point is rebuilt from its layer's tests entry instead, so it follows that
entry. The generator also checks each carried point against the changed chunks. When a chunk
contradicts the point, for example a new call to a function the point says nothing calls, the
generator drops it or rewrites it under a new title, and the new title starts it unresolved.

Everything else is decided again. The summary and risk tags are always rewritten. A carried
attention point keeps its kind, path, and title, so it keeps its fingerprint and any dismissal.
The author's resolution of a carried point follows it into the new canvas; a point that is decided
again comes back unresolved, because its code or the code it links to changed.
Review marks do not follow a point: they follow the code, by the rules below.

No canvas states what anyone reviewed. Your server keeps a mark for each chunk you read. Marking a file
marks the chunks of it that its layer shows, and marking a layer marks all of its files. A file or a
layer reads as reviewed when every chunk it shows is marked.

When the canvas on screen shows another diff than the one you marked, your server compares the two
diffs. The marks on a file follow when its patch is byte-identical in both, in whichever layer the new
canvas shows its chunks. So marks survive canvases that your machine never had, a canvas generated with
`--force`, a rebase, and a move to another base branch. When a mark follows, the page names the canvas
you made it on. If your machine lacks either diff, no marks follow.

## AI Chat

The review app runs locally. Forge operations contact GitHub or GitLab, and AI Chat sends requests
through your configured agent to its service.

Install `acpx` globally to enable chat inside the canvas:

```bash
npm install -g acpx@latest
acpx --version
pr-review doctor --all-checks
```

Install and sign in to Claude Code or Codex on the same machine. Start or restart
`pr-review serve`, then open **settings** and choose a **Chat agent** under **AI Chat**.
The chat uses that agent's account. Click **Test agent** to check the connection, then **save**.
Chat is optional; reviewing canvases does not require `acpx`.

On a wide screen the chat docks beside the canvas. **Minimize AI Chat** gives the canvas the full
width and leaves a launcher at the bottom right; the browser remembers which way you left it. With
`chatStartMinimized: true` (**Start minimized** under **AI Chat** in the settings dialog), every
review opens with the chat minimized.

Leave **Chat model** blank to use the agent's default, or enter a model ID. See
[model families](#model-families) for version selection. After you switch agents, the next question
in a thread goes to the new agent in the same thread. Its new session gets the thread's earlier
turns. `--chat-agent` and `--chat-model` override saved preferences for that server run. Canvas
generation models are configured separately in [`generation.models`](#project-config).

**Ask** on a layer, file, attention point, or line selection opens the thread of that place. The
first ask about a place starts one, titled after it; a later ask about the same place comes back to
it, history and all. A thread is made by its first question, so an ask you do not follow up leaves
nothing behind. Lines match on their exact range: a different selection starts another thread. Each
thread is a session of its own with the agent. The canvas goes with a thread's first question, and
again when the PR's head, the folder the agent reads, or your right to resolve points changes. The
ask command of a place with a thread carries a dot, which fills with the accent when an answer
arrived there while you were not reading it: you were reading another thread, the pane was
minimized, or it showed another tab. The thread's name at the top of the pane
counts the threads with such an answer, as in **2 new**, and the **AI Chat** tab and its launcher
count the answers, up to 9, until you see each thread. The marks are kept with the review, so a
reload keeps them. The line above the message box names the thread's place, with **go to code** to
lead back to it and **clear** to take what the box holds to the latest thread about the whole PR,
below any text that thread already had. Each thread keeps its own unsent text. The `a` key asks
about the focused target, and `/` focuses the message box.

The thread's name at the top of the pane opens the list of the review's threads, by kind of place
(attention points, lines, files, layers, whole PR), with the number of questions in each and a
filter; pick one to open it, or use the arrow keys and Enter. **new thread**, beside the name and at
the bottom of the list, starts one about the whole PR, and an ask about the whole PR comes back to
the latest of those. Threads saved before threads had a place appear in the list under whole PR.
When the canvas is generated again without a thread's place, the thread's head says the place is no
longer on this canvas, and its questions are about the whole PR.

To send every ask to the open thread instead, clear **A thread per place** under **AI Chat** in
**settings**, or set `chatThreadPerPlace: false` in [`settings.yml`](#local-settings-and-storage).
An ask then only chooses the context of your next message, which the line above the message box
names; choosing another target replaces it, and **clear** returns to the whole PR.

Chat can propose an inline comment. The opening instructions list the line ranges of each file's
chunks on each side, by layer, so AI Chat can keep a proposed range inside one chunk. A valid
proposal appears with controls to post, edit, or copy it. A proposal outside the current diff
remains text with an explanation. A proposal whose range crosses two chunks shows as a card with
the reason, and sends once you choose the part of the range inside one chunk.

Use **stop** to interrupt a reply. Only one chat turn can run per PR at a time. While an answer is
coming in, ask, the list of threads, and **new thread** still open any thread, and the answer keeps
arriving in its own. The message box stays open: a question you ask meanwhile, in this thread or in
any other, waits its turn. Questions wait in the order you asked them, and each one is sent when the
answer before it ends; it goes into the thread then. Until then it is in the **Queued** panel over
the context line, which lists the thread's waiting questions, says when each goes, and counts the
ones that wait in other threads. Its head folds the list. Each waiting question has three commands:

- **stop and send** puts it first and stops the answer coming in, so it goes next. The agent
  cannot take a question during an answer, so the answer stops. When no answer comes in, the
  command is **send now** and sends the question at once.
- **edit** changes it in place: `Enter` saves, `Esc` cancels. It keeps its place in the queue and its
  context. While you edit the next question to go, it waits for you, and its row says so once the
  answer before it ends. Leaving the thread, or folding the panel, cancels the edit.
- **remove** takes it out of the queue.

**stop** ends only the answer coming in; the questions that wait still go. An answer that fails does
not stop them either: each question shows its own error. The waiting questions of a new thread all
go to the thread its first question starts. If the server cannot take a question, a message says so
wherever you are, and its thread shows the question with the reason; for a question asked from
**new thread**, the next new thread where no question waits does. Waiting questions live in the
page: a reload drops them, and updating the review while one waits asks first, as it does for
unsent text. A timeout or incomplete answer can be retried; increase `chatTimeoutSec` if replies
need more time.

### Review checkouts

AI Chat reads code from a review checkout: a detached `git worktree` of the repository at
the reviewed commit, kept under the data directory (`repos/<owner>__<repo>/checkouts/<key>`) and
apart from your own checkout. Your branch and your uncommitted edits are never touched. The first
chat turn of a review creates it, and each turn moves it to the commit the chat talks about. The
chat pane shows **Creating the review checkout** or **Checking out** while that runs.

- A pull request and the branch review each get one. The branch review reads the branch's last
  commit, without your uncommitted edits.
- The uncommitted review has none: the agent reads your working tree, which is the work under
  review.
- A review checkout holds tracked files only, and no submodules. The agent reads installed
  dependencies from your checkout and is told they may not match a pull request that changes them.
- A symbolic link in the reviewed commit is written as a small file that holds the link's target,
  so reading it never opens a file outside the checkout. A checkout an earlier version made, with
  its links as links, is made again on its next chat turn or generation.
- In a repository that uses Git LFS, creating or moving a review checkout downloads its LFS files,
  like any checkout does. On a large LFS repository the first chat turn of a review can take a
  while and use network and disk; the chat pane shows the checkout while it runs.
- Review checkouts are full copies of the repository inside the data directory, which by default
  sits in your main checkout (`.pr-review/`, ignored by git). Tools that respect `.gitignore`, such
  as ripgrep and `git status`, skip them. Tools that do not may index them as duplicate sources:
  some IDE indexers, a Jest module map, or a `tsc` run without `include`. Exclude `.pr-review/`
  in those tools, or set `PR_REVIEW_DATA_DIR` (or `--data-dir` on every command) to a folder
  outside the checkout. That moves all pr-review data, not only checkouts: settings, canvases,
  review progress, and chat history go with it. They also appear in `git worktree list`.
- If the checkout cannot be created or moved, the turn reads your checkout instead and the answer
  carries a warning naming your branch, also when the thread is reopened later.
- Every worktree of one clone shares the checkouts folder. A pull request has one checkout for all
  of them: while one worktree's project answers about it, a turn on the same pull request from
  another worktree, or from a second `pr-review serve`, is refused with `CHAT_BUSY`; ask again once
  the first answer is done. A linked worktree's branch review has a checkout of its own
  (`checkouts/branch~<worktree>`).

The server removes checkouts with no chat turn for `checkoutIdleDays`, when it first opens a
clone and every `checkoutSweepMinutes` after. `pr-review clean` does the same on demand:

```text
pr-review clean [--all | --older-than <days>] [--dry-run]
```

With `checkoutIdleDays: -1`, neither removes anything unless you pass `--all` or `--older-than`.
Cleanup never touches canvases or review state. The **Checkouts** tab of the settings dialog
lists the current checkouts and edits these settings. Set `checkoutEnabled: false` to read your
own checkout, as before review checkouts existed.

## The tour

A tour is a guided pass over one change, published as a Claude artifact that the reader's own Claude Code
session watches. The words are in [CONTEXT.md](../CONTEXT.md), the design in
[ADR 0007](adr/0007-the-tour-is-an-artifact.md).

The page holds the tour's text and the excerpts of the diff behind it, and is stored on claude.ai,
private to whoever made it until they share it. A project whose code may not be kept there turns tours
off in `pr-review.config.yml`:

```yaml
tour:
    enabled: false
```

| Skill                                         | What it does                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `/pr-tour <n>`, `branch`, `uncommitted`       | Writes the tour, publishes it, and watches it. With a tour already there, only watches it |
| `/pr-tour --base <ref> --head <ref>`          | The same for two refs                                                                     |
| `/pr-tour <artifact-url>`                     | Watches a tour, yours or one shared with you. The message the page gives answers faster   |
| `/pr-tour-setup`                              | Interviews you and writes the project's tour guide, `docs/pr-tour.md`                     |
| `/pr-tour-apply <n>`, `branch`, `uncommitted` | Carries out the plan of a tour you finished as the author                                 |

### Taking a tour

- The overview explains the project's terms that the tour uses, under **Background**. It also asks whether you are settling the pull request as its author. The author's
  decisions are shown to everyone who takes the tour. A reviewer's stay private.
- Going on from a landmark with **Next** marks it as **Viewed**. The checkbox at its top right marks it by
  hand, or takes the mark off to come back to it.
- The steps can be taken in any order. The plan lists what you still have to answer.
- A decision has three answers: **Keep** what is in the code, **Change** it to the alternative, or something else, which you talk through
  with Claude until it restates the change for you to approve. **Add to plan** takes your own words as they are.
- **AI Chat** holds one conversation for each step and follows you from step to step. Its list opens any
  other one, and an answer you have not read is marked **new**. It says whether a session is watching; a
  message sent without one waits for it. Until Claude takes a message, **Edit** puts it back in the box and
  **Remove** drops it. Nothing on the page can stop an answer that Claude has begun: press `Esc` in Claude Code.
- An answer is shown as Markdown, and on a pull request `path:line` opens the code. A block of code has a button that
  copies it and, when it has long lines, one that lets them run on. An answer that comes while you read further up leaves you there and shows
  **New message**.
- Confirming the plan gives the author a prompt, which Claude can carry out in your clone, and gives a
  reviewer a review suggestion, with each change request on its line in their pending review. When you keep
  everything and write no note there is no plan: **Finish tour** only tells the others that you are done.
- **open canvas**, beside the title, opens the pull request's canvas in the review app on your machine, which
  offers to generate one where there is none, or where `tour.canvasLink` says.
- `←` and `→` move, `k`, `c`, and `s` answer a decision, `i` shows the code, `/` writes to
  Claude, `Esc` closes AI Chat, and `?` lists the keys.

### What others need

An artifact is private until you share it from its Share menu, which only its owner can do. While a
pull request's tour is private, Claude asks you to share it with your claude.ai organization, as
**Contributor**, each time it makes or updates the tour. Once you have, the session that watches the tour
posts its link on the pull request by itself, unless `tour.share` is off.
Set `tour.shareWithOrganization: false` where not everyone there may read the code: Claude then asks for no
sharing and posts no link by itself. A **Viewer**
reads the tour. A **Contributor** from your organization also saves answers and signs off.

A session looks for new messages every few minutes, every minute at the start and while you write to
it, and about twice an hour once it has been quiet for an hour. It answers within seconds when its user is the owner or an **Editor**, and it either published the tour
itself or its user sent it the tour's link: claude.ai lets a page wake no other session. The link has to be
in a plain message, since the one given to `/pr-tour` does not count. So the page gives a message to start a
session with, and **Answer faster** copies the same message. It never sends a message to any other Claude.

An Editor can change the page and its access rules, and so what it sends to everyone's session and who can
read their private answers. Make Editors only of people
you would let change your code. A session makes the changes of a plan from a shared tour only after its
own user says so there.

### The commands behind it

The skill runs these from the repository root. Each prints one JSON line.

```text
pr-review tour prepare (--pr <n> | --branch | --uncommitted | --base <ref> --head <ref>) [--force]
pr-review tour validate <tour-model.json> --tour <dir> [--human]
pr-review tour preview <dir> [--landmark <id> | --picture <id>]
pr-review tour build <dir> --agent <id> --harness claude-code|codex|other [--model <id>] [--allow-stale]
pr-review tour link <dir> --url <artifact url> [--shared]
pr-review tour status (--pr <n> | --branch | --uncommitted | --base <ref> --head <ref>)
pr-review tour finish <plan document file>
pr-review tour plan (--pr <n> | --branch | --uncommitted | --base <ref> --head <ref>)
pr-review tour gallery [<slug>…] [--out <dir>]
pr-review tour hunk <dir> <hunk id> [--from <line> --to <line>]
```

- `prepare` writes the prompt and the context to `.pr-review/repos/<owner>--<repo>/tours/<headSha>/`. The
  prompt holds the pull request's description and comments, without the canvas comment, the comment that
  links a tour, and GitLab's internal notes. A later version of the change starts from its newest tour,
  unless `--force`, though its commits were amended or rebased. A branch has one tour, whether its last
  edits are committed or not, and a pull request opened from it in this clone takes over that tour's
  artifact and its answers.
- `preview` needs Chrome, Chromium, or Edge on this machine, or `PR_REVIEW_BROWSER` naming one. It checks
  the whole tour first, and `--landmark` retakes one landmark. `--picture` checks and draws only that
  landmark's scene and micro-world, so a picture can be seen before the rest of the tour is written.
- `build` writes the page to `page/` there, with the rules its database needs, and says which files the
  artifact already has. It publishes nothing: that is the agent's, with its own artifact tools.
- `link` remembers the artifact, so the next tour of the review updates it. With `--shared` it posts one
  comment on the pull request, or updates it, unless `tour.share` is off.
- `finish` files the plan the page wrote. For a reviewer it makes the tour's drafts in their pending
  review the plan's change requests, while the pull request is still at the tour's commit. A plan
  confirmed again replaces them, but for a draft edited in the review app.

### Tour config

The `tour` block of `pr-review.config.yml`:

| Key                     | Values                                                                                                                                | Default             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `enabled`               | `true`, `false`                                                                                                                       | `true`              |
| `budget`                | `whyLandmarks`, `decisions`, `quiz`: hard ceilings; `linesPerLandmark`                                                                | 4, 5, 5; 400        |
| `finalQuiz`             | `on`, `off`, `required` before the plan                                                                                               | `on`                |
| `grill`                 | `on`, `off`: "something else" takes your words as written                                                                             | `on`                |
| `dictation`             | `on`, `off`                                                                                                                           | `on`                |
| `microWorld`            | `on`, `off`                                                                                                                           | `on`                |
| `tryIt`                 | `on`, `off`, `auto`: for your own changes, when the guide says how to run the app. `on` also runs other people's code on your machine | `auto`              |
| `categories`            | the kinds of decision to raise                                                                                                        | all six             |
| `share`                 | `on`, `off`, `auto`: as `sharing.canvasComment`                                                                                       | `auto`              |
| `shareWithOrganization` | `true`, `false`: while a pull request's tour is private, Claude asks its owner to share it with their organization                    | `true`              |
| `canvasLink`            | `local` (the review app), `viewer` (`sharing.viewerLink`), a viewer's address, or `off`: where the canvas opens                       | `local`             |
| `models`                | model per agent id                                                                                                                    | `generation.models` |
| `guide`                 | path of the tour guide, inside the repository                                                                                         | `docs/pr-tour.md`   |
| `incremental`           | `true`, `false`                                                                                                                       | `true`              |

## Generating from the review app

When `acpx` and the chat agent are installed, the review app can generate a canvas itself, so you
do not have to run the skill in Claude Code or Codex:

- **generate canvas** on the screen of a PR, MR, or local review with no canvas starts the first
  generation. The home page has a **generate canvas** button beside **open**, a **generate** link
  next to each recent PR with no canvas, and links for the branch and uncommitted reviews.
- **generate for current head** on an outdated canvas updates it as an
  [incremental canvas](#incremental-canvases). Tick **Start from a blank page** to start over, as
  `--force` does.
- The header has one generate command, named for what it does on the screen: **generate** when
  there is no canvas, **update** on an outdated canvas, and **regenerate** on a current one, which
  writes it again from a blank page.

The dialog names the agent. When sharing is on, its **Share the canvas** box decides whether
publishing posts the canvas on the PR or MR as a comment with your login. The box starts ticked
only when your login opened the PR or MR: a canvas another reader shares sits beside the author's,
and readers open the newest canvas of the head. Unticking it holds for this run only:
[resolving](#self-review) a point later shares the canvas, unless sharing is off. Click **start**.
When publishing would share it, the server first checks that `gh` or `glab` is logged in with an
account that can comment, and refuses with what to do, so no agent time goes into a canvas that
could not be shared. A token whose rights cannot be read, such as a fine-grained or app token, is
let through, and the host decides at publish time. Local reviews, and sharing turned off, need no
login.

One generation runs at a time across the worktrees of a clone; projects of other clones run their
own. The job runs in the server, so you can close the dialog
or reload the page; while it runs, the header command reads **generating** with the elapsed time
and opens the dialog again.
The dialog shows the phase, the latest tool calls of the agent, and any validation issues. It
says when the agent is automatically correcting them and hides them once the canvas is ready.
Issues remain visible if generation fails or is stopped. While the agent works, a line says what
it is doing (waiting to start, thinking, writing the answer with its length so far, or running a
tool) and how long ago it last showed it was working, so a long stretch with no tool call does not
look stuck. After three minutes with nothing from the agent, the dialog says it may be stuck.
**stop** cancels the agent. When the canvas is ready, the page loads it.

The agent follows the project's own copy of the `pr-review-canvas` skill, so a project that
tailored its skill gets the canvas it would get from a terminal: `.claude/skills/pr-review-canvas`
for Claude and `.agents/skills/pr-review-canvas` for Codex, the other harness's copy when the
agent's own is missing, and the skill your pr-review ships when the project has none. The start
screen and the run's status say which, and whether the project's copy was edited or was installed
by a different pr-review version (`pr-review upgrade` refreshes it). The skill's text goes to the
agent ahead of the task prepare wrote; the steps the server does itself (prepare, the model
choice, writing `model.json`, validate, and publish) are named in the prompt as done by the
server, so a step a project added to its skill that writes a file or runs a command does not run
from the review app.

The server runs the same `prepare` and `publish` as the skill, with the chat agent from
**settings** and the model that [`generation.models`](#project-config) names for that agent. The
agent runs with the same flags as AI Chat: acpx approves reads and denies every other permission
request, and the agent is told to write nothing. The agent's own rules still decide what needs a
request: Claude Code, for example, runs shell commands it counts as read-only, such as `grep`,
without asking. See [network access and permissions](#network-access-and-permissions). The agent reads
code from the [review checkout](#review-checkouts) at the head, or your working tree for the
uncommitted review, and answers with the model JSON. The server writes `model.json`, applies
the fixes of `validate --fix`, publishes, and sends the problems back to the agent, up to
`maxRepairRounds` times. While a generation holds a review's checkout, chat turns on that review
answer `CHAT_BUSY`. Each agent turn can run for 30 minutes.

With `chat.enabled: false`, or without `acpx`, the review app shows the skill command to copy
instead.

### Generating from the terminal

`pr-review generate` starts the same generation from a terminal, with no skill installed:

```text
pr-review generate [<n>|branch|uncommitted] [--force] [--base <ref>]
                   [--agent claude|codex] [--model <id>] [--out <file|dir>] [--open] [--json]
```

- Without a review, it generates for the open PR or MR of the current branch, found as
  [`open`](#one-server-for-every-project) finds it. When the branch has none, it fails and asks
  for a number, `branch`, or `uncommitted`.
- It needs what the review app needs (`acpx`, the agent, and `chat.enabled`) and a running server
  (`pr-review serve`). Like `open`, it adds the checkout to the server with the shell's
  environment, then starts the job there. Unlike `open`, it keeps the flags the project was opened
  with, such as `--chat-agent` and `--data-dir`, unless you pass `--data-dir`. The job is the one
  the review page shows: one runs at a time across the worktrees of a clone, and a second fails
  with `GENERATION_BUSY`.
- `--force` starts from a blank page, as **Start from a blank page** does. Without it, an
  outdated canvas is updated as an [incremental canvas](#incremental-canvases).
- `--base <ref>` compares the `branch` or `uncommitted` review against another ref, as
  `prepare --base` does. A PR or MR has its own base, so `--base` with a number is a usage error.
- `--agent` and `--model` choose the agent and the model for this run only. Without them, the run
  uses the chat agent from **settings** and the model that `generation.models` names for it.
  The server reads a `--model` ID as it reads the one in `generation.models`.
- `--out <file|dir>` keeps the canvas off the PR or MR for this run, whatever the
  [sharing settings](#turning-sharing-off) say, and writes the canvas zip there. A path that ends in
  `.zip`, or that is not a folder, is the file; a folder gets the zip under its own name. Send the
  file to a reviewer, who loads it with [`pr-review import`](#export-and-import-options). The
  canvas is also published locally, so its review page works on your machine. This holds for the
  run only: [resolving](#self-review) a point on the review page later shares the canvas, unless
  sharing is off.
- `--open` opens the review in the browser when the canvas is published, except when `CI` is set.

The command waits for the job to end and writes each phase to stderr: preparing, the review
checkout, the agent writing, publishing, and each repair attempt with the number of problems.
**Ctrl+C** stops the wait, not the job: the job runs in the server, and you stop it from the
review page.

At a terminal, it prints the review URL and what publishing did with the canvas: the comment link,
`kept local` when sharing is off, the path of the fallback zip when sharing failed, or the path of
the `--out` zip. With `--json`, or on a pipe, it prints one line:
`{ status, review, headSha, url, agent, model, attempts, sharing, zipPath? }`. A job that fails
reports its error and exits as any other failure does (see
[output and exit codes](#output-and-exit-codes)): `5` with `MODEL_INVALID` after publish rejected
the model on every repair attempt, with the problems of the last attempt on stderr, and `4` when
`gh` or `glab` is missing or logged out.

## Network access and permissions

The server binds to `127.0.0.1`, rejects browser writes from other origins, and rejects reads of
its API from other sites. It is intended for
local use with your GitHub or GitLab login. One server serves every project you open with
`pr-review open`, so any page it serves can read the review data of each of them. Projects are
added only by a command that can read `~/.pr-review/server.json`, which is readable by its owner
only; the browser cannot add one.

Publishing sends the canvas as a PR/MR comment. Host requests also fetch PR or MR data and
attachments and submit the comments or reviews you choose to
post. Rendered Markdown can load images from HTTPS hosts. Generation and chat send review
context to the selected coding agent and its configured provider.

Chat is instructed to read code without changing it, but the tool does not provide a filesystem
sandbox for the agent. Its access also depends on the agent's own permissions. Disable chat with
`chat.enabled: false` if those permissions are unsuitable for the project.

## Troubleshooting

| Symptom or code                         | Next step                                                                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_A_REPO`                            | Run inside a Git clone or pass `--repo <dir>`                                                                                                                                                           |
| `NO_ORIGIN`                             | Check that `origin` points to github.com or GitLab; for self-hosted GitLab set `PR_REVIEW_HOST=gitlab`                                                                                                  |
| `GH_MISSING` / `GH_UNAUTHENTICATED`     | Install [GitHub CLI](https://cli.github.com), run `gh auth login`, and check authentication in the same environment that runs the server                                                                |
| `GITHUB_API_ERROR`                      | Read the underlying error for permissions, rate limits, connectivity, or GitHub service problems                                                                                                        |
| `GLAB_MISSING` / `GLAB_UNAUTHENTICATED` | Install [GitLab CLI](https://gitlab.com/gitlab-org/cli), run `glab auth login`, and check authentication in the same environment that runs the server                                                   |
| `GITLAB_API_ERROR`                      | Read the underlying error for permissions, rate limits, connectivity, or GitLab service problems                                                                                                        |
| `PR_NOT_FOUND`                          | Check the PR number, repository, and your access                                                                                                                                                        |
| `CANVAS_NOT_FOUND`                      | Generate or import a canvas for the requested commit                                                                                                                                                    |
| `CANVAS_INVALID`                        | Read the format errors; re-export or regenerate the canvas                                                                                                                                              |
| `CANVAS_REPO_MISMATCH`                  | Check which clone is open; use `import --force` only when importing from the other repository is intentional                                                                                            |
| `CANVAS_PR_MISMATCH`                    | The ZIP was exported for another pull request; import the canvas of this PR, or import that ZIP without `--pr` to store it under its own                                                                |
| `CANVAS_TOO_LARGE`                      | The archive exceeds the 20 MiB import limit                                                                                                                                                             |
| `CANVAS_STALE`                          | The PR head moved; prepare again for the current commit                                                                                                                                                 |
| `CANVAS_ELSEWHERE`                      | `publish` got a canvas dir outside its data dir; publish the `canvasDir` prepare printed, with the `--data-dir` prepare used or none                                                                    |
| `MODEL_INVALID`                         | Fix the reported problems in `model.json`, validate, then publish again                                                                                                                                 |
| `SKILL_DIR_EXISTS`                      | The destination contains a customized directory; preserve it elsewhere before replacing it with `--force`                                                                                               |
| `CHAT_BUSY`                             | Wait for the running reply, or press **stop** on the page that asked; when a canvas generation, another worktree of the clone, or another `pr-review serve` holds the review, ask again once it is done |
| `GENERATION_BUSY`                       | One generation runs at a time; open the running one from its review page to follow or stop it, then start again                                                                                         |
| `GENERATION_FAILED`                     | Follow the hint in the generation dialog, or run the skill from Claude Code or Codex                                                                                                                    |
| `AGENT_AUTH_REQUIRED`                   | Sign in through the selected agent's CLI, then retry                                                                                                                                                    |
| `AGENT_MISSING` or missing chat pane    | Check `chat.enabled` and confirm the server can find `acpx` and the selected agent; run `pr-review doctor --all-checks`                                                                                 |
| `AGENT_INCOMPLETE`                      | Retry the message or increase the chat timeout                                                                                                                                                          |
| `COMMENT_FORBIDDEN`                     | Check the GitHub or GitLab account's repository access and token permissions                                                                                                                            |
| `COMMENT_LINE_NOT_IN_DIFF`              | Choose a line shown in the current diff                                                                                                                                                                 |
| `NOT_AUTHOR`                            | Only the pull request's author resolves points; sign in with that account, or dismiss the point instead                                                                                                 |
| `SIGNOFF_INCOMPLETE`                    | Mark every layer except Other reviewed for this head                                                                                                                                                    |
| `SIGNOFF_BY_AUTHOR`                     | The pull request's author cannot approve or request changes; ask another reviewer, or post a comment-only review                                                                                        |
| `FORBIDDEN_HOST` / `CROSS_ORIGIN`       | Open the local server using `localhost` or `127.0.0.1` and submit actions from that page                                                                                                                |
| `SERVER_NOT_RUNNING`                    | Start the server with `pr-review serve` in any terminal, then run `pr-review open` again                                                                                                                |
| `SERVER_TOKEN_INVALID`                  | Run the command as the user who started the server, or restart it so `~/.pr-review/server.json` is written again                                                                                        |

### Validation diagnostics

Validation reports name the field, file, hunk, or line to fix. Common groups are:

| Codes                                                           | What to check                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SCHEMA`, `TEXT_TOO_LONG`                                       | Required fields, types, and text limits                                                                                                                |
| `HUNK_UNASSIGNED`, `HUNK_DUPLICATE`, `HUNK_UNKNOWN`             | Each known hunk belongs to exactly one layer                                                                                                           |
| `PATH_UNKNOWN`, `TEST_PATH_UNKNOWN`                             | Referenced files exist in the relevant diff or PR head                                                                                                 |
| `LAYER_EMPTY`, `LAYER_KEY_DUPLICATE`                            | Layers contain hunks and have unique keys                                                                                                              |
| `OTHER_DUPLICATE`, `OTHER_NOT_LAST`, `RISK_IN_OTHER`            | At most one Other layer, last, without risk-tagged changes                                                                                             |
| `TEST_NOT_LAST`, `TEST_IN_OTHER`                                | Tests follow the code they cover and use the appropriate layer                                                                                         |
| `ANNOTATION_OUTSIDE_HUNK`, `POINT_OUTSIDE_DIFF`, `FOLD_INVALID` | Locations and fold ranges fit the assigned diff                                                                                                        |
| `FOLD_MISSING`                                                  | Using diff rows in chunks: a file over 20 unannotated rows hides something; an open file over 60 folds half; a layer over 100 hides more at aggressive |
| `TOO_MANY_POINTS`                                               | Count explicit points and missing-test entries together                                                                                                |
| `TOO_MANY_TOPICS`                                               | At most 10 background topics                                                                                                                           |
| `POINT_IMPACT`                                                  | Every `decide` point has an impact, and no other point has one                                                                                         |
| `POINT_LEVEL`                                                   | A `question` point is `decide` or `check`                                                                                                              |
| `LINK_UNRESOLVED`, `DIAGRAM_NODE_UNKNOWN`, `DIAGRAM_LIMIT`      | Canvas link targets, a code link in each background explanation, diagram node IDs, and diagram counts                                                  |
