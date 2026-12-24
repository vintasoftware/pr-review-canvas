---
name: pr-tour-apply
description: Carry out the plan a finished tour settled on. Use when the user runs `/pr-tour-apply <pr-number>`, `/pr-tour-apply branch`, or `/pr-tour-apply uncommitted`, or when the reader of a tour asks for its changes from the page.
---

# pr-tour-apply

A finished tour leaves one prompt behind: what the change is for, what a later change must respect,
the decisions the author kept, and the changes they approved, in their words. The author confirmed it,
so carry it out as it stands: a kept decision stays, and an approved change is made as restated.

## 1. Read the plan

```bash
pr-review tour plan --pr <n>        # or --branch, --uncommitted, --base <ref> --head <ref>
```

`status: "finished"` gives `planPath`; read that file in full. `"unfinished"` means the author has not
confirmed a plan that was filed in this clone: give the user the tour's address (`page.url`), or say that
`/pr-tour` makes one when `page` is null, and stop. `outdated: true` means the change has new commits since
the plan: say which, and whether they already carry it out, and go on only if the user wants the plan on
top of them.

## 2. Be on the change

The working tree must contain `headSha` (`git merge-base --is-ancestor <headSha> HEAD`) and have no
edits of the user's own in the files the plan names. A plan of uncommitted work is another case: its
`headSha` is a snapshot on no branch, the user's edits are the change, and `outdated: false` says that the
working tree is still what the tour shows. When a check fails, say what you found and which
branch the pull request is on, and stop: switching branches and setting work aside are the user's.

## 3. Make the changes

One by one, in order: what changes, where, and what stays the same. Stay inside "where"; when the code
forces you out of it, say so. "Stays the same" is a constraint: run the tests that guard it before and
after. The reader's notes are context, and change nothing by themselves.

## 4. Run the checks

Run the project's checks as its tour guide names them (`docs/pr-tour.md`, "The agent may run"), or the
plain ones from its scripts when there is no guide. Fix what you broke; report what already failed.
Anything the guide does not name is asked first.

## 5. Report

Say what changed, file by file, and what the checks said. Offer to commit. Once a new commit is on the
review, `/pr-tour` updates the tour in place: the answers stay on the decisions that still stand, so
only what changed is asked again.
