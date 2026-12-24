# The tour is a Claude artifact that the reader's own session watches

A **tour** is a guided pass over one change that builds the reader's theory of it: landmarks that
explain with pictures, decisions the reader keeps or changes, a quiz, and a plan. The words are in the
"Tour" section of [CONTEXT.md](../../CONTEXT.md). It stands beside the canvas, and neither needs the
other.

Pull request #74 designed the tour and drew it as a page of this tool's local server, with its own AI
Chat, its own state on disk, and its own copy shared as a ZIP in a comment. This record keeps that
design's content (what a landmark, a decision, and a scene are, and how they are written) and changes
where the tour lives: it is a page on claude.ai, an artifact, and the agent it talks to is a Claude
Code session in the reader's clone that watches it.

## Why

The tour is a conversation with an agent that knows the code. The first design built every part of that
by hand: a page, a server for it, an agent run in the background, a store, and a way to pass a tour to
a teammate, some 9,000 lines of page and chat. An artifact brings those: a hosted page, a small
database with access rules, comments that wake a session, dictation, and a Share menu. What is left to
write is the tour.

It also changes who can take one. A tour drawn by the local server could be read only by someone who
runs the server. An artifact opens in a browser, on a phone too.

## How it works

1. `/pr-tour <n>` prepares the change and writes the tour, as before. `pr-review tour build` checks it
   and writes the page: ten fixed files and `tour.json`.
2. The agent publishes the folder with its own artifact tools and declares the database's rules, which
   the CLI prints. The CLI never talks to claude.ai: it has no credentials for it and asks for none.
3. The reader takes the tour in the page. Answers are saved in their own part of the artifact's
   database.
4. A question, or a change the reader wants to talk through, is a document in that same part with the
   status `waiting`. When the session says that it can be woken, the page also sends Claude a comment,
   which claude.ai delivers to it. The session reads the code, writes its answer beside the question, and the
   page draws it.
5. Confirming the plan writes it to the database. The session files it with `pr-review tour finish`,
   which puts a reviewer's change requests in their pending review, and carries out an author's plan
   when they ask for it on the page.

One pull request has one artifact, and so has one branch, whose artifact becomes the pull request's when
one is opened from it. A tour of a later commit is a new version of it, so its address, its sharing, and the
answers on decisions that still stand stay.

## Decisions

**Each reader talks to their own session.** The rules give every reader a private part that nobody
else reads, the artifact's owner included, and the session a reader starts runs as that reader. The
other way, one owner's session answering everyone, would need no setup from a teammate, and would let
anyone who can open the page put words in front of an agent that can read the owner's machine. An
Editor of the artifact still can, by changing the page a reader opens, so a session watching a shared
tour carries out a plan only after its own user says so in the session. A teammate runs `/pr-tour <url>` in their own clone, or takes the tour without a session: everything but
the conversation works.

**The database holds the conversation, and a comment is only the bell.** Comments alone would have
been less code, but a page cannot read them, so an answer could not appear on the step it is about,
nor a restated change as a card to approve. A bell alone is not enough either: it reaches a session
only for a reader who can edit the artifact, in a session that published it or was sent its link, and only while that
session is idle. A comment that no session takes goes to a Claude that claude.ai runs in the cloud, which
answers without the reader's clone or their rules. So the session says whether a comment reaches it, the
page sends none otherwise, and the session also looks on a timer.

**A message is the reader's until the session takes it.** They can edit or remove one that waits. A page's
write to the database goes over any other, and the session's can be refused when the document changed. So the
session takes a message by marking it at the version it read, and the page marks the message it takes back and
then reads which came first. An answer to words the reader took back is refused.

**Two kinds of document leave a reader's private part.** Finishing writes a sign-off everybody sees:
who, when, on which commit, and, for the author alone, what they decided. Only that person can write
it, the owner cannot, so it stands as their own act for as long as the owner and the Editors leave the
rules as they are. Whether they are the author is their word, so the
page names whoever answered as the author beside the answer. A reviewer's answers and everyone's quiz stay
private.

**Everything saved says what it was about.** The database outlives each tour, since a later commit's
tour is a new version of the same artifact. An answer, a note, or a message counts only while the tour
still asks the same thing at that step.

**The page builds the plan.** A reader without a session still gets the prompt or the review
suggestion, to copy. The CLI checks the plan's shape and files it; it does not build it again.

**The page is small, plain modules.** An agent has to read every file it publishes and did not write,
so each kilobyte costs every first publish. Nothing is bundled, code in the diff is not colored, and a
new version sends only the files that changed.

**The page is a tab of the review.** It takes the canvas's GitHub theme, its list beside the content, and
its AI Chat: beside the step in a wide window, over it in a narrower one, a sheet on a phone. A tour is
taken in order, so a narrow window opens the list of steps from a bar that names the current one, where
the canvas has a strip of chips. Everything said to Claude is said in that one chat, one conversation for
each step, and a change it restates is approved there.

**Scenes stay in a frame with no origin.** A scene is generated HTML with scripts. Its frame runs under
`sandbox="allow-scripts"` with a policy of its own that shuts the network, and the page's policy refuses
it any address to go to, so it can reach neither the page, nor the database, nor claude.ai, nor anyone
else. Validation names what the frame would block; it is a lint, and
the frame is the boundary.

**Only the reader's own change is run.** Writing a tour may run the change, for a try-it recipe or to
draw real output. For someone else's change it runs nothing, unless the project sets `tour.tryIt: on`.

**A pull request's tour is for the team, and a person shares it.** An artifact starts private, and
only its owner can share it: no tool an agent has can. So by default the session asks the owner to
share it with their organization, after each new tour or update for as long as it is private, and
`tour.shareWithOrganization: false` is for code that not everyone there may read. Work before a pull
request stays private.

**The link waits for sharing.** A comment that links the tour is posted on the
pull request only once other people can open it, and the comment holds the link and what the tour has,
never the tour. The watching session sees that the owner shared it and posts the link without asking, since
sharing with the organization is what the project's settings ask for.

## Consequences

- The tour's text and the excerpts of the diff behind it are stored on claude.ai, private to whoever
  made the tour until they share it. A project whose code may not be kept there sets
  `tour.enabled: false`, and `prepare` refuses.
- Taking a tour with a conversation needs Claude Code and artifact tools. Codex can write a tour, and
  has nowhere to publish it.
- Answers stop when the session does. The page says whether one is watching, and what to run.
- The local app has no tour page, no tour generation, and no tour chat, and the canvas's own chat stays
  as it was.
- An artifact cannot ask the forge anything, so the page learns that the pull request moved only from a
  watching session.

## Considered options

- **Keep the page local and only share an artifact copy.** Two pages to keep alike, and the copy would
  be the one without the conversation.
- **Draw the tour without fixed code, as a page the model writes each time.** Nothing to maintain, but
  the steps, the saved answers, the keyboard, and the rules would be different and untested each time.
- **Let the page ask Claude itself** (`sample`). It answers at once with no session, but knows only what
  the page tells it: the tour, and none of the code.
