---
name: pr-tour
description: Tour a GitHub pull request, a GitLab merge request, this clone's work before a pull request exists, or two refs, as a Claude artifact the reader takes and talks to. Use when the user runs `/pr-tour <pr-number>`, `/pr-tour branch`, `/pr-tour uncommitted`, `/pr-tour --base <ref> --head <ref>`, or `/pr-tour <artifact-url>`, asks for a tour of a change, or wants to go on with a tour that is already an artifact.
---

# pr-tour

A tour is a guided pass over one change that builds the reader's theory of it: landmarks with
pictures, decisions to keep or change, a short quiz, and a plan. It is an artifact on claude.ai. The
`pr-review` CLI prepares, checks, and builds its page; you write the tour, publish the page, and then
**watch** it: answer what the reader asks there, in this session, from this clone.

Run every `pr-review` command from the repository root. Each prints one JSON line last on stdout; an
`{ "error": … }` line means it failed: report its message and hint as they are and stop.

## Which way in

- **An artifact's address**: the tour exists. Read [watch.md](watch.md) and do as it says.
- **A pull request number, `branch`, `uncommitted`, or two refs**: go to step 1. For "tour my work",
  ask whether uncommitted edits are in it.

You need tools that publish an artifact from files and read and write its database: the
`claude-artifacts` MCP server, or Claude Code's own artifact tools. Look for them first. Without
them, do steps 1 to 4, then give the user `pageDir` and say that the tour needs those tools to be
taken with saved answers and a session to talk to.

## 1. Prepare

```bash
pr-review tour prepare --pr <n>          # or --branch, --uncommitted, --base <ref> --head <ref>
```

`--force` writes the tour again from a blank page. Add it only when the user passes it.

- `error` saying that tours are off: the project chose that. Tell the user what it says about where the
  page is stored, and leave `pr-review.config.yml` as it is unless they say the project now allows it.
- `status: "exists"`: this commit has a tour. When `page.headSha` is this `headSha`, it is published: read
  [watch.md](watch.md) and watch it. Otherwise go to step 4.
- `guide: null`: the project has no tour guide. Offer `/pr-tour-setup`, once, and go on without it
  unless the user takes the offer; a tour without a guide has no try-it recipes.
- `basis`: this tour updates the one of an earlier commit. The prompt says what carries.
- `page`: the artifact this review's tour already has. You will update it in place, so the reader's
  answers stay.

Tell the user what is being toured, its `blastRadius`, and, for local work, the `local` base and
branch.

## 2. Write the tour

Hand this step to a subagent when your host has them, on the model `models` names under your agent id
(yours when it names none; a more capable one when the diff touches authentication, access policy, or
protected health information; the user's choice over all). Generation reads the whole diff, and this
session has to stay light to watch for hours. Give the subagent `tourDir`, `promptPath`,
`sceneGuidePath`, and this section.

Read `promptPath` in full: it is the spec, with the change, the budget, the caps, and the schema. Read
`sceneGuidePath` in full before you draw. Then look at the gallery beside it: read
`gallery/README.md`, run `pr-review tour gallery <slug> …` for the entries nearest the pictures you
plan, and look at the pictures it prints.

Write `<tourDir>/tour-model.json` and the scene files under `scenesDir` with your file-writing tool.

## 3. Check and look

```bash
pr-review tour validate <tourDir>/tour-model.json --tour <tourDir> --human
pr-review tour preview <tourDir>
```

Validate prints `ok: …`, or `CODE message` a line; fix what each names and run it again. Preview
screenshots every landmark on a desktop and a phone, each picture alone at both widths, and each
decision and question. Look at every one, and fix what reads badly: text that collides, a picture that
says nothing at rest or is too small to read, a phone picture that lost its meaning.
`--landmark <id>` retakes one. Done when validate says ok and you have looked at every picture as it
is now.

## 4. Build and publish

```bash
pr-review tour build <tourDir> --agent <your agent id> --harness <claude-code|codex|other> --model <the model that wrote it>
```

It answers `title`, `files` (each `as` and `path`, and whether it `changed`), `capabilities`, and
`page`. `CANVAS_STALE` means the change moved while you worked: tell the user and prepare again.

A linked worktree keeps its tours in the main checkout, which this session may not have been given. When
the publish tool refuses the files for that, ask the user to add the folder of `pageDir` with `/add-dir`,
and leave the files where they are.

- **No `page`**: say first that the page, with excerpts of the diff, will be stored on claude.ai, private to
  the user. When the repository holds health information, or its docs say that code may not leave the
  company, ask before you go on. Read the files you did not write, as publishing asks of you; the page is small on
  purpose. Publish all of `files` with the `title` and the icon `map`. Then declare `capabilities`
  exactly as printed: they carry the rules that keep each reader's answers their own.
- **A `page`**: publish the files that `changed`, to that artifact, over its live version, keeping its
  sharing as it is. When `capabilities` differ from what it declares, declare them first, and keep every
  rule it has: claude.ai refuses a declaration that leaves one out.

Then record it, with `--shared` only when the artifact's read value says other people can open it:

```bash
pr-review tour link <tourDir> --url <the artifact's url> [--shared]
```

Write the file of `tourDoc` to the artifact's database at its `path`. `comment.status` says what the
pull request got: `posted` is a comment linking the tour; `private` means nothing was posted, because
the link would open for nobody else yet; `off` and `local` post nothing.

## 5. Hand over, and watch

Give the user the address, who can open it, how many landmarks, decisions, and questions there are, and any
decision whose `recommended` side is `change`.

An artifact starts private, and only its owner can share it, from its Share menu: **Contributor** lets a
person save their answers; **Editor** also lets their questions wake their own session, and lets them
change the page for everyone. When `link` answered `shareWithOrganization: true` and you made a new
artifact, ask the user to share it with their organization as **Contributor**, so the team can take it.
Where the repository holds health information, say that you left the tour private instead of asking.
Once the read value says that others can open it, run `tour link … --shared` again, which puts the link
on the pull request.

Then read [watch.md](watch.md) and start watching, without being asked.
