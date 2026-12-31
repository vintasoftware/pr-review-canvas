# PR Review Canvas

PR Review Canvas helps authors explain a pull request and reviewers examine its changes by intent.

## Language

**Canvas**:
A guided review of one change set of a pull request, combining semantic layers, source diffs, and review notes. It is generated for a particular commit, and keeps applying to any later commit whose diff is identical.
_Avoid_: Hosted review, automated approval

**Semantic layer**:
A group of related changes that explains one behavior, concern, or decision, even when those changes span files. Different parts of one file can belong to different layers.
_Avoid_: Directory, commit, stacked PR

**Chunk**:
A contiguous section of a file’s diff, including its changed lines and surrounding context. Each chunk belongs to exactly one semantic layer in a canvas.

**Fold**:
A collapsed range of a diff that a reviewer can expand to inspect. Folding a change does not mean it has been reviewed.
_Avoid_: Excluded code, deleted context

**Background**:
The topics a change builds on that a reader new to the project or its stack may not know: project
concepts, languages, frameworks, libraries, and tools. Each has a short explanation, how the change
uses it, and at times a link to official documentation. It helps a reader start studying a topic;
it asks nothing of them.
_Avoid_: Tutorial, attention point, finding

**Attention point**:
A concern anchored to changed code that asks the reviewer to decide, check, or take note.
_Avoid_: Proven bug, automatic finding

**Level**:
What an attention point asks of the reader: decide, check, or take note (fyi). It says what to do, not how bad something is.
_Avoid_: Severity, priority

**Impact**:
What a wrong call on a decide point would cost: critical, high, or low. Only decide points have one.
_Avoid_: Severity

**Missing-test point**:
An attention point generated from a behavior with no test. It belongs to the reviewer unless the
writer assigns it to the author, and counts alongside explicitly written attention points.
A carried entry keeps its published title and audience; its anchor follows the carried code.

**Audience**:
Who an attention point is for. An author point asks something the author can answer alone; a reviewer point needs someone else's judgment.
_Avoid_: Severity, priority

**Self-review**:
The author's pass over their own canvas before asking for review, resolving the attention points they can answer.
_Avoid_: Self-approval, pre-review

**Resolved point**:
An attention point the author answered with a reason saved in the canvas. The author may resolve any point, a reviewer point too when it does not apply. It leaves the open-point list and starts hidden for every reader, who can show it in place, collapsed with its reason. The resolution follows the pull request to every later canvas while the point comes back with the same kind, path, and title; the generator reopens it under a new title only when the reason no longer holds.
_Avoid_: Dismissed, approved, closed

**Settled decision**:
A question about the change that the author answered before the canvas existed, recorded as a `Settled-decision` line, with the question and then the answer, in the message of the commit that carries the answer. The canvas shows it as a resolved point titled by the question, with the author's answer as its reason, instead of asking it again.
_Avoid_: Waiver, accepted finding

**Dismissal**:
A reader's personal mark that takes an attention point off their own open list; on their page the point stays in place, collapsed. Anyone may dismiss, the author too. It does not answer the point for other readers or complete the author's self-review.
_Avoid_: Resolution, approval

**Review progress**:
The reviewer's record of which changes they have examined, kept against the canvas they examined them on rather than against a commit. Progress survives every later commit that canvas keeps applying to.
_Avoid_: Test coverage, approval

**Pending review**:
A review the reviewer is still writing: comments anchored to lines, seen by nobody else, until one
submission sends them together with a verdict. Discarding it withdraws nothing, because nothing was
ever sent. The local app keeps it in the review state, and adds it to the reviewer's pending review on
GitHub, when there is one, as it submits; the viewer keeps it as that review on GitHub.
_Avoid_: Draft pull request, unsaved comment, queued request

**Local review app**:
The review interface and saved review state on the reviewer's machine. GitHub operations and AI requests still communicate with their respective services.
_Avoid_: Offline AI, code never leaves the machine

**Carried-over canvas**:
A canvas generated for an earlier commit of the pull request, shown as current because the head's diff is identical to the one the canvas was generated from and its commit messages settle the same decisions.
_Avoid_: Merge-tolerant canvas, approximately matching canvas

**Incremental canvas**:
A canvas generated for a new commit of a pull request that already had one, built by updating that earlier canvas rather than by starting from a blank page.
_Avoid_: Partial canvas, diff of canvases

**Basis canvas**:
The earlier canvas an incremental canvas is built from: the newest one generated for a commit the head was built on. A canvas from a line of work the head no longer contains is never a basis.
_Avoid_: Parent canvas, carried-over canvas

**Carried**:
Content of the basis canvas reused as it stands, because the head's diff leaves the code it is anchored to untouched. An attention point whose own lines are unchanged is carried even when they moved; only its line numbers follow them. A point the generator wrote is carried only when every file its body links to is untouched too.
_Avoid_: Cached, approved, still valid

**Re-judged**:
Content of the basis canvas that the head's diff touched, or a point the generator wrote whose body links to a file the head touched. The generator decides it anew. It may come back the same, changed, or not at all.
_Avoid_: Invalidated, rejected, expired

**Outdated canvas**:
A canvas whose diff the head's diff no longer matches: of another commit of the pull request, or of the head itself diffed from a merge base the pull request no longer has, as after it moved to another base branch. It is shown with its own diff and a bar saying so. Review marks made on it follow onto a later canvas where that one shows the same code, but never onto a canvas generated again for the same commit on the new base.
_Avoid_: Stale review, expired canvas

**Review checkout**:
A copy of the repository at the reviewed commit, kept apart from the reader's own checkout, which the AI chat reads code from. It follows the commit being chatted about, and is removed once nobody has chatted about that review for a while; it comes back on the next chat turn. A review of uncommitted work has none: the chat reads the reader's own checkout, because that is the work under review.
_Avoid_: PR checkout, reader's checkout, working tree, materialized head

**Illustrative sample**:
An attributed walkthrough of selected changes from a public pull request, with editorial layer groupings and scripted chat examples. It demonstrates concepts without claiming to be a complete generated canvas.
_Avoid_: Live review, live AI chat

## Tour

**Tour**:
A guided pass over one change that builds the reader's theory of it: landmarks that explain, decisions the reader keeps or changes, a quiz, and a plan. It is written once per head commit and published as an artifact, so the author and every reviewer take the same tour; it stands beside the canvas, and either can be used without the other.
_Avoid_: Self-review, Walkthrough, Deck, Onboarding

**Background** (of a tour):
The terms of the project and its field that a tour uses, each with a short explanation, in the overview. It lets the tour use them without stopping to define them. The first landmark's stage has the same name: that one is the world before the change.

**Landmark**:
One idea of a tour, told in order: first the world before the change and why the change matters, then what the change means to the world, then why each part is the way it is, last what a later change must respect. The code behind a landmark is available but never required.
_Avoid_: Beat, Semantic layer, Slide, File

**Scene**:
A picture, drawn for this change, of what a landmark says. It comes right under the landmark's lead, wider than the prose, and carries the landmark's idea.
_Avoid_: Screenshot, Illustration

**Technique**:
The kind of picture a scene draws for its idea, named on the scene: a sequence, a lineage map, a scenario matrix, a code-map. A tour draws no technique more than twice.
_Avoid_: Template, Chart type, Style

**Change grammar**:
How every scene draws change: added in green, changed in amber, removed in red and struck through, unchanged context in gray, and one hero emphasized.
_Avoid_: Legend, Color scheme, Diff colors

**Gallery**:
Real pull requests from open-source projects, each drawn with one technique at its best, shipped with the tool for a generator to look at before it draws.
_Avoid_: Examples, Templates, Showcase

**Micro-world**:
A landmark the reader plays with: inputs of the changed behavior go in, outcomes come out. A tour has up to two, only where the change has behavior worth playing with, and one may stand in for its landmark's scene.
_Avoid_: Demo, Sandbox, Playground

**Decision**:
A choice the change makes that a reasonable engineer could make another way, anchored on a landmark. The reader keeps it, takes the tour's alternative, or asks for something else, which starts a grilling. It is not the canvas's design choice, an attention point (stored with kind `decision`) that marks a choice for the reviewer to judge; a tour decision is one the reader picks.
_Avoid_: Attention point, Card, Design choice, Finding, Issue

**Pokayoke**:
A structure in the change that makes a class of mistake impossible, or a place where the change lacks one. A decision category.
_Avoid_: Validation, Guardrail, Defensive code

**Watching**:
What a reader's own Claude Code session does with a tour: it answers what they ask on the page from the code in their clone. Each reader's messages reach their session alone.
_Avoid_: Polling, Listening, Hosting

**Grilling**:
The session's questions after the reader asks for something else, asked until it can restate the change or the reader says that is enough.
_Avoid_: Chat, Interview, Clarification

**Restatement**:
The agent's own words for a requested change: what changes, where, and what stays the same. The reader approves, edits, or rejects it, and only an approved restatement enters the plan.
_Avoid_: Summary, Transcript, Spec

**Plan**:
What a finished tour settles: the decisions kept, the changes approved, and the reader's notes, confirmed by the reader on the page. In author mode it is a prompt that needs no further review before an agent carries it out; in reviewer mode it is a review suggestion.
_Avoid_: Fix list, Task list

**Sign-off** (of a tour):
What finishing shows everyone the tour is shared with: who finished, when, on which commit, and, in author mode, what they decided. Only its own reader can write it.
_Avoid_: Approval, Verdict

**Quiz**:
A few plain questions after the decisions that check the reader read the landmarks: what users would notice, and which decisions were made and why. A wrong answer reopens the landmark, and the result stays with the reader.
_Avoid_: Test, Score, Assessment

**Try-it**:
A recipe, verified when the tour was written, for experiencing the real change: how to run it, which synthetic data to use, and what to look at.
_Avoid_: Screenshot, Demo, Smoke test

**Guide**:
The project's committed notes for tours: how to run the app, how to make synthetic test data, which non-functional requirements matter, where specs and designs live, and what the agent may run. Written in setup and edited as the reader steers the skills.
_Avoid_: Config, Rulebook, Runbook

**State landmark**:
The landmark a tour gives a change to a schema, a migration, or the shape of stored data: the shape before and after, what happens to existing rows, and how it is undone. Never cut by the budget.
_Avoid_: Migration landmark, Database landmark

**Blast radius**:
What a change touches among the areas the project marks as high risk, shown at the top of the tour. It raises the tour's budget and tells a team whether the tour is required.
_Avoid_: Risk score, Severity

**Not toured**:
What a tour's budget left out, listed at the end with a link to the code.
_Avoid_: Excluded, Skipped, Fold

**Author mode**:
Taking the tour as the one who settles the change: the decisions are shown to every reader, and the plan is a prompt that carries them out. The overview starts there for someone who made the tour of their own change.
_Avoid_: Self-review, Owner mode

**Reviewer mode**:
Taking the tour as one who judges the change: each decision shows the author's answer, the reader picks for themselves in private, and their change requests go to their pending review.
_Avoid_: Read-only mode, Guest mode
