# Contributing

In a clone of this tool, use pnpm for the shared lockfile and development checks:

```bash
corepack pnpm --version
corepack pnpm install --frozen-lockfile
corepack pnpm hooks:install
corepack pnpm exec playwright install --with-deps chromium
corepack pnpm verify
corepack pnpm start --repo /path/to/your-project
```

`pnpm start` and `pnpm dev` run this clone's server on port **3011**, with its own `.pr-review-dev/`
folder (gitignored) for `server.json` and the project list, apart from an installed
`pr-review serve` on 3010: the two share nothing, so `pr-review open` keeps opening projects on the
installed one. Open **http://localhost:3011**, or pass `--repo /path/to/your-project` to add and
open that project on this server. `--port` picks another port.

The pre-commit hook runs `pnpm precommit`: lint, formatting, strict type checks, and tests.
Run `pnpm hooks:install` once per clone to enable it. Use `pnpm lint:fix` and `pnpm format` to apply automatic fixes.
CI runs the same checks across parallel verify and browser jobs, with coverage executing the unit tests once.

Run `pnpm verify` before pushing. When changing behavior, test failure and boundary cases and
keep branch coverage at least 95%, which CI enforces. Each Verify job uploads
`coverage-node-<version>` with branch locations and a summary. Local reports are in
`coverage/` after `pnpm coverage`.

The browser specs run at 1440, 1100, and 390px (`playwright.config.ts`). A test that does not depend on
the width runs on `desktop` alone. A test of the canvas or the tour fails when its page ends wider than
its window. The tests of `place.spec.ts` with the tag `@every-browser` also run in Firefox and WebKit,
which scroll in their own ways: in CI always, and locally after
`corepack pnpm exec playwright install firefox webkit`. After a change to `static/js/place.js`, also take the
random walks over the page, which CI leaves out because they take minutes:
`WALK=1 pnpm test:browser place-walk`. A fault that a walk finds gets a short test in `place.spec.ts`. Put the
regression test of a bug found before a release in the spec of its area, not in a
spec named after the release.

Run `pr-review --help` for CLI commands, or `pr-review <command> --help` for one command's flags.
Local data goes in the project's `.pr-review/` directory; keep it out of Git.

## This repository's own skills

`.claude/skills` and `.agents/skills` link to each skill in `skills/`, so `/pr-review-canvas` and the
`/pr-tour` skills work in every clone and worktree, and an edit in `skills/` takes effect here at once.
When you add a skill to `skills/`, link it in both.

Do not run `pr-review install-skill` here: it replaces the links with copies. An installed pr-review
whose skills differ from this clone's reports the links as outdated or modified; leave them, since its
`pr-review upgrade` replaces them with copies too.

## The tour's page

`static/tour/` is the page of a [tour](reference.md#the-tour): plain modules, no bundler. To color code
as the canvas does, `src/tour/page.ts` adds copies of the canvas's `highlight.js`, `lang.js`, and
`syntax.css`, and a `prism.js` with the grammars of the files that tour shows. Keep the page small, since
an agent reads every file before it publishes one. It wears the canvas's GitHub
theme: a color changed in `skin-github.css` changes in `tour.css` too, which `theme.test.js` checks. The specs run it
against a stand-in for the artifact runtime (`src/testing/artifact-runtime.ts`), so after a change to
`live.js` or to the database rules, publish a tour and try on claude.ai, signed in as its owner:

1. An answer is still there after a reload.
2. A question wakes a session that is watching, and its answer shows on the step without a reload.
3. A picture draws, and a micro-world takes clicks.
4. With a session started by `/pr-tour <n>` alone, only that session answers, on its next look. After the
   tour's link is pasted there, it answers at once.
5. Signed in as a Contributor, answers save, and the owner's session sees none of them.

See [Publishing to npm](publishing.md) for release checks and first-publish instructions.
