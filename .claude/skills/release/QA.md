# Release QA

Unit tests and browser specs already cover each feature alone, on fakes. QA looks for what they miss: features used together, the second time around, on real data, from the package people install. Try to break each change.

## Setup

Work in a scratch directory outside the repository, `$qa` below. `new` is the packed release branch, and `old` is the version npm serves. The two side by side tell a new bug from an old one.

```bash
main=$(git worktree list --porcelain | awk 'NR==1 { print $2 }')
npm pack --pack-destination "$qa"
npm install --prefix "$qa/new" "$qa"/vintasoftware-pr-review-canvas-*.tgz
npm install --prefix "$qa/old" @vintasoftware/pr-review-canvas@latest
rsync -a --exclude checkouts --exclude tours --exclude decks --exclude gallery "$main/.pr-review/" "$qa/data-new/"
cp -r "$qa/data-new" "$qa/data-old"
git clone "$main" "$qa/clone"
git -C "$qa/clone" remote set-url origin "$(git -C "$main" remote get-url origin)"
```

Set `canvasComment: false` in both copies of `settings.yml`, so no canvas is shared. Then serve each version on its own port, and leave the installed server on 3010 alone:

```bash
PR_REVIEW_HOME="$qa/home-new" "$qa/new/node_modules/.bin/pr-review" serve --port 3021 --no-open --repo "$qa/clone" --data-dir "$qa/data-new"
PR_REVIEW_HOME="$qa/home-old" "$qa/old/node_modules/.bin/pr-review" serve --port 3022 --no-open --repo "$qa/clone" --data-dir "$qa/data-old"
```

If `old` stops on a settings key it does not know, take the key out of `data-old/settings.yml`.

Limits:

- Copy data from this repository only. In the user's other projects, run only the settings check below, and copy nothing.
- Post only to `fjsj/pr-review-viewer-test`, from a clone of it. Say in the report what you left there.
- Run `upgrade` with `--only skill`. Without it, `upgrade` also updates the machine's own `acpx`.
- At the end, stop the servers you started.

## Smoke

1. **Upgrade**: in an empty Git repository with a GitHub `origin`, run `install-skill` with `old`, then with `new` run `doctor`, `upgrade --only skill --yes`, and `doctor` again. The first `doctor` calls a skill outdated exactly when the upgrade steps say one changed, and the second passes.
2. **Old data**: on `new`, open the oldest and the newest stored canvas in `index.json`. An outdated one opens with **view stale canvas**.
3. **Real settings**: run `new`'s `clean --dry-run` with `--repo` for each `repoRoot` in `~/.pr-review/projects.json`. It removes nothing, and fails on a `settings.yml` or `pr-review.config.yml` that `new` refuses; `doctor` does not read `settings.yml`. 0.12.1 refused keys that earlier builds had written.
4. **Text**: run every command, flag, and setting the changelog names. The changelog, `--help`, and `docs/reference.md` say what happens, no more and no less.
5. **Each changelog entry**: use it once on `new`.

## Full

Run the smoke checks first. Then take each changelog entry through every line below that can apply to it. Past releases had their bugs here:

- **The second step**: reload, go Back, push a commit, change the PR's base, generate again, edit a draft and then submit. Check what was saved, not only what shows.
- **Keyboard**: after each click, link, and switch of view, the focus and the shortcuts (`n`, `]`, `d`, `r`) act on what is on screen, and nothing jumps.
- **Width**: 390, 800, and 1440px, with the chat open and closed.
- **Other settings**: one layer at a time, one point at a time, split diff, hidden comments, files collapsed. A new setting meets each of them.
- **Skins**: GitHub light and dark, olive, and terminal.
- **People**: the PR's author, a reviewer, and someone who can only view.

To see what a push does without one, edit the data copy and reload. For a draft, change `pending[].headSha` in `prs/<n>/state.json`. For a canvas, make a commit in `$qa/clone` with the head's own tree (`git commit-tree`), then give the stored canvas that commit's sha: its folder, the sha in its files, and `index.json`.

Do these once per release:

- **A fresh canvas** of a merged PR with more than 1000 changed lines, by another author, generated from the page. Its share box starts unticked.
- **AI Chat**: one real question on that canvas, one follow-up, and a reload while it answers.
- **When tours changed**: the checks on claude.ai in [`docs/contributing.md`](../../../docs/contributing.md), "The tour's page".
- **When posting changed**: post, edit, and submit a review on the test repository.
- **When the viewer changed**: [`viewer/MANUAL-TESTS.md`](../../../viewer/MANUAL-TESTS.md).

For a large release, offer the user a second pass by an agent of another vendor with this same file. It finds different bugs, and some that are not bugs, so reproduce each one before it goes in the report.

## Before you call it a bug

Reproduce it once more, and try it on `old`. These look like bugs and are not:

- A diff draws when it comes on screen. In a hidden, collapsed, or background file it says "Loading diff…".
- With the Chrome DevTools MCP, `resize_page` resizes every tab, a screenshot of a background tab times out until `select_page` brings it to the front, and `wait_for` can match words in the canvas's own text. Wait for a selector with `evaluate_script`.
- A request from another site to `localhost` fails in headless Chromium before it reaches the server. Check the server's refusal with `curl` and an `Origin` header.

If the DevTools MCP is taken by another session, a plain script with Playwright from this clone works as well.
