# Drawing scenes and micro-worlds

A scene is the picture at the heart of a landmark. It sits right under the title and the lead, wider
than the prose (up to 850 px on a desktop), and the reader looks at it before reading anything
else. So the scene carries the idea, and the prose under it explains what the picture cannot: the
why, the history, the cost. A reader who only looked at the pictures should still come away with
the shape of the change.

A scene is HTML laid out by the kit below, and it may bring its own styles, SVG, canvas, and
scripts to draw, chart, or animate what markup alone cannot. You have the full range of a browser
inside a sandbox, but the best picture is usually the plainest one that shows the idea: be exact
with the facts and sparing with the ink.

A micro-world is a scene the reader drives: a faithful model of the changed behavior with a few
controls in front of it. See [Micro-worlds](#micro-worlds).

## Which picture

Pick the most concrete picture that shows the idea, in this order:

1. **The thing itself, as the reader meets it.** A simplified version of the real screen, the
   terminal and what it prints, the config file, the markup the browser builds, the JSON a caller
   gets back, with the change marked on it. A reader recognizes it at once and learns nothing new
   to read it. When the change is about what a user or a caller sees, this is the picture. A
   visual change (a color, a spacing, an icon, a button) is drawn as the UI itself, before and
   after, in its real colors and shapes; a table or a legend that names the colors in words is a
   diagram of it, and the reader has to imagine what the picture could have shown.
2. **A micro-world**, when the behavior turns on a few inputs and the reader learns it best by
   trying them: the same real-looking output, driven by controls.
3. **A diagram**, only when neither of those can show a detail that truly matters to understanding
   the change or deciding on it: an order of events, a structure nobody sees on a screen, code
   moving between modules. A diagram for its own sake costs the reader time and teaches less than
   the real thing would.

A tour is about understanding the change and deciding what matters, not about covering every case.
A picture that tries to show every branch, every caller, and every gap shows none of them well.

## How to draw one

1. **Name the idea** of the landmark in one sentence. The picture shows that sentence, nothing else.
2. **Ask what kind of idea it is.** Code that moved? Behavior over time? Data changing shape? A
   screen a person sees? A rule with cases? Then pick the technique that fits from the
   [catalog](#the-catalog), and name it on the root: `<div class="scene" data-technique="sequence">`.
   Two scenes of a tour may share a technique; a third may not (validation refuses it), because
   the same picture dealt over and over teaches nothing new. When two fit, take the one this tour
   has used least. A technique not in the catalog is welcome: name it with a slug of your own.
3. **Look at the gallery.** Open the [gallery](#the-gallery) entries closest to your technique and
   look at their PNGs before you write a line. They show the bar: real names, the change grammar,
   one hero, readable sizes, room to breathe.
4. **Draw the end state first.** The picture at rest says the whole thing. Motion, if any, shows
   how the end state comes about, and builds a busy picture up a few parts at a time.
5. **Preview and look.** `pr-review tour preview <tourDir> --picture <landmark id>` draws the picture you
   just wrote, on a desktop and on a phone, before the rest of the tour is there. Look at it and fix what
   reads badly before you draw the next one. Without `--picture` it draws the whole tour, once that is
   valid: look at each landmark page too.

## The change grammar

Every tour draws change the same way, so a reader learns it once:

- **Added** is `good` (green). **Changed** is `warn` (amber). **Removed** is `bad` (red), dashed and
  struck through, so it reads as gone at a glance, and never faded, which only makes it hard to read;
  put removed parts to one side or below what lives, never mixed among them. Where the color alone
  leaves a doubt, a word says it: "new", "deleted". No `+` or `−` marks outside a listing of code.
- **Better and worse** are green and red too: a number that improved is `good`, one that got worse is
  `bad`, and a picture that shows the first shows the second.
- **What runs or moves** is `blue`: the components that render, a request in flight.
- **Unchanged context** is `muted` (gray), and it stays in the picture: the callers that did not
  change, the service next door, the table nobody migrated. A picture of only the changed parts
  says nothing about what they touch.
- **One hero**, at most two: the element the change is really about (the edge it adds, the state
  it removes, the line that moved) gets the class `hero`, a crisp ring around a box or
  along an arrow. If everything is emphasized, nothing is. Never emphasize with `ink`: the
  accent is the tour's purple, the color of what the reader picks, so an `ink` hero reads as a choice.
- **Before and after** are the same picture twice, with the same layout, actors, labels, and
  scale, so the eye goes straight to what differs. Side by side on a desktop; stacked on a phone.
  Name them with `<span class="tag">Before</span>` and `<span class="tag now">After</span>`: the two
  tags are neutral, since red and green say removed and added.

## Diagrams like a textbook

When a diagram is the right picture, draw it the way a good textbook does: a few shapes, short
labels, one thing that stands out, and the explanation in the prose beside it.

- **Few parts.** Three to five boxes and as many arrows is plenty. Leave out every part the idea
  does not need, even a real one.
- **Labels, not sentences.** A box or an arrow carries a name and at most a few words: `retryPolicy`,
  `enqueue`, "429", "one row per tenant". A sentence in a box, a list of caveats under the diagram, or a
  verdict banner is prose in the wrong place: move it to the body, where it reads better.
- **Toy data.** Show one concrete example flowing through: three file cards, one request, the row
  `id 7`. An example makes the rule obvious where an abstract label does not.
- **What belongs together sits together.** A queue is drawn beside the lock that owns it, and a label
  beside its line, so the reader never looks for the other half.
- **Arrows meet their boxes without crossing them.** An arrow ends two or three pixels before the box
  it reaches, and a `hero` arrow about five at both ends: its ring stays clear of the borders, and it
  still looks attached.
- **Reuse a family.** When two landmarks are about the same system, draw them with the same kind of
  picture and the same positions, so the second one costs the reader nothing to read.

A comparison: a respect landmark on where a new webhook event goes can draw a five-column flow
(the senders, the router, two queues, four handlers) with a sentence in most boxes, a dashed detour,
and three warnings under it. Or it can draw three stacked boxes, each a file name, the one line to
write there, and four words on why. The second teaches the same rule in a glance.

## What every scene does

- **Real names and numbers.** The function, the file, the error code, the status, the count, the
  flag, from the diff. `3 drafts → CANVAS_STALE, nothing posted` beats "some drafts may be stale".
  When the diff has no number, take sample data from the change's own tests and fixtures, and mark
  a made-up value as an example ("e.g. 3 pending").
- **At rest, it reads.** Motion is off for reduced motion and in the preview, so the resting state
  states the outcome. An element that starts hidden and only an animation reveals stays hidden:
  style it visible and animate from hidden (`from { opacity: 0 }`), as the kit's `enter` does.
- **It does not repeat the prose.** The title and the lead are right above the picture, so no
  banner restates them. End where the picture ends. A caption is allowed only for what the picture
  cannot show (a unit, a source, "e.g."), in a `small` line, and it never repeats the title.
- **Words in the markup.** Labels, numbers, and verdicts are HTML (or short SVG `<text>` labels), so
  the browser wraps and aligns them. You write a scene before you see it, and the browser's layout
  is what keeps text from colliding; validation refuses a scene whose markup has no words.
- **Room to breathe.** Use the width. A diagram of six nodes laid out across the frame reads at a
  glance; the same six crammed into a column do not. Leave white space between groups; let one
  thing be big. Start a tour with a light picture: the first scene is met before the reader holds
  any of the change, so it shows the few parts the change touches, not every wire.
- **A budget for busy pictures.** At most three columns, about five boxes, and about five wires in
  one picture, labels of a few words, and no word under 0.8 rem, which is 12 px. A picture that needs more is two
  landmarks, or the extra parts go in the prose. A moved function, its callers, and its cache are
  three ideas: draw the one the landmark is about.
- **A phone composition of its own.** On a phone the frame is about 390 px wide, and a diagram
  whose meaning is in its wires loses it when its columns stack and the wires go. Draw the phone
  version on purpose under `@media (max-width: 40rem)`: stack each source above its destination
  with a labeled arrow down, turn a matrix into a compact table, keep before and after as two
  stacked copies of the same small picture, cut to the part that changed so that one screen holds
  both, and drop the nodes the picture's question does not need. Then check its `-phone` preview:
  every relationship the desktop picture shows must still be readable there.
- **A stage that persists**, when the tour returns to the same system: the background landmark
  may draw a map of the part of the system the change touches (its components and how they talk,
  all `muted`, the way it was), and a later landmark, often the respect landmark, draws the same
  map with the change overlaid in the change grammar. Same positions, same names: the reader sees
  the whole change land on the system they already met.
- **Faithful.** A picture that lies teaches the wrong theory. Every arrow is a real call or a real
  message; every state is a real state; every count is a real count or marked as an example.

## Pictures by landmark

- **Background**: the world before the change, for a reader who does not know it. A map of the
  part of the system the change touches, the old behavior a user meets, or the cost of leaving it:
  the bug, the slow path, the complaint. It stays true outside this pull request. What the change does
  away with carries the `Before` tag, or a reader takes it for how things work now.
- **World**: what a user or a caller notices, before and after, drawn where they meet it: the
  screen, the terminal, the response, the config file, the email.
- **Why**: the part the landmark explains, and why it is shaped that way: the sequence it orders,
  the state it adds, the branch it takes, the code it moved, the cases it handles.
- **Respect**: what a later change must keep true: the one place a new case goes, or the
  invariant, drawn where a maintainer would meet it (the file they edit, the list they add to). The
  gaps nothing checks go in the prose or a decision, not in a list under the picture.
- **State**: the stored data before and after, what happens to existing rows, and the way back.

## The catalog

Starting points, grouped by the kind of idea. Combine them, bend them, and invent your own; the
slug in `code` is what goes in `data-technique`. Look at
[Where a person meets it](#where-a-person-meets-it) first: a picture of the real thing beats a
diagram of it whenever it can show the idea.

### Code that moves or changes shape

- `lineage`: a movement map. Functions, classes, or blocks before (left) and after (right),
  connected by arrows labeled **moved**, **renamed**, **extracted**, **merged**, **inlined**; what
  was deleted is struck through. For refactors, extractions, renames.
- `sankey`: an alluvial diagram of code redistributed between modules, ribbon width by symbols or
  lines; one big `utils.py` splitting into three, or three helpers merging into one. Draw the
  ribbons in SVG with cubic curves; label both ends.
- `architecture`: the system diagram with the change overlaid: components and connections added,
  changed, and removed in the change grammar, unchanged neighbours kept as context, one hero
  edge. Three or four lanes that match the reader's mental model (browser, server, worker, store),
  not the folder tree.
- `dependency-matrix`: modules on both axes, and in each cell the count of imports, old and new
  (`40 → 0`); green where the change made it better, red where worse, the rest plain; the layering rule
  the change keeps (or breaks) as a diagonal band. Better than a graph once there are more than about
  eight modules.
- `impact-map`: a call graph around the changed function: its callers on the left, what it calls
  on the right, unchanged code that could be affected in gray, and a count of call
  sites. For "what does this change touch".
- `heatmap`: a treemap of the files the change touches, area by lines changed, color by kind of
  change (mechanical rename, real logic, tests, docs). Shows at a glance where the substance is.
- `storyboard`: the change as three to five steps of intent across files ("introduce the
  interface → move the callers → delete the old path"), a small picture per panel, numbered, left
  to right.
- `options`: the designs that were weighed, side by side, the chosen one ringed, each with its
  reason in a few words. Only options and reasons that somebody wrote down, in the description, a
  review, or the issue, and say where.
- `sweep`: one edit made in many places: the edit once, then every place as a small chip, with the
  place that got something else and the place still on the old way set apart. Search the repository
  for the old way and say what you searched for, since a diff cannot show a place it missed.
- `code-path`: the lines that run for one value, from file to file, in order: three to five snippets
  of a line or two, each with its file and line, the value marked in each. For a value that was
  dropped halfway, or for input followed to the line that now stops it.
- `file`: the caller's code before and after: the call site that must change (`file` with `del`
  and `add` lines), and how many call sites there are.
- `code-map`: the changed function's own listing, a dozen lines, with numbered notes beside it on what
  each part does, or a band beside each region saying what happens when the event the change is about
  lands there (an interrupt, an exception, a timeout, a second click): before on one side, after on
  the other. The reader sees the code and its behavior at once, line by line.
- `tree`: components, files, or keys as an indented tree, before and after, with the ones the change
  reaches lit: which components render, which files moved, which keys a config gained.

### Behavior over time

- `sequence`: actors as columns, messages as arrows down the page, before and after side by side;
  the reordered or new message is the hero. For ordering, protocols, async hand-offs.
- `control-flow`: the code's decisions, loops, early exits, and exception paths as a small
  flowchart, before and after: authorization moved ahead of the write, a retry branch added, a
  `finally` that now always runs.
- `state-machine`: states as nodes, transitions as labeled arrows; the state or transition the
  change adds is the hero, the one it removes is dashed red.
- `cause-chain`: how a bug came about, from what set it off to what the user saw. Each box is a fact
  from the code, a test, or a report, and the chain forks at the link the fix cuts, the old ending
  beside the new one. For a fix that is far from the symptom.
- `nesting`: what runs inside what, as boxes in boxes, with the one thing that the change moves
  across a border. For the order of middleware, and for what a transaction, a retry, or a session
  covers.
- `held`: the real lines, with a bar beside them from where a lock, a connection, or a transaction
  is taken to where it is let go, and the slow line tinted. Does the bar cover the line?
- `timeline`: events on a time axis (the kit's `timeline`, or SVG): retries with backoff, a lock
  held, a token expiring mid-request, a deprecation window. Mark the moment the behavior differs.
- `race`: two or three lanes on one clock, who arrives first, and what the user sees when the
  order flips. Animate the lanes, hold on the outcome.
- `waterfall`: spans on one clock, a row each, before and after: what waits for what, and how long.
  For requests, builds, or queries that ran in a row and now run side by side.
- `marble`: events as dots on a time line, a line for what comes in and one for what comes out, before
  and after. For a debounce, a throttle, a retry, a batch.
- `rollout`: the phases of a deploy as columns, and what runs or exists in each as bars: the old code,
  the new code, the table. The overlap that breaks is the picture. For migrations, and for anything
  released in steps.
- `trace`: an execution trace or flame graph under the same workload, before and after: 101
  queries collapsing into 2, a hot path that disappears, time per stage as stacked bars.
- `live-state`: the actors as cards with their real fields (a status pill, a small key-value
  table), and the values after each step of one run: `cart:session_42 items 0 → 1`. One stage,
  values changing, like a debugger paused at the interesting moment.

### Rules with cases

- `scenario-matrix`: representative inputs as rows, outcomes before and after as columns, the
  cells that differ tinted: `expired token: 500 → 401`, `valid token: 200 → 200`. The most honest
  picture of a behavior change, and often the best world landmark.
- `decision-table`: the rule as a grid of conditions and the branch each combination takes, with the
  combination the change adds or fixes marked. Also the answer for every pair from two lists: what
  each role may do with each resource.
- `checks`: the cases handled or tested (the kit's `checks`), with the one gap open. Use it as the
  picture itself, never as a list appended under another picture.
- `test-flips`: the existing tests whose expectations the change rewrote, each assertion before
  and after (`status` 500 → 401, `calls` 1 → 3). A behavior change in the project's own
  numbers, and the best evidence of what a caller will notice.
- `railroad`: the syntax a parser, a command, or a query accepts, as a track the reader follows from
  left to right, with the new branch as the hero and one line of real input under it.
- `boundary`: where the new behavior stops. Two or three paths side by side under the same input:
  one the change covers, one it charges but does not stop, one it leaves alone, each ending in what
  the reader sees. The edge of a behavior is where readers form the wrong theory, so draw it when
  the prose would need "but not when".

### Data

- `data-flow`: where data comes from, each transformation it goes through, and where it lands,
  before and after: a field now redacted before export, a value normalized at the edge. Draw the
  record itself at each stage, with its real fields.
- `schema`: the tables or types before and after, the field that appears, the one that goes, the
  relation that splits, and what an existing row holds after the migration.
- `rows`: a `table` of rows in and rows out: kept, dropped, changed, flagged, one tone each.
- `index-range`: the same rows in the order each index keeps them, the ones that a query reads
  tinted, with their count. For an index, a keyset page, or a binary search, where there is one
  query before and after.
- `cells`: a row of numbered cells (rows, messages, slots, bytes) with a pointer or a bracket that
  moves. For pages and cursors, queues, buffers, slices, and an index that is off by one.
- `exchange`: a request and its reply as the client sees them: the method, the path, the status, and
  the JSON, with the fields that went struck, the new ones marked, and long parts folded to `{…}`.
- `byte-layout`: an id, a packet, or a header as one bar, each field as wide as its bits, under a real
  value. For formats and wire protocols.
- `unit-chart`: 120 dots, 3 red: how many users, tenants, or records the change touches.

### Where a person meets it

- `screen`: the UI state before and after (a `window` with `skel` lines around what matters): the
  message, the disabled button, the empty state, the toast. A restyle is drawn in the app's own colors
  and sizes, on the app's own page color, dark where the app has a dark theme (`light-dark()`), with a
  `pin` on each change and the old and new value beside the same number (`avatar 40 → 32 px`). A wide
  screen takes the app's narrow layout, so that two fit side by side, and a word the app sets under
  12 px is drawn at 12.
- `focus-order`: the screen in gray, with what it does not show drawn on it or beside it: numbered
  stops in the order of the Tab key, the names read aloud, the zone where a pointer counts. For
  accessibility fixes, where before and after look the same.
- `ui-journey`: screens as small frames connected by the actions between them, before and after:
  five steps becoming three, a new branch for an error.
- `terminal`: the command and what it prints (`term`): a warning against an error, the exit code,
  `--help` with the new flag.
- `log`: the log line before and after: a stack trace against one line that names the row.
- `config`: the file someone edits: the new key, its default, what they may leave out.
- `message`: the email, notification, chat reply, or review comment as the person receives it.

### Quantities and risk

- `bars`: one scale, before and after (latency, bundle size, queries per request, minutes).
- `dumbbell`: many measurements on one scale, a row each: a hollow dot before, a filled one after, and
  the ratio at the end of the row, green where it improved and red where it got worse.
- `meter`: a bar against a limit: a quota, a budget, a timeout; let the bar cross it.
- `chart`: a small line chart or sparkline (SVG `polyline`, points computed by a script): a cache
  warming, memory climbing, error rate after a deploy.
- `risk`: a likelihood-by-impact grid, blast-radius rings (one request, one tenant, every
  tenant), or a one-way door against a two-way door with the rollback path drawn or crossed out.

## The gallery

Real pull requests from open-source projects, each drawn with one technique at its best. They live
beside this guide in `gallery/`: `<slug>.scene.html` or `<slug>.micro.html`, and `README.md`, which
says what each one shows and the craft to copy from it. Before drawing, pick the two to four entries
nearest the pictures you plan, run `pr-review tour gallery <slug> [<slug>…]` (it draws them at the
tour page's width and prints each picture's path), and look at the pictures with the Read tool. Copy
the craft, never the content: your tour draws its own change.

Scenes:

- `architecture`: vite#20916, browser errors forwarded to the dev server: two zones, four boxes, and
  a new lane on the HMR socket beside the unchanged one.
- `lineage`: httpx#1296, three copies of the content handling merged into one `encode_content`.
- `sankey`: pytest#14520, a 702-line `util.py` split into new modules: five ribbons by lines, one
  rewritten.
- `heatmap`: httpx#1808, a renamed and flipped default: one square per changed line, three strips.
- `dependency-matrix`: next.js#82844, shared types moved out of the server: a 3 × 2 grid of import
  counts.
- `impact-map`: vitest#5876, stricter error equality: four callers fanning into the changed function.
- `storyboard`: saleor#17859, a denormalized order count: four panels, one user's count.
- `sequence`: tokio#8371, lock order under an exhausted budget: three lifelines and the queue beside its
  lock, before and after.
- `control-flow`: rails#48600, a non-local return now commits: one decision, before and after.
- `state-machine`: opossum#389, a circuit breaker stuck half-open: three states, the transition that
  frees it.
- `trace`: gitea#33528, 106 queries becoming 6: both runs as ticks on one axis.
- `data-flow`: caddy#4507, trusted proxies for `X-Forwarded-For`: one forged header stopped at the
  gate.
- `schema`: wagtail#8441, page revisions becoming generic revisions: three tables, one row traced.
- `scenario-matrix`: express#4212, invalid status codes now throw: three inputs, before and after.
- `ui-journey`: excalidraw#7647, a new Share button: three clicks to a link before, two after.
- `screen`: mastodon#35584, a restyled quote post: the card before and after, four pins with pixels.
- `code-map`: django#15766, commit callbacks that may fail: nine lines, three notes, two runs.
- `tree`: excalidraw#6560, fewer renders while scrolling: one component tree, lit before, dark after.
- `waterfall`: uv#9280, registry requests side by side: six spans on one clock, before and after.
- `marble`: rxjs#5755, a trailing value that was lost: one source, two outputs.
- `rollout`: mastodon#31963, a table drop moved after the restart: three phases, old code and new.
- `dumbbell`: polars#30569, quantiles without a sort: seven timings, five no slower and two slower.
- `byte-layout`: uuid#681, version 7 ids: 128 bits of v4 above 128 bits of v7.
- `railroad`: cpython#111468, a type comment after `with (…):`: one track, one new branch.
- `options`: vite#23922, listeners that kept memory: the chosen design between the two that lost.
- `sweep`: superset#41502, a deprecated call replaced in 27 places: six files, and the three lines
  it missed.
- `code-path`: axios#6810, an option that never reached its check: three snippets in three places,
  one line in the diff.
- `cause-chain`: laravel#62248, a timeout that left a nested transaction's writes in place: one
  chain that forks at the missing rollback.
- `nesting`: rails#51426, jobs that wait for the commit: one box, and the step that moved out of it.
- `held`: cassandra-java-driver#1957, a callback moved out from under a lock: one bar beside the
  method, before and after.
- `index-range`: airflow#74481, the latest run of one Dag: the same rows in the order of two
  indexes, 2.8 million read or 1.
- `cells`: undici#4643, a byte range that lost its last byte: eleven cells, and a bracket one cell
  too short.
- `exchange`: vllm#22099, an error body that follows OpenAI's: one request, two replies.
- `decision-table`: kubernetes#103704, a right that two roles lose: three roles by four resources.
- `focus-order`: home-assistant/frontend#56002, a tab bar that comes last for the keyboard too: one
  screen, four stops, before and after.

Micro-worlds:

- `trace-player`: p-retry#96, a hook that skips a retry: step through one run, state cards updating.
- `before-after`: date-fns#2616, end-of-month durations: old and new code side by side on one input.
- `race-lab`: swr#1970, two optimistic updates racing: sliders for the timing, the stale value found.
- `state-explorer`: prisma-engines#3391, a closed transaction's error: fire events, see refusals.
- `record-bench`: rails#43945, `normalizes`: edit a record, watch each stage change it.
- `swipe`: vitepress#2797, code blocks that follow the page: one listing, a bar between its two themes.

## Micro-worlds

A micro-world is a small world the reader can fully learn by poking at it: the inputs of the
changed behavior go in, the outcome the code would produce comes out, with the reason in words. A
tour has up to two, only where the change has behavior worth playing with; a micro-world may stand
in for its landmark's scene.

Patterns:

- **A simulator.** The inputs of the changed behavior as controls (a command, a terminal or a
  pipe, a flag; a request, a header, a role), and the code's real branches, transcribed as a small
  script, printing what the code prints: to stdout and stderr, to a response body and a status,
  to a table. A line under it says which branch fired and why. When the rule has few cases, make its
  table the control: the whole rule shows at rest, and a click runs one case.
- **A before/after twin.** The same inputs through the old code and the new code side by side,
  both transcribed from the diff, so the reader finds the input where they differ. Add a "this
  pull request: before | after" switch, the rule itself as a control.
- **A trace player.** One run of the changed code the reader steps, plays, or scrubs through:
  the actors as state cards with real fields that update at each step, the message in flight, and
  the line of code that runs. It opens on a telling step with the outcome already drawn.
- **A race lab.** Sliders for the timing of two or three concurrent events (a click and a
  response, a timeout and a retry, two writers); the timeline redraws and says who wins and what
  the user sees.
- **A state explorer.** The reader fires events at the state machine; a transition the code
  refuses is refused inside the world, with the code's own error where it happens.
- **A record bench.** The reader edits one record (two to four fields) and sees each stage of
  the changed pipeline transform it, with the stage that rejects or changes it marked.
- **A swipe.** Two versions of one screen in the same place, and a bar the reader drags across the
  picture itself to compare them. For a restyle that keeps things in place: colors, weights, icons.
  Where things move, the two halves do not meet at the bar: draw them side by side. It opens with the
  bar in the middle, so that both versions show.
- **A layout switchboard.** Each move of a UI change (a size, a box, a gap, a color) as a switch
  over the same content, beside a fixed picture of before, so the reader sees each move on its own
  and all of them together, and the page reports what changed.

Rules:

- **Faithful.** The model is the code's branches, with the code's names and values, transcribed
  from the diff; a micro-world that lies teaches the wrong theory. Put the model at the top of the
  script, as plain functions, so it reads. A model that looks results up instead of computing them
  says so in its caption ("values from the PR's tests").
- **Every caption computed, every state checked.** Each caption, verdict, and highlight is
  computed from the controls' current state, never written for one state. Before you finish, run
  the model over every combination of the controls (a few lines of script, or by hand for a
  handful) and check each outcome against the code at both commits; a combination the model gets
  wrong is fixed or made unreachable.
- **One object to think with.** Build the world around one thing the reader handles (the request,
  the row, the command line), not a panel of knobs. Two to four controls, each changing something
  the reader can see. Group them in `fieldset`s with a `legend` inside a `controls` row.
- **Errors happen inside the world.** Do not disable an input the code rejects; let the reader
  pick it and show the code's real refusal: the status, the error code, the stderr line.
- **The outcome in words, not only in shapes.** A `term`, a `file`, a `table`, or a `window` shows
  what happens; a `small` line under it says why, quoting the live values. A
  `min-height` on output that grows and shrinks keeps the prose under the picture from jumping.
- **Scales that follow the inputs.** A time axis or a bar scale fits the values the current inputs
  produce, and is recomputed when they change; a label that does not fit its bar goes beside it,
  never clipped inside it.
- **Starts in a telling state.** At rest the micro-world shows what its landmark's lead says: it opens on
  the input where before and after differ (or where the counterfactual bites), with the outcome
  drawn before the reader touches anything, and a caption says what the default shows. When the
  landmark also has a scene, open on a case the scene does not draw. Leave one surprising
  combination to find.
- **Labels say what the model tests.** A verdict names what the model checks ("passes
  validation", not "saved"), and a simulated event names where it is injected ("the connection
  drops after the headers"), not a wider interval it stands for ("while loading").
- **Scripts listen with `addEventListener`.** No handler attributes, no `<form>`; a `button` is
  `type="button"`.

## Techniques beyond the kit

- **Your own CSS** in a `<style>` inside the scene: grids, keyframes, transitions, clip paths.
  Scope your classes with a prefix of your own so they cannot clash with the kit, and take every
  color from the kit's tokens (`var(--good)`, `var(--ink)`, …) so the scene fits both themes.
  Scope element rules too: a rule on every `svg` or `path` also restyles the kit's
  icons, so give your own SVG a class and write the rules under it. Take the kit's sizes: 0.87 rem
  for notes, labels, and code, 1 rem for text, and nothing under 0.8 rem, on a phone too.
- **Inline SVG** for diagrams, ribbons, and charts. Draw it with the kit's
  [parts of a diagram](#the-kit), so it looks like every other tour's. Give it a `viewBox` **824 units
  wide**: that is the room a desktop frame has, so 1 unit is 1 px, and a wider one shrinks every word
  in it. Never let that drawing shrink onto a phone: draw a second one, 366 wide, and the kit shows
  `<svg class="draw wide" viewBox="0 0 824 …">` on a desktop and
  `<svg class="draw tall" viewBox="0 0 366 …">` on a phone. A before and after pair needs no second
  drawing: one plain `<svg class="draw" viewBox="0 0 390 …">` for each side, in a `grid` of two columns
  that stacks on a phone. Colors in SVG go
  through CSS: a tone's class, or `style="fill: var(--good-bg)"`, because a presentation attribute such
  as `fill="var(--good)"` ignores `var()`. A gradient is `url(#id)`; motion without a script is
  `<animate>` and `<animateMotion>`.
- **A script** to build what would be tedious to write: 120 dots, a grid of cells, rows from a
  small data array (put the data at the top, so it reads), chart points computed from numbers,
  ribbons computed from counts.
- **Canvas** for many moving things: particles, a heat map, a queue of a hundred requests. Size it
  with CSS, set its pixel size from `getBoundingClientRect()` times `devicePixelRatio`, and take its
  colors from `scene.color('bad')`.
- **Animation**: CSS keyframes, the Web Animations API (`el.animate(…)`), or
  `requestAnimationFrame` for a simulation. Play once and hold the end state, or loop gently: a
  message travelling an edge, a queue draining, a diagram building up two parts at a time. With
  `scene.reducedMotion`, draw the end state and stop.
- **Emphasis**: `hero` on the one thing the picture is about, and gray for the rest.

## The frame

- **Where to write it.** Write each scene as its own file, `<landmark id>.scene.html`, and a
  micro-world as `<landmark id>.micro.html`, in the scenes directory the prompt names; the build
  reads them into the landmark. Files keep scripts readable: no escaping.
- **The root.** The frame wraps your fragment; start it with
  `<div class="scene" data-technique="…">`, the column the kit lays things out in. A `<style>` and
  a `<script>` may sit inside it. Each scene is its own document in its own frame, so
  `document.querySelector` never reaches another landmark's picture, and two landmarks may reuse the
  same ids and class names.
- **Its size.** The frame is 848 px wide on a desktop, with room for 824 inside its padding, and as
  wide as the screen on a phone, 390 px with room for 366. 1 rem is 15 px on both, so 824 px is about
  55 rem and 366 px about 24. It is as tall as the scene: nothing is shrunk or
  cut off, and a tall scene pushes the prose after it down. Lay out with flex and grid, size
  canvases and SVG by width and `aspect-ratio` or `viewBox`, and let rows wrap. A scene taller than
  about 700 px on a desktop pushes the prose out of sight: prefer wide to tall. A `grid` keeps its
  columns on a phone, and three become cramped: set `--cols-phone` (`style="--cols: 3;
--cols-phone: 1"`) to stack it, or use a `row` that wraps.
- **Narrow by default.** A `window`, a `term`, a `file`, `bars`, a `timeline`, and a `thread` are
  at most 26 to 28 rem wide and centered, about half of a desktop frame, so two sit side by side.
  One that should fill the frame, or a long line of code or output, takes
  `style="max-width: none"`; check it in the preview. A line of code holds about 48 characters in half
  the frame, 100 in all of it, and 42 on a phone.
- **What scripts get.** `window.scene` has `reducedMotion` and `color(name)` (a kit token resolved
  for the current theme, such as `scene.color('good')` → `rgb(17, 99, 41)`).
- **What the frame lacks.** It has no origin, network, storage, eval, or workers; it loads nothing,
  so icons, styles, and scripts are all inline (images as SVG, canvas, or `data:`). A scene takes no
  input: the tour owns clicks, drags, and keys, so a scene is watched, never used. A micro-world
  takes input through its own controls, and only there. Validation refuses `<img>`, `<picture>`,
  `<source>`, frames, `<object>`, `<embed>`, `<link>`, `<meta>`, `<base>`, forms, `<video>`,
  `<audio>`, event handler attributes (write code in a `<script>`), `url()` of anything but `#id`
  or `data:`, `@import`, `javascript:`, `expression()`, links and any `href`, `src`, `srcset`, or
  `action` that is not an `#id` or `data:`, an icon name outside the kit's set, and scripts that
  use `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `RTCPeerConnection`,
  `WebTransport`, `import()`, `importScripts`, workers, `eval`, `Function()`, or storage
  (`localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`); those names are matched in
  the script's code, strings included, so keep them out of captions a script writes. For a scene,
  it refuses inputs, buttons, textareas, and selects too, and a scene with no `data-technique` on
  its root element (a micro-world may name its pattern the same way; it is not counted).
- **Size.** At most 12,000 characters per scene; most need far fewer.
- **If a script throws,** what the markup shows is what the reader sees.
- **No secrets, credentials, or protected health information,** even as sample data.

## The kit

- **Layout**: `scene` (the column everything sits in), `row` (items side by side; `row spread`
  pushes them apart), `col`, `grid` (`style="--cols: 3"`, and `--cols-phone: 1` to stack it on a phone), `stack` (items tight on top of each
  other), `controls` (a micro-world's fieldsets, side by side and wrapping).
- **Things**: `box` (a rounded panel; a `label` inside is its caption; `box ghost` dashed and empty,
  `box solid` filled; it stacks and centers its children, so wrap a sentence that mixes text and
  `code` in one `<span>`, or its pieces stack as separate lines, and give a list or a paragraph in a
  box `style="text-align: left; align-items: stretch"`), `chip` (a small pill that never wraps:
  keep it to a few words), `tag` and `tag now` (the names of before and after), `pin` (a number on the
  edge of a part of the picture, never over it, and again beside its note), `hero` (the ring, on
  anything), `banner` (a full-width bar), `big` (a large number or word), `label` (a name over or
  beside something), `small`, `code` (inline code), `strike`, `hatch` (a hatched
  fill for what cannot happen: a cell, a slot, a box), `stamp` (a rotated verdict on the scene's
  corner).
- **A diagram in SVG**, inside `<svg class="draw wide">` or `<svg class="draw tall">`: `node`, a `<g>`
  whose first child is its outline and whose `<text>`s are a `name`, a `code`, or a `note`; `zone`, a
  `<rect>` behind the nodes of one place, with a `label`; `edge`, a `<path>` with an arrowhead, or
  `edge open` without one. Each takes a tone: `node good`, `edge bad` (dashed), and `node good solid`
  for a filled one. `hero` puts the ring on a `node` or an `edge`, and `mid` and `end` align a `<text>`
  on its `x`.
- **A screen**: `window` (`data-title="…"` titles it) holding `btn` (`btn solid`, `btn off` for
  disabled, `btn sm` for a row of several), `field` (an input as it looks, toned when it errs; it
  keeps line breaks, so with `style="min-height: 4rem"` it is a text area), `toast`, `skel` (a
  placeholder line, `style="--w: 60%"`), `link`, and `<kbd>`.
- **Controls**, for a micro-world: real `<input>`, `<select>`, and `<button type="button">`
  elements inside a `<fieldset>` with a `<legend>`, each `<input>` wrapped in a `<label>`; the kit
  styles them, and they take the accent.
- **A terminal or log**: `term` (`data-title` optional), one child per line; `cmd` lines get a
  prompt; toned spans and lines color themselves, as your mark on them, not as a claim that the
  program prints in color. Always dark.
- **A file**: `file` (`data-title` is its name), one child per line; `add`, `del`, and `hl` mark
  lines.
- **A table**: a plain `<table>` with `<th>` and `<td>`; a toned `<tr>` or `<td>` is tinted; `num`
  right-aligns numbers.
- **Quantities**: `bars`, a grid of three children per row: a `label`, a `bar` with
  `style="--v: 70%"`, and the value. A `bar` alone is a meter. Bars grow in on their own.
- **Time**: `timeline`, an `<ol>` whose `<li data-t="3 s">` items sit on a line with their time; a
  toned item gets a toned dot.
- **A conversation**: `thread` of `msg` bubbles; `msg me` is the author's; `<span class="who">`
  names the speaker.
- **Coverage**: `checks`, a `<ul>` whose items are marked by tone: `good` ✓, `bad` ✕, `warn` !,
  none open.
- **Tones**, on any element: `good`, `bad`, `warn`, `muted`, `blue` (what runs, a link, an open
  state), `purple` (a second group, a merged state), and `ink`, the tour's own purple. Each thing uses
  its tone its own way: `box`, `chip`, `node`, `field`, `btn`, and a toned `tr` or `td` take a pale fill
  or a border; `banner`, `box solid`, `btn solid`, `toast`, `msg me`, and a `bar` are filled with it,
  and what is written on them turns light or dark to match; `big`, `label`, `small`, a toned span,
  `strong`, `em`, list item, or cell color their text with it.
- **Tokens** for your own CSS. A tone is four colors, and each has its use: `--good` for words,
  `--good-line` for lines and solid shapes, `--good-bg` for fills, `--good-ring` for the ring; the same
  for `bad`, `warn`, `blue`, and `purple`. On an element with a tone, `--c`, `--c-line`, `--c-bg`, and
  `--c-ring` are its four, and `--tint` is its fill, or gray with no tone. Never mix a pale color of
  your own: these are the ones whose words stay readable in both themes. The rest: `--fg` (text),
  `--muted` (gray text), `--paper` (the background), `--card` (a thing lying on it), `--quiet` (a gray
  fill), `--line` (borders), `--edge` (wires), `--ink`, `--sans`, and `--mono`.
- **Icons**: `<i data-icon="database" class="lg"></i>`, by [Lucide](https://lucide.dev/icons) name, from
  the set in `icons.json` beside this guide:
  `user`, `users`, `message-square`, `git-pull-request`, `git-commit-horizontal`, `file-code`,
  `database`, `server`, `cloud`, `hard-drive`, `lock`, `lock-open`, `key-round`, `shield-check`,
  `shield-alert`, `clock`, `timer`, `hourglass`, `triangle-alert`, `circle-x`, `circle-check`,
  `ban`, `refresh-cw`, `repeat`, `copy`, `trash-2`, `eye`, `eye-off`, `send`, `inbox`,
  `list-checks`, `bug`, `zap`, `package`, `settings`, `terminal`, `history`, `undo-2`, `split`,
  `git-merge`, `layers`, `link`, and some two hundred more. Sizes: none (text size), `lg`, `xl`; leave
  the size off inside a `chip`. Icons are drawn into the markup when the page is built, so a
  script cannot make one: write each icon a script needs once in the markup, hidden, and clone it.
- **Arrows** between HTML things: `<span class="arrow"></span>` points right, `arrow down` points down,
  `style="--len: 4rem"` sets its length, `data-say="retry"` writes a word on it (beside it, for
  `arrow down`), `arrow flow` animates things moving along it, either way, `arrow blocked` ends
  in a cross.
- **Motion**: `pulse`, `bob`, `shake` (a failure), `blink`, `spin` loop; `enter` on a parent deals
  its children in one by one. For reduced motion the kit stops all CSS motion, and the frame jumps
  SVG animations to their end; a script's own animation checks `scene.reducedMotion`.

## Small examples

These show the kit's vocabulary at small scale. The gallery shows what a full-width scene can be.

A terminal, for a world landmark on what a typo now prints:

```html
<div class="scene" data-technique="terminal">
  <div class="grid" style="--cols: 2">
    <div class="term" data-title="Before">
      <span class="cmd">acme deploy --region us-est-1</span>
      <span class="muted">Deploying web@4.2.0 to us-east-1…</span>
      <span class="good">Deployed in 41 s</span>
    </div>
    <div class="term" data-title="After">
      <span class="cmd">acme deploy --region us-est-1</span>
      <span class="bad">error: unknown region us-est-1 (did you mean us-east-1?)</span>
    </div>
  </div>
  <p class="small">A mistyped region used to fall back to the default; now nothing ships.</p>
</div>
```

A diagram, for a why landmark on a webhook that now queues its mail. The phone gets a drawing of its own:

```html
<div class="scene" data-technique="architecture">
  <svg class="draw wide" viewBox="0 0 824 98" role="img" aria-label="The webhook now puts the mail in a queue, and the worker sends it">
    <rect class="zone" width="536" height="98" rx="12"/><text class="label" x="16" y="24">web process</text>
    <g class="node"><rect x="12" y="36" width="170" height="50" rx="8"/><text class="name" x="26" y="66">POST /webhook</text></g>
    <path class="edge good hero" d="M187 61H337"/><text class="note good mid" x="264" y="48">enqueue</text>
    <g class="node good"><rect x="344" y="36" width="180" height="50" rx="8"/><text class="name" x="358" y="58">email_queue</text><text class="note" x="358" y="76">new</text></g>
    <path class="edge" d="M525 61H645"/>
    <g class="node"><rect x="648" y="36" width="175" height="50" rx="8"/><text class="name" x="662" y="66">mail_worker</text></g>
  </svg>
  <svg class="draw tall" viewBox="0 0 366 274" role="img" aria-label="The webhook now puts the mail in a queue, and the worker sends it">
    <rect class="zone" width="366" height="194" rx="12"/><text class="label" x="16" y="24">web process</text>
    <g class="node"><rect x="12" y="36" width="342" height="50" rx="8"/><text class="name" x="26" y="66">POST /webhook</text></g>
    <path class="edge good hero" d="M60 91V125"/><text class="note good" x="78" y="114">enqueue</text>
    <g class="node good"><rect x="12" y="132" width="342" height="50" rx="8"/><text class="name" x="26" y="154">email_queue</text><text class="note" x="26" y="172">new</text></g>
    <path class="edge" d="M60 183V220"/>
    <g class="node"><rect x="12" y="223" width="342" height="50" rx="8"/><text class="name" x="26" y="253">mail_worker</text></g>
  </svg>
</div>
```

The caller's code, for a why landmark on renaming a client method in one clean break:

```html
<div class="scene" data-technique="file">
  <div class="row">
    <div class="file" data-title="src/jobs/sync.ts">
      <span class="muted">// one of 14 call sites</span>
      <span class="del">const pages = await client.fetchAll(repo, { page: 1 })</span>
      <span class="add">const pages = await client.list(repo).pages()</span>
    </div>
    <div class="col"><span class="big warn">14</span><span class="small">files change with it</span></div>
  </div>
</div>
```

A screen, for a landmark on what Save does while a request is in flight:

```html
<div class="scene" data-technique="screen">
  <div class="window" data-title="Settings · Billing">
    <span class="label">billing email</span>
    <span class="field">ops@example.com</span>
    <span class="skel" style="--w: 70%"></span>
    <div class="row spread"><span class="small">saving…</span><span class="btn solid off">Save</span></div>
    <div class="toast good"><i data-icon="circle-check"></i> Saved once</div>
  </div>
</div>
```

A scenario matrix, for a world landmark on what an expired token now returns:

```html
<div class="scene" data-technique="scenario-matrix">
  <table>
    <tr><th>request</th><th>before</th><th>after</th></tr>
    <tr><td>valid token</td><td class="num">200</td><td class="num">200</td></tr>
    <tr class="warn"><td>expired token</td><td class="num bad">500 · stack trace</td><td class="num good">401 · token_expired</td></tr>
    <tr><td>no token</td><td class="num">401</td><td class="num">401</td></tr>
  </table>
  <p class="small">From the cases in <code>auth.test.ts</code>; only the expired row changes.</p>
</div>
```

A timeline built by a script, for a landmark on retrying with backoff: the attempts land on a time
axis one by one, and the resting state shows them all.

```html
<div class="scene" data-technique="timeline">
  <div class="rt-axis"></div>
  <div class="row spread"><span class="label bad">upstream down for 20 s</span><span class="label">5 attempts, the user waits 30 s</span></div>
  <style>
    .rt-axis { position: relative; width: 100%; height: 4.5rem; border-bottom: 2px solid var(--edge); }
    .rt-down { position: absolute; inset: 0 auto 0 0; background: var(--bad-bg); border-right: 2px dashed var(--bad-line); }
    .rt-try { position: absolute; bottom: 0.3rem; translate: -50% 0; display: grid; justify-items: center; gap: 0.2rem; white-space: nowrap; font-size: 0.87rem; color: var(--muted); }
    .rt-try::before { content: ''; width: 0.8rem; height: 0.8rem; border-radius: 50%; background: var(--c-line); }
  </style>
  <script>
    const tries = [0, 2, 6, 14, 30]
    const back = 20
    const end = 32
    const axis = document.querySelector('.rt-axis')
    const down = document.createElement('div')
    down.className = 'rt-down'
    down.style.width = `${(back / end) * 100}%`
    axis.append(down)
    tries.forEach((t, i) => {
      const dot = document.createElement('div')
      dot.className = `rt-try ${t < back ? 'bad' : 'good'}`
      dot.style.left = `${(t / end) * 100}%`
      dot.textContent = `${t} s`
      axis.append(dot)
      if (!scene.reducedMotion) {
        dot.animate([{ opacity: 0, transform: 'translateY(0.6rem)' }, { opacity: 1, transform: 'none' }], {
          duration: 300,
          delay: i * 250,
          fill: 'backwards',
        })
      }
    })
  </script>
</div>
```

A unit chart built by a script, for a state landmark on how many tenants a clean break touches:

```html
<div class="scene" data-technique="unit-chart">
  <div class="row"><span class="big bad">3</span><span class="small">of 120 tenants still send the old field</span></div>
  <div class="uc-dots"></div>
  <ul class="checks"><li class="good">117 tenants: nothing to do</li><li class="bad">3 tenants: migrate by hand</li><li class="warn">rollback: the column stays until v3</li></ul>
  <style>
    .uc-dots { display: grid; grid-template-columns: repeat(20, 1fr); gap: 0.25rem; width: 100%; max-width: 22rem; }
    .uc-dots i { aspect-ratio: 1; border-radius: 50%; background: var(--line); }
    .uc-dots i.bad { background: var(--bad-line); }
  </style>
  <script>
    const dots = document.querySelector('.uc-dots')
    for (let i = 0; i < 120; i++) {
      const dot = document.createElement('i')
      if ([17, 58, 93].includes(i)) dot.className = 'bad pulse'
      dots.append(dot)
    }
  </script>
</div>
```

A micro-world, a simulator of the rule that decides whether a failed request is retried: the
reader picks the inputs, and the model, the code's own branches, prints what the client does.

```html micro-world
<div class="scene">
  <div class="controls">
    <fieldset><legend>method</legend>
      <label><input type="radio" name="method" value="GET" checked> GET</label>
      <label><input type="radio" name="method" value="POST"> POST</label>
    </fieldset>
    <fieldset><legend>server answers</legend>
      <label><input type="radio" name="status" value="503" checked> 503</label>
      <label><input type="radio" name="status" value="429"> 429</label>
      <label><input type="radio" name="status" value="400"> 400</label>
    </fieldset>
    <fieldset><legend>attempt</legend>
      <select name="attempt"><option>1</option><option>2</option><option>3</option></select>
    </fieldset>
  </div>
  <div class="term" data-title="what the client does"><span class="cmd sim-req"></span><span class="sim-out"></span></div>
  <p class="small sim-why">The rule, in words.</p>
  <script>
    // The model: shouldRetry and backoff as src/http/retry.ts has them after this change.
    const MAX_ATTEMPTS = 3
    const IDEMPOTENT = new Set(['GET', 'PUT', 'DELETE'])
    function shouldRetry(method, status, attempt) {
      if (attempt >= MAX_ATTEMPTS) return false
      if (status === 429) return true
      return status >= 500 && IDEMPOTENT.has(method)
    }
    const backoff = attempt => 200 * 2 ** (attempt - 1)
    const picked = name => document.querySelector(`input[name="${name}"]:checked`)
    function render() {
      const method = picked('method').value
      const status = Number(picked('status').value)
      const attempt = Number(document.querySelector('select[name="attempt"]').value)
      const retry = shouldRetry(method, status, attempt)
      document.querySelector('.sim-req').textContent = `${method} /orders  →  ${status}`
      const out = document.querySelector('.sim-out')
      out.className = `sim-out ${retry ? 'warn' : 'bad'}`
      out.textContent = retry ? `retry ${attempt + 1} in ${backoff(attempt)} ms` : 'gives up: the caller gets the error'
      document.querySelector('.sim-why').textContent =
        attempt >= MAX_ATTEMPTS
          ? `Attempt ${attempt} is the last one.`
          : status === 429
            ? 'A 429 always retries: the server asked the client to slow down.'
            : status >= 500
              ? IDEMPOTENT.has(method)
                ? `${method} is safe to repeat, so a 5xx retries.`
                : `${method} might run twice, so a 5xx does not retry.`
              : 'A 4xx other than 429 is the caller\'s mistake: no retry.'
    }
    document.addEventListener('change', render)
    render()
  </script>
</div>
```
