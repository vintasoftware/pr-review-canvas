# Code Review Standard

Review for structural simplicity, correctness, security, and real-user craft — not just "it works". Cite `file:line`, the concrete failure mode or cost, verified callers, a concrete remedy, and a 0–100 confidence score (drop anything under 80). Skip pre-existing issues outside the reviewed scope, lint/type issues, style nits, and unreachable hypotheticals. Put genuinely undecided product or scope trade-offs under **Questions for the human** rather than guessing.

## 1. Delete complexity, avoid speculative machinery

- **Simplify first**: Look for the design that deletes modes, wrappers, pass-through plumbing, and duplicated state rather than rearranging them. Derive state instead of storing redundant counters or flags; delete retracted items instead of tombstoning; prefer CSS or native primitives (`FormData`, `:has()`, `HttpOnly` cookies) over JS mirrors and cross-tab sync.
- **No speculative edge-case machinery**: Do not add extra persisted IDs, fallback parsers, or per-load network probes for rare cases no caller needs. Prefer simple rules, explicit recovery actions, and documented limits.
- **One rule, one place**: Share canonical logic across the local server, `viewer/`, CLI, and dialogs (`diff-identity.js`, `sign-off-guards.ts`, `self-review.ts`, `composerBody`, `switchView`). Never duplicate a rule in two places and rely on a test to keep them equal.

## 2. Correctness, state, and async discipline

- **Exact identity**: Never match files, drafts, or tours by sanitized keys (`a-b.ts` vs `a_b.ts` collide), unkeyed places, or `JSON.stringify` key order. Carry full identity (`path`, `status`, `oldPath`, `blobIds`, `headSha`, review/branch ownership).
- **Fail fast on invalid config or unreadable state**: Invalid YAML, unknown keys in `pr-review.config.yml`, corrupt indexes, or failed remote reads must stop with an explicit error — never silently fall back to defaults (which can turn sharing or chat back on or overwrite remote state). Keep `doctor`, `upgrade`, and `install-skill` runnable on broken config.
- **Files pr-review writes open in every version**: An older, newer, or development version may have written `settings.yml` last. Skip the keys and values this version does not know, with a warning; keep sharing off when a skipped one may have asked for that; and write only what the reader changed.
- **No stale snapshots or half-applied writes**: Before mutating remote state (e.g., resolving a canvas point), re-read the author's own comment (`cache: 'no-store'`), merge only newer decisions onto current live state, and abort before local writes on read failure. Never persist a state change before its async action succeeds; await in-flight cancels before draining queued work; check DOM connectedness before deferred popups.
- **Walk the second pass**: Verify re-runs, updates on a new commit, view/agent switches, and immediate reloads after deletes. Bump on-disk cache format markers (`derived/meta.json`) when stored fields change, and inspect every reader whenever a status or flag widens. Keep HTTP 404 classification scoped to the exact resource (`pulls/:n` vs file/commit/diff).

## 3. Security, privacy, and trust boundaries

- **Untrusted input boundaries**: Validate once at the boundary (strict Zod schemas, `safeJoin` + `realpath`, byte/entry caps, no `node:` imports in `viewer/`) and trust typed data inside. Never quote untrusted file contents in errors.
- **Safe rendering and posting**: Apply `withoutCommands` (leading space on `/` lines) to author/agent text on _every_ posting surface (comment boxes, sign-off summaries, chat proposals) without altering human-typed commands. Restrict `view comment` links to the forge host; strip `<a>`/Mermaid `click`; parse Markdown in an inert document so external images never auto-fetch; match full code spans before linkifying `path:line`.
- **Auth and storage**: Keep refresh tokens in `HttpOnly; SameSite=Strict` cookies and private draft text out of `localStorage`. Scope token revocation to the current token. Restrict point resolution (self-review) and PR `Settled-decision` lines to the PR author; accept shared canvases only from the PR author or a repository member/collaborator, and edit only the caller's own canvas comment. Send `gh`/`glab` GraphQL and REST write payloads over `stdin`, never argv.

## 4. UI/UX, accessibility, copy, and docs

- **Keep keyboard, focus, and scroll aligned**: Clicks, canvas/rail links, view switches, and `Back`/`Forward` (`popstate`) must sync keyboard focus and shortcut targets to what is on screen. Redraws and streaming must not lose scroll position, active input, cursor, or open edits. Open popovers own `Escape`.
- **Skins and viewports**: Verify GitHub (light and dark), Olive, and Terminal skins (`[ command ]` vs icons, `pre code` CSS specificity, dark-mode frames) and narrow/touch screens (`hover: none`, tap targets, zero horizontal overflow).
- **Honest, terse copy**: Use the project's terms from `CONTEXT.md` (`canvas`, `layer`, `attention point`, `tour`; `ready`/`shared` in UI, `publish` only for the CLI; `PR` on GitHub, `MR` on GitLab). Keep buttons to 1–2 words. Error messages and hints must surface the real upstream reason and point to an action that actually fixes it. Keep comments short and active-voice, stating _why_ rather than restating code.
- **Text matches code**: Docs, CLI `--help`, comments, and `CHANGELOG.md` must claim no more and no less than the code checks. Never edit merged ADRs in `docs/adr/`; record reversals in current docs and the PR description.

## 5. Tests and verification

- **Test real seams**: Derive fake refs, auth cookies, and configs from production helpers (`GITHUB_HOST.remoteHeadRef`, `handleAuth`, real `git`, real config files). Reject fakes that return hardcoded rule answers from a side table.
- **Cover failures, roles, and two transitions**: Confirm regression tests fail before the fix, exercise the recovery action named in error hints, test restricted roles (`Contributor`, `Viewer`), and test two consecutive transitions for carry-over, migration, or update rules.
- **No flakes or hidden regressions**: Isolate `page.clock`, `addInitScript`, touch contexts, and pointer position across worker-shared browser tests. Keep branch coverage >= 96%, avoid hot-path I/O regressions on page load or per-item clicks, keep CI job names aligned with the `main` branch ruleset, and update `viewer/MANUAL-TESTS.md` for live GitHub/Cloudflare checks.

## Pass two and later

Report blockers only. For every new blocker, state whether it is a regression from the fix or a concrete miss from the previous pass. Drop findings equivalent to settled decisions unless new evidence changes the answer. After any rule change, re-verify that fakes derive answers from real inputs, fixtures describe reachable states, and docs, names, and UI copy match the new rule.

## Approval bar

Approve only when there is no verified correctness or security bug, no duplicated rule or missed simplification, no stale-state or second-pass regression, no text claiming more than the code does, and no brittle or answer-carrying test.
