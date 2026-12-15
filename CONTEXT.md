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

**Coverage dot**:
A small dot at the right of an added line's code that says whether the project's tests ran that line: half-filled amber for partly covered, empty red for not covered, and, when the reader asks for them, filled green for covered. `publish` reads it from the coverage reports the project already made, and never runs the tests. A line the reports do not count, such as a comment or a blank line, has no dot, unless it continues a statement they count, and a file changed after the tests ran has none either.
_Avoid_: Review progress, test status, CI result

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
A canvas whose diff the head's diff no longer matches: of another commit of the pull request, or of the head itself diffed from a merge base the pull request no longer has, as after it moved to another base branch. It is shown with its own diff and a bar saying so. Review marks made on it stay with it and never count for a later canvas, a canvas generated again for the same commit on the new base included.
_Avoid_: Stale review, expired canvas

**Review checkout**:
A copy of the repository at the reviewed commit, kept apart from the reader's own checkout, which the AI chat reads code from. It follows the commit being chatted about, and is removed once nobody has chatted about that review for a while; it comes back on the next chat turn. A review of uncommitted work has none: the chat reads the reader's own checkout, because that is the work under review.
_Avoid_: PR checkout, reader's checkout, working tree, materialized head

**Illustrative sample**:
An attributed walkthrough of selected changes from a public pull request, with editorial layer groupings and scripted chat examples. It demonstrates concepts without claiming to be a complete generated canvas.
_Avoid_: Live review, live AI chat
