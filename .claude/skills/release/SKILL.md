---
name: release
description: Release this project - changelog and version, QA of the packed build, release PR, tag, and the check of what npm serves. Use when asked to prepare, test, or publish a release, or for the e2e or QA pass before one.
---

# Release

[`docs/publishing.md`](../../../docs/publishing.md) holds the mechanics of the version, the tag, and the workflow. This skill holds the order, the QA, and the two stops, where you report and wait for the user.

## 1. Scope

```bash
git fetch origin main --tags
last=$(git describe --tags --match 'v[0-9]*' --abbrev=0 origin/main)
git log --first-parent --oneline "$last"..origin/main
git diff --stat "$last"..origin/main -- skills prompts tour-kit src/prompt-tokens.ts src/project-config.ts src/contract/settings.ts
```

On a release branch from `origin/main`:

- **Changelog**: read each merged PR, not its title alone. Each has an entry under `## Unreleased`, or goes on a list of what you left out and why.
- **Upgrade steps**, from the second command. A changed skill needs `pr-review upgrade` in each project, since `doctor` calls the old copy outdated. A changed prompt or token needs a merge in a project with its own template. A new config key stops teammates on the last version. With none of these, restarting `serve` is enough.
- **Version**: minor for a feature or a changed skill, patch for fixes alone.

Commit the version, the changelog, and the stamped tokens on the branch, so QA tests the package and the upgrade steps as they will ship. Open no PR yet.

This step is done when every merged PR is in the changelog or on the left-out list.

## 2. QA, then stop

Pick the depth from the scope:

| Depth     | When                                                                                       | Time         |
| --------- | ------------------------------------------------------------------------------------------ | ------------ |
| **Full**  | The page's behavior, stored data, the server, a setting, the CLI, or a new surface changed | up to 1 hour |
| **Smoke** | Only text, docs, pictures, or a contained fix changed                                      | 10 minutes   |

Follow [`QA.md`](QA.md). Then report:

- each finding: how bad it is, whether the last version has it too, the steps, and the evidence
- what you did not run, and why
- the left-out list and the version you propose

**Stop.** The user picks what to fix before the release and what becomes an issue.

Fix the picked findings in one PR of their own. Each fix has one regression test, in the spec or unit test of its area. After it merges, rebase the release branch and run the parts of QA that the fixes touch.

## 3. Release PR, then stop

Open the PR. Its description says what QA ran, at which depth, and what it found. Wait for CI. For a feature release, offer a video with `release-demo-video` here, so it is ready for the announcement.

**Stop.** Name the version and the commit, and ask for the merge and the tag. The tag publishes to npm, and a published version cannot be taken back or used again.

## 4. Publish and check

1. Merge, tag, and watch the workflow, as `docs/publishing.md` says.
2. Wait until `npm view` returns the version. Anything that tells people about the release waits for this.
3. The GitHub release lists every merged PR. Take out the lines of those the changelog leaves out, with `gh release edit`.
4. Run the smoke checks again, with the published package as `new` and the version before it as `old`.
5. Offer what usually follows: upgrading the user's own installation, and an announcement, with the video if there is one.
