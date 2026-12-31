# The gallery

Real pull requests from open-source projects, each drawn with one technique at its best, at
the 848 px a tour page gives a picture. Draw the entries you want to see with
`pr-review tour gallery <slug> [<slug>…]`, which prints the path of each picture, and look at
the pictures before reading the HTML: the picture is the lesson, the HTML is how it was built.
Copy the craft, never the content: your tour draws its own change.

## Scenes

### `architecture`

`architecture.scene.html`

**PR:** [vitejs/vite#20916](https://github.com/vitejs/vite/pull/20916), "feat: forward browser console logs and errors to dev server terminal" (merged 2026-03-05, +994 −14).

**What it does:** Vite's dev server can now send browser errors, unhandled rejections, and `console.error` / `.warn` calls back over the existing HMR WebSocket, and print them in its terminal with a source-mapped stack. `server.forwardConsole` turns this on by itself when a coding agent is detected.

**Why this technique:** The idea is one sentence: browser errors now travel back to the dev server over the HMR socket it already had. That is a boundary and a new direction across it, which only a system diagram with the boundary drawn can show.

**Craft notes to copy:**

1. **Draw only the parts on the error's path.** Two zones (browser tab, dev server), the socket between them, and four boxes: `src/main.ts`, the new client half, the new server plugin, and the terminal. The config option, the injected define, the agent detection, and the source-map helpers are real, but they are not the idea, so they go in the prose.
2. **One hero: the new lane.** The socket is a pale band with its old lane (`update, full-reload`, thin, pointing to the browser). The new `vite:forward-console` lane is the one thick green arrow, with the ring, running the other way from sender to receiver. It stops short of both boxes, so the head stays clear of the border.
3. **One error flows through.** The same `throw new Error('this is test error')` starts in `main.ts` and ends as the terminal's real output from the PR's docs. The figure is a static `draw wide` SVG with a second, portrait `draw tall` for phones, where the socket runs top to bottom.

### `lineage`

`lineage.scene.html`

[Refactor content streams](https://github.com/encode/httpx/pull/1296) (merged 2020-09-18, head `07062aa`)

**What it does.** It deletes `httpx/_content_streams.py` (395 lines) and splits it between `_content.py`, where the stream classes become plain `encode_*` functions, and `_multipart.py`, where `DataField` and `FileField` are pulled out of `MultipartStream`. Three copies of the same content handling (in `PlainByteStream`, `encode_request`, and `encode_response`) are merged into one new `encode_content`.

**Why a lineage map.** The one idea is "three copies became one function". A lineage map draws where code came from and where it went, so three old rows with arrows that meet at one new row says that idea before the reader reads a word.

**Craft notes**

- **Draw the idea, not the whole file.** The PR moves about fifteen symbols. The figure keeps the three sources and the one target and leaves out the rest (`MultipartStream`, the `encode_*` functions that were classes, the test rename). Those moves are real, but they are other ideas, and the prose can name them.
- **Let repetition show the duplication.** Each old box carries the same toy input and what it gives, `b"hello" → Content-Length: 5`. The reader sees the same line three times and knows they were copies. The old boxes are dashed and red because the file is deleted, and the words "deleted" and "new" sit beside the two file names. The ringed `encode_content` is the one hero.
- **One concrete example.** The new box shows the same line, since `encode_content(b"hello")` still returns it. On a phone the three sources stack and join a single spine that points down at `encode_content`.

### `sankey`

`sankey.scene.html`

[Move comparison helpers to their own files out of `assertion/util.py`](https://github.com/pytest-dev/pytest/pull/14520) (merged 2026-05-25, head `7a1c94e`)

**What it does.** It splits the 702-line `src/_pytest/assertion/util.py` into eight new modules (five `compare_*` files and three helpers: `_guards.py`, `_typing.py`, `highlight.py`) and leaves `util.py` with 188 of its old lines. The only rewrite turns the five `elif op ==` set branches in `assertrepr_compare` into a `SET_COMPARISON_FUNCTIONS` table in `_compare_set.py`.

**Why a Sankey.** A reviewer of a split asks two things: how much went where, and did any of it change on the way. Ribbons sized by line count answer both. The one rewritten strand shows up in amber against the gray of the code that only moved.

**Craft notes**

- **Group the destinations.** Eight new files would make eight ribbons that say the same thing. The figure groups them by what they hold: `compare_*, 5 files` (421 lines) and `helpers, 3 files` (68 lines). With `util.py` (188 kept) and the 11 dropped imports, that makes five ribbons. 188 + 14 + 421 + 68 + 11 = 702, so every number still adds up.
- **Sort so the ribbons never cross.** The source bar is in destination order, not file order, so each ribbon runs straight across. Crossings would show how the old file was laid out, and that is not the idea.
- **Gray for moves, amber for the rewrite.** Code that only changed homes is unchanged code, so it is gray, and its label says "moved as they were". The 14-line amber ribbon is thin, so it gets the ring and the only amber label: `SET_COMPARISON_FUNCTIONS`, "rewritten from 5 elif", and the file it now sits in. On a phone the same figure is drawn narrower, with the labels to the right of the bars.

### `heatmap`

`heatmap.scene.html`

[Switch follow redirects default](https://github.com/encode/httpx/pull/1808) (merged 2021-09-13, head `9f5f582`)

**What it does.** It renames `allow_redirects` to `follow_redirects` across the client API and flips the default from `True` to `False`. `Client` and `AsyncClient` gain the argument. Tests that relied on redirects now pass `follow_redirects=True`, and the docs explain the new default.

**Why a heatmap.** The 378 changed lines look like a rename, and the behavior change hides inside 24 of them. One square per changed line, one strip per top-level directory, shows where those 24 sit. It also shows what the rest of the diff is: gray renames in `httpx/`, and green tests and docs that follow the new default.

**Craft notes**

- One hero: the 24 amber squares are ringed, and everything else is flat. The squares keep diff order, so the regular amber pairs in `httpx/` are the nine `_api.py` signatures, one after another. The squares were classified from the diff and add up to the PR's 378 (160 + 84 + 134).
- Label each strip directly, at its right, in its own tone ("24 change behavior", "74 opt back in", "27 old default, removed"). Each strip also says what its gray squares are ("136 rename `allow_redirects`", "52 move or rename"), and one line says what a square is, so no legend table is needed.
- The only code is the default, `True` → `False`, the old and the new name side by side, and `follow_redirects=True` where the tests opt back in. A directory and its line count say more here than a list of files with +/− counts. On a phone each label drops under its strip.

### `dependency-matrix`

`dependency-matrix.scene.html`

**PR:** [vercel/next.js#82844](https://github.com/vercel/next.js/pull/82844), "[types] refactor shared types" (merged 2025-08-20, 68 files, +442 −392).

**What it does:** It moves the App Router types that client and server both use (21 exports, such as `FlightRouterState`) out of `server/app-render/types.ts` and `app-router-context.shared-runtime.ts` into a new `shared/lib/app-router-types.ts`. Client code then stops importing a server module, and `browser-chunks.test.ts` ("must not bundle any server modules into browser chunks") passes.

**Why this technique:** The PR is 68 files that each re-point an import or two. A file list hides the pattern, and a graph of the edges is a hairball. A matrix of who imports what shows the whole PR as one column emptying and one new column filling.

**Craft notes to copy:**

1. **Keep only the two columns that changed.** Three rows (client, shared, server) and two columns (the old server module and the new shared one) make six cells. The real matrix has 8 × 8 groups, but the other cells did not change and do not carry the idea. A line under two of the row names says "in browser chunks", because that is why the client cell matters.
2. **Write the change in the cell.** The old count stands beside the new one, smaller and gray: `40 → 0`. A cell that fell to nothing is green, since that is the point of the change. The rest are plain numbers: a count that only dropped (`19 → 13`, server code), and the new file's. The ringed `client` cell is the hero: it is the import the browser test forbids. The cells come from counting import statements at the PR's base and merge commits, with tests left out.
3. **One example names the rest.** A line under the grid, "The new file holds `FlightRouterState` and 20 more types, from `app-render/types` and `app-router-context`", tells the reader what the new imports point at, and why the new column holds more than the old one lost. The two value imports of a `const enum` are left out. They matter in review, but they are a second idea for the prose. On a phone the grid keeps its shape with narrower columns, and the file names wrap at `/`.

### `impact-map`

`impact-map.scene.html`

**PR:** [vitest-dev/vitest#5876](https://github.com/vitest-dev/vitest/pull/5876), "fix(expect)!: check more properties for error equality" (merged 2024-12-10).

**What it does:** Vitest's deep equality no longer compares two `Error`s by `message` alone. A new `isErrorEqual` checks prototype, name, message, `cause`, `AggregateError.errors`, and own enumerable props. `toThrowError(new Error(…))` now uses the same equality.

**Why this technique:** The logic change is small and sits at the bottom of the call graph, but every matcher that calls `equals()` gets it. An impact map shows that reach: a few callers fanning into one changed function. A diff of `jest-utils.ts` cannot show it.

**Craft notes to copy:**

1. **A few callers stand for the fan.** Four matchers (`toEqual`, `toStrictEqual`, `toHaveBeenCalledWith`, `toThrowError`) and a gray "+ 14 more calls" show how wide the reach is without listing 18 call sites. Unchanged callers and their wires are gray. `toThrowError` is amber, and its wire is the one green "new call".
2. **One hero inside the changed function.** `equals(a, b)` is a plain box. The new `isErrorEqual` inside it is green, with the ring, the word "new", and what it compares in four words (`name, message, cause, props`). The removed rule, `a.message === b.message`, sits struck out below the box, after the word "was", not mixed in.
3. **One example, one verdict.** A small card takes the PR's own test case (`MyError('hi', 'a')` vs `MyError('hi', 'b')` under `toEqual`) and gives the verdict in words: before "equal, passes", after "differ, fails". The diff it prints, the one-way `cause` rule, and Vitest's own changed assertions go in the prose. On a phone the callers stack and their wires join two trunks (gray and green) down to the function.

### `storyboard`

`storyboard.scene.html`

[Denormalized number of orders placed by the user](https://github.com/saleor/saleor/pull/17859) (merged 2025-06-25, head `e538c2d`, BSD-3-Clause)

**What it does.** It adds `User.number_of_orders` and backfills it with a Celery task that queues itself batch by batch after migrate. The count goes up in `order_created()` (and per user in `orderBulkCreate`), and it goes down when expired orders are deleted.

**Why this technique.** A denormalized counter is one idea spread over every write path: each path that changes the truth must change the count too. Four panels, one per step (add, backfill, count, uncount), follow one user's count through them, so the reader sees the counter stay true.

**Craft notes**

- One toy example runs through every panel: one user and their orders, with the count going 0 → 1 → 2 → 1. The first 0 is wrong, since `order_1` is already there, and that is why the backfill comes next. The last step is the PR's own test (2 → 1 when `order_2` expired and was deleted). Each panel is the same tiny picture, on the same rows: a 2–4 word title, the count, the orders as chips, and the one function name under them. Files, +/− counts, code, and checklists are left to the prose.
- The change grammar sits on the chips: the new order is green, and the deleted order is red, dashed, and struck. The numbers of the steps are plain, because a color with no key only raises a question.
- One hero: the panel of `order_created()`. The words "on every order" sit on its ring, since a ring with no reason raises a question.

### `sequence`

`sequence.scene.html`

[sync: preserve FIFO lock order when coop budget is exhausted](https://github.com/tokio-rs/tokio/pull/8371)

**The change.** `Acquire::poll` used to check the task's coop budget before calling `semaphore.poll_acquire`, so a task with no budget left returned `Pending` without joining `waiters.queue`, and a later task could take the lock first. The fix calls `poll_acquire` first and checks the budget only once the permit is `Ready`.

**Why a sequence diagram.** The bug is about order: t_a asks for the lock before t_b but gets it after. Lifelines read top to bottom as time, so "who asked first" and "who was woken" sit on one page. Two copies of the same small diagram, before and after, show the one message that changed.

**Craft notes to copy.**

- Keep only the actors the reorder needs: t_a, t_b, and the `Mutex` with its queue beside it. t0, which holds the lock, is one line above the pictures, not a lifeline, and the PR test's six steps become three messages. The budget, the permit count, and the test's assertion go in the prose.
- One hero: t_a's `lock()` with its budget spent. Before, it is a dashed red arrow that ends in ✕ short of the `Mutex`, and the queue stays an empty dashed cell. After, it is a thick green arrow that lands, and `t_a` sits in the queue. The last arrow takes the tone of the outcome, a red `wake t_b` against a green `wake t_a`, so no banner has to say who got the lock.
- The queue is the toy data, drawn as cells right beside the `Mutex` that owns it: empty, then `t_b`, against `t_a`, then `t_a` `t_b`. Every label is a call or a value, at most four words.

### `control-flow`

`control-flow.scene.html`

**PR:** [rails/rails#48600: Active Record commit transaction on `return`, `break` and `throw`](https://github.com/rails/rails/pull/48600)

**What it changes:** A `transaction` block left through `return`, `break`, or `throw` now commits when `commit_transaction_on_non_local_return` is true, which is the `load_defaults 7.1` default. With the setting false, it still rolls back, now with a deprecation warning.

**Why this technique:** The change is one new step before a decision, and it sends one exit to the other branch. A flowchart with one diamond and two outcomes shows that in a glance: the same chart twice, the route moving from ROLLBACK to COMMIT.

**Craft notes:**

- Draw the textbook shapes: a rounded start, one rectangle for the new step, one diamond, two outcome boxes. The real `ensure` chain has five checks (exception, aborting thread, two `written_indirectly` cases); only `completed?` decides this route, so the others go in the prose.
- The toy input is the start node itself, `save; return`, so the reader follows one block. The before chart leaves an empty gap where the new step lands in the after chart, and the layout does not move.
- One hero per panel: the dashed red `no` route to ROLLBACK before, the green `yes` route to a filled COMMIT after. The setting shows as two small words in the new box, `load_defaults 7.1`, not as a table.

### `state-machine`

`state-machine.scene.html`

**PR:** [nodeshift/opossum#389: Fix stuck halfOpen when using errorFilter](https://github.com/nodeshift/opossum/pull/389)

**What it changes:** If the one trial call in half-open fails with an error that `errorFilter` ignores, the breaker now emits `'success'` and closes. Before the fix, `fail()` returned early, so the breaker stayed half-open with no timer, and every later `fire()` was rejected.

**Why this technique:** The bug was a state with no way out, and a state diagram is the picture that shows a way out. The three breaker states every reader already knows, plus one new arrow, carry the whole fix.

**Craft notes:**

- Three states and five arrows, as a textbook draws a circuit breaker: `closed`, `open`, `half-open`, with `failure`, `resetTimeout`, and `success` in gray. The `pendingClose` flag, the half-open → open failure edge, and the event names stay in the prose.
- One hero: the green arrow from half-open to closed, labeled with the PR test's own call, `fire(400)`, and "ignored by errorFilter". The old behavior is a dashed red self-loop under half-open, labeled "before: stuck here". A struck label would read as "not stuck".
- A triangle is the layout every reader knows from textbooks, so nothing wider is needed. The phone gets its own drawing of the same triangle at 366 units, with its words at full size.

### `trace`

`trace.scene.html`

[Improve commits list performance to reduce unnecessary database queries](https://github.com/go-gitea/gitea/pull/33528)

**The change.** Rendering a page of commits looked users up one email at a time: `GetUserByEmail` ran once per author and again for every commit's committer, at 2 queries each. Now `ValidateCommitsWithEmails` and `ParseCommitsWithSignature` each collect the page's emails and make one `GetUsersByEmails` call: 3 `IN (…)` queries, however many commits there are.

**Why a trace.** The PR is an N+1 fix, and its claim is a count under a workload. Two runs drawn as tick strips on one query axis show that claim and nothing else: 106 gray ticks, then 6 green ones.

**Craft notes to copy.**

- One scale for both runs, counted in real units: queries, from reading the code, not invented milliseconds. The workload is the toy example, named once above the strips: one page of 50 commits (`CommitsRangeSize`) by, for example, 3 authors. That gives 3 + 50 calls at 2 queries each, or 106.
- Leave out what the idea doesn't need. The call frames, the zoom lens, and the unchanged `GetLatestCommitStatus` per commit all belong in the prose. Each strip has only its function name, a label that multiplies out to its total (`53 calls (50 commits + 3 authors) × 2 queries`, `2 calls × 3 queries`), and the total at the end of the strip.
- Let the ticks show the multiplication. The queries of one call sit close together, and a wider gap ends the call: pairs before, triples after. One query is a whole number of pixels wide, so every tick is drawn alike; on a phone the long strip takes two rows. A reader counting ticks against the label never finds ticks the label doesn't explain.
- The hero is the short strip: the only color in the figure, with its number as big as the long one's. The empty width after the 6 shows the saving, so it needs no box or label.

### `data-flow`

`data-flow.scene.html`

[reverseproxy: Implement trusted proxies for `X-Forwarded-*` headers](https://github.com/caddyserver/caddy/pull/4507)

**The change.** `reverse_proxy` used to keep whatever `X-Forwarded-For` the client sent and append the client's address to it. Now `addForwardedHeaders` keeps prior values only when `req.RemoteAddr` is in the new `trusted_proxies` list. For any other client it writes the header from the connection. `X-Forwarded-Proto` and `X-Forwarded-Host` get the same rule.

**Why a data-flow diagram.** The bug is about where a value comes from: a header anyone can forge reached the upstream app as if Caddy had vouched for it (issue #4503: a crawler's fake `X-Forwarded-For` values spoiled a backend's statistics). One forged value, followed from client to upstream, shows the hole, and one gate in its path shows the fix.

**Craft notes to copy.**

- **One header is enough.** Proto and Host follow the same rule, so drawing all three only repeats it three times. The figure follows `X-Forwarded-For: 198.51.100.7` from a client at `203.0.113.9`, and the prose names the other two headers.
- **The same small picture twice.** Before and after are the same three boxes (client, Caddy, upstream app) at the same positions. Before: the forged value flows through in red dashes and lands in red in the upstream's header. After: its wire ends in ✕, "not trusted", at a green Caddy with `trusted_proxies`, the one hero, and the real IP goes on in green.
- **Mark untrusted input by its border.** The client's header sits in a dashed red box, and one word, "forged", says why. The figure is a static inline SVG, with a stacked portrait copy for phones.

### `schema`

`schema.scene.html`

[Replace `PageRevision` with generic `Revision` model](https://github.com/wagtail/wagtail/pull/8441) (merged 2022-05-17, head `83e49d0`, BSD-3-Clause)

**What it does.** It renames `wagtailcore_pagerevision` to `wagtailcore_revision` and replaces its `page` foreign key with a generic pointer: `object_id` (now a `varchar(255)`) plus two foreign keys to `django_content_type`. Migration 0071 fills `content_type` from each revision's own JSON and `base_content_type` with the Page content type, and 0072 makes both NOT NULL.

**Why this technique.** The change is a relationship that changes kind: a foreign key the database enforced becomes a pointer matched as text. An ER diagram of just the three tables and three columns involved shows that shift, with one row traced through it.

**Craft notes**

- Draw only the columns the migration moves. The revision table has three rows: `object_id` (amber, with `page_id` struck before it) and the two new content type columns (green). The other six columns, the indexes, and the four foreign keys that only follow the rename are left out.
- The changed relationship is drawn twice between the same two columns: the dropped foreign key as a red dashed arc, and the new pointer as the amber hero. Each has a label of three words beside its wire ("foreign key dropped", "matched as text").
- Toy data instead of types: the revision of page 7 "About us" from the test fixture. `"7"` sits in `object_id` and `7` in `page.id`, so the text match is visible. The content type rows are named (`tests.simplepage`, `wagtailcore.page`) rather than given made-up ids. The phone draws its own stacked SVG, with the wires in the side gutters.

### `scenario-matrix`

`scenario-matrix.scene.html`

**PR:** [expressjs/express#4212: Throw on invalid status codes](https://github.com/expressjs/express/pull/4212)

**What it changes:** `res.status()` now throws a `TypeError` when the code is not an integer and a `RangeError` when it is outside 100 to 999. Before, a string like `"410"` was sent with a deprecation warning, and an out-of-range code failed later, inside Node, at `.end()`. `res.sendStatus()`, `res.redirect()`, and the 304 path go through `res.status()` too.

**Why this technique:** This is a validation change, and its whole effect is "this input, that outcome." A small grid of inputs against before and after shows which input changed its HTTP status and which only changed who throws.

**Craft notes:**

- Keep only the rows that tell the story, one per kind of outcome: `201` (unchanged, gray), `"410"` (410 becomes 500), and `99` (still 500, but `res.status()` throws now). The other test inputs (`410.1`, `1000`, `undefined`, `null`) repeat one of these rows, so they go in the prose.
- Each cell is the status the client gets, big, and in a few words who made it so (`TypeError` thrown by `res.status()`), not the full error message. In the last row the status stays, and only the words differ.
- One tone: amber marks the two cells that changed. The old `410` is not struck, because it was sent. Neither has the ring, because one does not count more than the other.

### `ui-journey`

`ui-journey.scene.html`

[feat: change collab trigger & add share dialog](https://github.com/excalidraw/excalidraw/pull/7647) (merged 2024-02-03, head `8b19f3c`, MIT)

**What it does.** The top-right users-icon button becomes a "Share" button (only an icon below 830 px wide). It opens a new Share dialog that offers live collaboration or a read-only shareable link. The main menu and the welcome screen open the same dialog with only its collaboration half, and the padlock illustration is removed.

**Why this technique.** The PR is about how many clicks a link takes ("Many users don't know we support collaboration"). The same path drawn twice, before above after, shows the read-only link going from three clicks to two.

**Craft notes**

- Draw one journey only: canvas → ☰ main menu → Save to... → link, against canvas → Share dialog → link. The other entry points (welcome screen, menu item), the session dialog, and the removed padlock do not change the click count, so they go in the prose.
- Each screen is a small sketch of the real UI with its name, its real labels, two or three items, and a numbered badge on the clicked item. The after row keeps the before row's columns, and one long arrow crosses the empty third column, so the saved step shows as a gap.
- One hero: the new Share button, in the app's own purple with a green ring, since it is the real button and it is new. The dialog it opens is "new" in its name. Everything else is gray, and the tags carry the count: "Before, 3 clicks", "After, 2 clicks".

### `screen`

`screen.scene.html`

[Change design of quote posts in web UI](https://github.com/mastodon/mastodon/pull/35584) (merged 2025-07-30, +207 −106)

**What it does.** A post quoted inside another loses its quote icon and its indent. Its avatar, text, and padding get smaller, its corners rounder, and its body stops at four lines.

**Why this technique.** A restyle is seen, not described. The same card in the app's own colors, before and after, shows it in one look, and the diff's numbers say by how much.

**Craft notes**

- Draw at the real size: a 40 px avatar is 40 px, 15 px text is 15 px. The numbers under the picture are then things the reader can see.
- Numbered pins on the edge of the after card, next to what each names and never over it, and one short line per pin with the old value and the new one (`40 → 32 px`). No leader lines cross the picture.
- The sample shows every claim: the text is long enough for the new card to cut it at four lines.
- The colors are the app's own, from the stylesheets of its light and its dark theme, and `light-dark()` picks the reader's. The words on the card are made up, and so is the person.

### `code-map`

`code-map.scene.html`

[Fixed #33616 -- Allowed registering callbacks that can fail in transaction.on_commit()](https://github.com/django/django/pull/15766) (merged 2022-09-06)

**What it does.** `on_commit(f, robust=True)` marks a callback that may fail: its error is logged and the next callback still runs. The default still raises, and the callbacks left in the list are lost.

**Why this technique.** The whole rule is nine lines of one loop. Three notes on the listing explain it faster than a flowchart of a `try` would.

**Craft notes**

- Three numbers, each on the line it explains and again on its note. The two words that matter, `robust` and `logger.error`, are bold and green.
- Trim the listing to the loop, and cut what the notes do not need (`….pop(0)`, `logger.error(…)`), so no line wraps on a phone.
- One example run above the code, once for each call: `charge`, then a `send_email` that raises, then `sync`. The last chip is the lesson, and the reader meets it first: `sync` runs, or it is lost.

### `tree`

`tree.scene.html`

[perf: use `UIAppState` where possible to reduce UI rerenders](https://github.com/excalidraw/excalidraw/pull/6560) (merged 2023-05-08, 33 files)

**What it does.** `LayerUI` is memoized on the app state without the keys the UI does not use. The list grows from three keys to five, with `scrollX` and `scrollY`, so scrolling the canvas no longer renders the whole UI.

**Why this technique.** 30 of the 33 files only switch to the new type and its hook. What changed is which components run, and a component tree is where a reader already looks for that.

**Craft notes**

- One event over both trees, in words, so the two trees answer the same question.
- Blue is "renders", and nothing else has it. The hero is the one component that now stops the work, and beside it what its memo ignores. It has the ring but no fill, since the key says that a plain box does not render.
- Four children stand for the rest of the UI. An indented list is enough: no boxes joined by crossing wires.

### `waterfall`

`waterfall.scene.html`

[Parallelize network requests in `uv tree --outdated`](https://github.com/astral-sh/uv/pull/9280) (merged 2024-11-20)

**What it does.** The latest version of each locked package was looked up one request at a time. The lookups now go through `buffer_unordered(concurrency.downloads)`.

**Why this technique.** The change is about waiting, and spans on a clock show waiting: a staircase becomes a stack.

**Craft notes**

- The same six rows and one clock for both runs, so the empty right half is the time saved.
- The total sits at the end of the bar that ends the run. It needs no legend and no bar of its own.
- The durations are made up, and the caption calls them example times. The model at the top of the script adds them up, so the totals cannot disagree with the bars.

### `marble`

`marble.scene.html`

[Fix throttle, refactor throttle and debounce](https://github.com/ReactiveX/rxjs/pull/5755) (merged 2020-09-25)

**What it does.** With `trailing: true`, `throttle` now waits for its window to end before it completes. Before, a source that completed inside the window took the last value with it.

**Why this technique.** The bug is a value that never comes out. Dots on a time line show which one, and when it should have come.

**Craft notes**

- The timing is the pull request's own test, frame by frame: `x` at 3, `y` at 12, the source ends at 22, the window at 27.
- Four lines on one scale: the source, the window, and the output before and after. A line ends at the bar where its stream completes, and thin guides drop from each event to what it causes.
- The lost `y` is drawn where it belongs, dashed and red, so before and after differ in one place.

### `rollout`

`rollout.scene.html`

[Fix rolling updates by moving DropEndToEndMessageTables to post-deployment migrations](https://github.com/mastodon/mastodon/pull/31963) (merged 2024-09-19)

**What it does.** Two files move from `db/migrate` to `db/post_migrate`, with no line changed. Four tables are now dropped after the last old process has stopped.

**Why this technique.** The diff is empty, and the change is all about when. Phases as columns, with a bar for each thing that is alive, show the overlap that broke.

**Craft notes**

- A row for the old code, one for the new code, one for the data. Old and new overlap while processes restart one by one, and that overlap is the reason for the change.
- The drop is a diamond on the tables' row, red where it hurts and green where it does not. Moving it is the change, so nothing else moves between the two halves.
- The red bar says what goes wrong in words: "old code runs, tables gone".

### `dumbbell`

`dumbbell.scene.html`

[perf: Compute quantiles and quantile/rank bins by selection instead of sorting](https://github.com/pola-rs/polars/pull/30569) (merged 2026-11-11)

**What it does.** Quantiles are found by selecting the values they need instead of sorting the column. Most cases get faster. Asking for 100 quantiles of a column with nulls or several chunks gets slower with 18 threads.

**Why this technique.** A benchmark table of 28 rows hides its losses. Two dots a row show the size and the direction of each move.

**Craft notes**

- Show the losses, in red, at the same size as the wins, with the ratio in words at the end of each row.
- Seven rows of the table, one machine, sorted from the largest win to the largest loss. One row did not move, and it is gray.
- A log scale, because the values run from 122 to 1,943 ms, and the caption says so. Every dot has its number, so the axis has ticks and no grid lines.

### `byte-layout`

`byte-layout.scene.html`

[uuid v7](https://github.com/uuidjs/uuid/pull/681) (merged 2024-06-03)

**What it does.** It adds version 7 ids, which begin with the time, so they sort by when they were made.

**Why this technique.** Two ids look alike as text. A bar as wide as their 128 bits shows that the first 48 now hold a clock.

**Craft notes**

- Each field is as wide as its bits, and each hex digit of a real id sits above its own four. On a phone the 128 bits are two rows of 64.
- Version 4 above version 7 on one scale, so the reader sees which random bits became the clock and the counter.
- The caption decodes the hero: `017f22e279b0`, from the pull request's test, is a second in February 2022. A date says "clock" where a count of milliseconds would not.

### `railroad`

`railroad.scene.html`

[gh-111420: Allow type comments in parenthesized `with` statements](https://github.com/python/cpython/pull/111468) (merged 2023-10-31)

**What it does.** The grammar rule for `with (…):` now accepts a type comment before its block, as the rule without parentheses already did.

**Why this technique.** The change is one optional token in a grammar rule. A reader follows a track faster than PEG notation.

**Craft notes**

- Round shapes are typed as they are, and square ones stand for a rule or a token. What repeats is a loop above the track, and what may be skipped is a branch below it, each with its word: "again", "optional".
- One new branch, in green with the ring. The rest of the rule is gray.
- A line of real code under the track shows what the branch lets through.

### `options`

`options.scene.html`

[perf(build): remove preload link listeners on settle](https://github.com/vitejs/vite/pull/23922) (merged 2026-10-30, +37 −6)

**What it does.** Vite adds two listeners to the `<link>` that preloads a stylesheet, and the link stays in the page. Neither listener was ever removed, so they kept the code around them in memory. Now one handler serves both events and removes both when either fires.

**Why this technique.** The first thing a reviewer asks is why not `{ once: true }`. The description answers, and lists one more way that lost. Three cards side by side let the reader see the answer.

**Craft notes**

- Every option and every reason is written down in the pull request, and the caption says where. When nobody wrote an alternative down, there is no picture: an invented one is a straw man.
- The same question on every card, "what is left on the link?", with the same two chips. Where the question does not apply, a few words stand in their place. The reader compares states, not sentences.
- The chosen card stands in the middle with the ring and the word "chosen". The others are dashed and not red, since they were not in the code.
- One short reason a card, in the author's meaning. Keep it to three options.

### `sweep`

`sweep.scene.html`

[chore: replace deprecated datetime.utcnow()/utcfromtimestamp()](https://github.com/apache/superset/pull/41502) (merged 2026-07-20, +71 −38), and [the one that fixed what it missed](https://github.com/apache/superset/pull/45697) (merged 2026-10-25, +9 −9)

**What it does.** The first pull request replaces `datetime.utcnow()`, which is deprecated, in 27 places. Three columns pass the function without calling it, `default=datetime.utcnow`, so a search for calls did not find them. The second one did.

**Why this technique.** The diff has 27 lines that say the same thing, and a reader needs to read one. What the reader cannot see in a diff is a place that is not in it, and that is the part worth drawing.

**Craft notes**

- The edit once, at the top. The places are small gray chips with a count, since nobody needs to read them.
- Three groups by what happened: got the edit, left on purpose, and missed. The last two say why in a few words.
- The missed line is written out, because the reason is in it: it has no parentheses.
- The missed places come from a search of the repository at the merge commit, not from the diff. The caption says where and for what. Open each hit before you call it missed: a wrong search gives false comfort.
- Count the places in the diff. The description says "~29", and the diff has 27, and one `utcfromtimestamp` with an edit of its own, which is left to the prose.

### `code-path`

`code-path.scene.html`

[fix(http-adapter): add allowAbsoluteUrls to path building](https://github.com/axios/axios/pull/6810) (merged 2025-03-07, +1 −1)

**What it does.** An app could tell axios to keep every request on its own server, but the adapter for Node never handed that option to the function that checks it. A full URL still went to the other host.

**Why this technique.** The diff is one argument on one line, and alone it says nothing. The app's call before it and the check after it say what the argument does.

**Craft notes**

- Three snippets in the order they run: where the value is set, the line that dropped it, and the line that needed it. The same value is marked in each.
- Only one snippet is in the diff, and it says so. The check is read at the merge commit, with its file and line, so a reader can open it. The app's code is the example in the issue, and its label says that.
- Skip the calls that only pass the whole config along. A path of seven snippets is a stack trace.
- End with what comes out, before and after, for the input in the first snippet. Say where that holds: here only in Node, since the adapters for browsers were fixed three days later.
- The same picture traces input to the line that now stops it. Say what makes the value safe there.

### `cause-chain`

`cause-chain.scene.html`

[Roll back to savepoint on concurrency errors in nested transactions](https://github.com/laravel/framework/pull/62248) (merged 2026-10-30, +35 −0)

**What it does.** When a nested transaction meets a lock wait timeout, Laravel now sends `ROLLBACK TO SAVEPOINT` before it throws. Before, it only counted one level down, so an app that caught the error went on to commit the writes made before the timeout.

**Why this technique.** The timeout and the wrong stock are far apart, and neither is the bug. A chain from the first event to the last tells that story, and the fork shows the one link that the fix changes.

**Craft notes**

- Draw the shared steps once, in gray, and fork at the link the fix cuts. Both endings stand one above the other, so the reader compares two boxes and nothing else.
- Every box has a fact from the pull request: the third item, the timeout, the SQL its test expects, what the commit keeps. A link that no code, test, or report backs is a guess, and one guess spoils the chain.
- Four links are enough. The hero is the arrow into the new step, not the good ending: the ending follows from it.
- Do not call the timeout the root cause. It is normal, and the missing rollback is the bug.

### `nesting`

`nesting.scene.html`

[Automatically delay Active Job enqueues to after commit](https://github.com/rails/rails/pull/51426) (merged 2024-04-03, +237 −15)

**What it does.** A job that is enqueued inside a database transaction now joins the queue after the commit. Before, a worker could pick it up while the record it needs was not saved yet. The pull request makes this the default for Rails 7.2, and a job or its queue can opt out.

**Why this technique.** The app's code does not change, and the job still joins the queue once. What changed is on which side of the commit it does so. A box with an edge has two sides, and one thing crosses it.

**Craft notes**

- The box is the transaction, and its lower edge is the commit. Its name and the word "commit" sit on the edge itself.
- The app's two lines stay in the box on both sides, in gray. Only the thing that moved has color, with the same words before and after.
- Under each box, what follows from it, in the terms of the pull request: `RecordNotFound`, and what happens on a rollback. The caption names the case in which both are true: the defaults, and the kind of queue.
- Two or three boxes deep is the limit. For more layers draw a list from the outside in, and mark the one that moved.
- It also fits the order of middleware, and what a retry, a `try`, or a cache wraps.

### `held`

`held.scene.html`

[Reduce lock held duration in ConcurrencyLimitingRequestThrottler](https://github.com/apache/cassandra-java-driver/pull/1957) (merged 2024-09-13, +206 −36)

**What it does.** The driver called a request's callback while it held the throttler's lock, so a slow callback kept every other request from starting, or even from joining the queue. It now notes that the call is due, lets the lock go, and then makes it.

**Why this technique.** The question about any lock is which lines run under it. A bar beside the code, from the line that takes the lock to the line that lets it go, answers that on the real listing.

**Craft notes**

- One bar with one name, "lock held", and the slow line tinted. The reader checks one thing: does the bar cover the line?
- Trim the method to the branch that changed, and mark every cut with "…", even a log call, so that nobody takes the listing for the whole. The other branches, and the methods that changed the same way, are for the prose.
- Every line that stays is the pull request's own, so the picture can be checked against the diff.
- It fits anything taken and given back: a transaction, a connection, a file, a listener. For a missing release, let the bar run off the end of the listing.

### `index-range`

`index-range.scene.html`

[Add a dag_run index on (dag_id, run_after)](https://github.com/apache/airflow/pull/74481) (merged 2026-10-27, +53 −2)

**What it does.** The page of a Dag asks for its latest run. No index kept the runs of one Dag in time order, so Postgres often walked the index on `run_after` back through the newer runs of every other Dag. With an index on `dag_id` and then `run_after`, that run is the first one it reads.

**Why this technique.** There is one query before and one after, so counting queries shows nothing. The saving is in the rows that one query reads, and the rows in the order of each index show it.

**Craft notes**

- The query stands above both lists. Tint the rows that are read, and put a bracket beside them with the count.
- Sort each list by all the columns of its index, in the direction that the query reads. This one reads backward, so in the new index the names run backward too: `sync_users`, `old_report`, `mailer`.
- Give the Dag three runs in the new index. With one run, nobody sees what the second column is for.
- The rows are made up and the caption says so. The counts are the pull request's own, about 2.8 million and 1, for one of the cases it measured, and the caption names that case.
- Say what the index allows. Give a time only when the pull request measured one, since the database may choose another plan.

### `cells`

`cells.scene.html`

[fix: fetch blob with range off-by-one error](https://github.com/nodejs/undici/pull/4643) (merged 2025-10-26, +14 −1)

**What it does.** Node's `fetch` of a `blob:` address with `Range: bytes=1-3` returned two bytes, not three. The last number of a range counts as part of it, and the last number of `slice` does not, so the code now adds 1.

**Why this technique.** The whole change is `+ 1`. Written out, "inclusive" and "exclusive" make the reader stop and count. In a row of cells the bracket is one cell too short, and nobody has to count.

**Craft notes**

- The cells hold the value of the pull request's own test, `hello world`, with the index over each. The same row twice, and only the bracket differs.
- The call is written with the numbers of the example, `slice(1, 3)`, not with the names of the variables, so the reader can check it against the cells.
- The cell in question has the ring in both rows. Under it, one word: "lost" before, and after it the bracket covers it.
- About ten cells fit half a desktop and a phone. Cut the middle of a longer row with "…".
- It fits any position in a sequence: a page that a new row shifts, a queue that wraps, a cursor saved too early, a character cut in two.

### `exchange`

`exchange.scene.html`

[Update OpenAI error response to upstream format](https://github.com/vllm-project/vllm/pull/22099) (merged 2025-08-07, +73 −67)

**What it does.** vLLM copies OpenAI's API, and OpenAI had moved the fields of an error into an `error` object. vLLM now does the same, and `"object": "error"` is gone. The status stays 400.

**Why this technique.** The diff edits a response class and every route that returns it. What a caller has to know is in the reply, so the picture is the reply, as a client gets it.

**Craft notes**

- The request once, at the top, then the two replies side by side. The status is on both, in gray, because it did not change.
- Fields that only moved stay black: they are the same four lines, one level deeper. Red and green mark what went and what came, and nothing else.
- Both bodies are the pull request's own example, with the long message cut by "…".
- Under each reply, how a client reads the message. That is the line of code a caller has to change.
- Fold the long parts that stay the same to `{…}`. When a reply feeds the next request, such as a cursor, show both requests and mark the value in each.

### `decision-table`

`decision-table.scene.html`

[Remove Endpoints write access from aggregated edit role](https://github.com/kubernetes/kubernetes/pull/103704) (merged 2021-07-20, +1 −2)

**What it does.** One word leaves a list of resources, and two roles lose a right: in new clusters, `edit` and `admin` still read `endpoints` but no longer write them.

**Why this technique.** The answer depends on two things, the role and the resource. A grid with one on each side shows every answer, and that all but two stayed as they were.

**Craft notes**

- Show the right that results, not the rule that changed. The diff changes a rule that `edit` collects, and `admin` collects `edit`, so both cells were worked out from the rules at the merge commit.
- Words in every cell, "read, write" or "nothing", so that color only repeats them. The lost right is struck where it was.
- Choose rows that say something: one like the changed one (`services`), one that a role may not see at all (`secrets`), and one that only the strongest role has (`rolebindings`). Twenty more would say nothing new.
- It fits any answer that depends on two lists: a version by a platform, an event by a state. Four by four is about the limit on a phone.

### `focus-order`

`focus-order.scene.html`

[Put the mobile tab bar after the page content in focus order](https://github.com/home-assistant/frontend/pull/56002) (merged 2026-11-19, +20 −8)

**What it does.** On a narrow screen the tab bar is at the bottom, but it came before the content in the page's markup. The Tab key went from the header down to the tabs and back up. The bar now comes last in the markup too.

**Why this technique.** Its author writes "No visual change", so two screenshots would be the same picture. What changed is the path, so the path is drawn beside the screen.

**Craft notes**

- Draw the screen once, in gray and without detail, and use it on both sides. Everything in color is the thing that a sighted reader does not see.
- Numbered stops beside the parts, joined in order. A path that jumps shows it with long red arrows that run past the parts in between, and a good one is a straight line.
- Take the order from the markup, `tabindex`, and the focus calls in the diff, or press the Tab key in the running app.
- The same picture fits names read aloud and hover zones: the plain screen, with the hidden part written over it. Show one kind of hidden thing at a time.

## Micro-worlds

### `swipe`

`swipe.micro.html`

[feat(theme): improve color system](https://github.com/vuejs/vitepress/pull/2797) (merged 2023-08-19, +467 −395)

**What changed.** Two changes, a day apart. The commit `13343c9` made the pair `github-light` and `github-dark` the default in place of `material-theme-palenight`, so on a light page the code block, `#161618` until then, turned light. This pull request then took its fill from the page's own colors (`--vp-c-bg-alt`). The picture shows the block before both and after both.

**Why a swipe.** The code stays in its place and only its colors change, so the two halves of one listing line up at the bar.

**Craft to copy**

- **Swipe what stays in place.** Where a restyle moves things, the halves do not meet at the bar, and that reads as a fault. Draw it side by side, as `screen` does.
- **The picture is the control.** The bar is dragged on the block itself, anywhere on it. The slider in the controls does the same from the keyboard.
- **It opens with the bar in the middle**, so both versions show before the reader drags, and a line under the block says what changed. The page stays light in the reader's dark theme, since the block changed on light pages.
- **One listing, drawn twice.** The script clones it, so the two can differ only in the colors of their tokens, which are the themes' own. It is real text, clipped at the bar, and stays sharp at any size.
- **Fade is the second mode.** It shows a small change of color in place.

### `trace-player`

`trace-player.micro.html`

[sindresorhus/p-retry#96 · options.shouldConsumeRetry](https://github.com/sindresorhus/p-retry/pull/96) (+446 −70, merged 2025-10-09)

**What changed.** A new `shouldConsumeRetry(context)` hook lets a failure retry without using up `retries` or growing the backoff. The loop now counts `retriesConsumed`, and `retriesLeft` and `calculateDelay` follow that count instead of `attemptNumber`.

**Why a trace.** The change is about which counter moves on which line. The reader has to watch `attemptNumber`, `retriesConsumed`, and `retriesLeft` drift apart one step at a time, and see that a failure that doesn't count also skips the `setTimeout`. The run is the one in the PR's test "skipped attempts do not impact backoff".

**Craft to copy**

- **Record first, then play it back.** The model runs once and calls `emit(line, from, to, label, why, changedState)` on each line that matters. The step buttons and the scrubber only pick an index into that array, so the code highlight, the state cards, the arrow, and the run strip always agree. Cards whose value changed on this step are tinted.
- **The outcome is on screen at rest.** Between the actors and the code sits the whole run on the old code, dashed, as a strip of attempts with each gap scaled to its wait, and under it the same run on the new code. Each strip has the full width, so neither wraps. Before any stepping, the reader sees "4 attempts" against "5 attempts, #1 free, waits 100/200/400". The current attempt gets a ring, and the page opens on the step where the new hook returns `false`.
- **Messages are arrows between the real boxes.** Each arrow is measured with `getBoundingClientRect`, so it survives the phone layout, where it runs down the gap between the cards. It starts at its sender and is labeled with what it carries (`context`, `false`, `100 ms`). The hero actor, the new hook, is green, with the ring and the thicker arrow. Code lines show the change grammar as fills (green added, amber changed, red removed), an ellipsis and a signature mark where the second function begins, and a dark bar marks the line that runs, so "the line that runs" and "the line the PR added" read together.

### `before-after`

`before-after.micro.html`

[date-fns/date-fns#2616 · `intervalToDuration` fix for end of month calculations](https://github.com/date-fns/date-fns/pull/2616) (+205 −52, merged 2022-02-07)

**What changed.** `intervalToDuration` now steps forward from `start` with `add()` and calls `differenceInMonths(end, remainingMonths)`. Before, it used `sub()` and `differenceInMonths(remainingMonths, dateRight)`. It also throws a `RangeError` when start is after end, where before it turned the interval around with `sign` and `Math.abs`.

**Why a twin.** The fix swaps which date goes first into a helper that isn't symmetric. Nothing in the diff looks wrong on its own. Only the same interval run through both versions, row by row, shows where they part (`months`: 0 against 1 for Aug 31 → Sep 30) and why: `differenceInMonths`'s end-of-month rules look at `dateLeft`, which used to be the start date and is now the end date. The presets are the PR's test cases (issues 2611, 1778, 2910, 2470, and start after end).

**Craft to copy**

- **Mirror the two versions around a shared spine.** Old code goes on the left and new code on the right, on two plain cards tagged Before and After, and the variable names run down the middle. Each row is then one comparison: the code, small, and the value it made. A value that differs is amber, and only the first one (the cause) gets the ring and the large size, so the eye skips the downstream rows that differ as a result. What a caller gets back, the last row, has the fill too.
- **Compute the explanation instead of writing it.** The model's `differenceInMonths` logs the branches it takes (the late-February rule, where `dateLeft` lands, the last-day-of-month rule). A prose row renders that log for each side: "dateLeft is Aug 31, 2021, the start date… lands on Oct 1, 2021, after Sep 30, 2021: the last month is not full. 1 − 1 = 0". It stays true for any dates the reader picks.
- **Help the reader find the inputs that differ.** Both models run on every start date in the year against the next 367 end dates, drawn as a 12 × 31 heat calendar. The 29th–31st columns and Feb 28 light up: "73 of 133,955 intervals differ". A second calendar shows which end dates differ for the chosen start. Clicking a cell sets the input, so the reader can move from the pattern to a single case in one click.

### `race-lab`

`race-lab.micro.html`

[vercel/swr#1970 · Fix race conditions related to optimistic UI](https://github.com/vercel/swr/pull/1970) (+76 −9, merged 2022-05-15, fixes #1965)

**What changed.** A second optimistic `mutate` can start while the first is still in flight. When that happens, the second now remembers the data from before any optimistic write (the new `_o` field) as its rollback target. Before, it remembered whatever was on screen, which was the first mutation's optimistic value. So when both requests failed, the page kept showing data that never saved.

**Why a race lab.** The bug exists only when the two requests overlap. Drag "#2 starts at" past "#1 fails after" and the phantom value disappears. Shorten #2 so it fails first, and the new code drops #1's optimistic value while #1 is still in flight. Turn off `revalidate` and the phantom stays for good. The timing is the lesson, so the timing is the controls. Defaults come from the PR's test: data 0, optimistic 1 and 2, #2 starts at 10 ms, each request fails after 20 ms, and the refetch returns 0 after 20 ms.

**Craft to copy**

- **Simulate the race; don't hand-draw it.** A small discrete-event loop runs the transcribed old and new `internalMutate`, plus the hook's revalidation discard rules, on the same inputs. Timers are ordered by time, then by when they were set, as `setTimeout` orders them, and a `getTimestamp` counter works like SWR's. The lanes are drawn from the loop's log, so every slider position shows what the code would do, including cases the author never thought of.
- **Mark the hazards in the lanes themselves.** The overlap window is shaded amber. A discarded request is dashed and gray. The lane names the request, so its bar carries no word for the shading to cut. A value on the page that no in-flight request explains is red. Each lane's caption states its outcome with numbers ("POST fails at 30 ms: rolls back to 1 before, 0 after"; "1 for 20 ms after both POSTs failed"), so the picture reads at rest without a closing banner.
- **Rest on the moment that matters.** The playhead stops where the phantom first appears (30 ms by default), and the two page windows show what the user sees at that moment: `data: 1` in red against `data: 0`. The sweep plays once on load and then holds. Clicking the timeline moves the playhead, so the reader can inspect any instant.

### `state-explorer`

`state-explorer.micro.html`

**PR:** [prisma/prisma-engines#3391](https://github.com/prisma/prisma-engines/pull/3391), "qe: improve error messages for closed transactions" (Apache-2.0, 247 changed lines)

**The change.** Before, the cache of closed transactions stored `()`, so every refused call said "cannot be executed on a closed transaction.." (with the double period). Now it stores how the transaction closed (`ClosedTx::Committed`, `RolledBack`, or `Expired { start_time, timeout }`), so a query, commit, or rollback on a closed transaction names its state, and an expired one also gives the timeout and how long has passed. "Transaction not found" is longer too, and the unused `CachedTx::Aborted` is gone.

**Why this technique.** You only see the change by driving a transaction into a closed state and then firing an event the engine refuses. A state explorer lets the reader reach each closed state, cause each refusal, and watch the expired message's elapsed time grow as the clock runs.

**Craft notes to copy.**

- **Show each refusal in two places.** A `✕ commit refused` badge goes on the node that refused (the where). The full error goes in the log (the what). In the log, the old message comes first, in red after the word "before", and then the new one, with the part the PR changed in amber, found by taking the common prefix of the two. Every refusal is a before/after comparison without a toggle. On a phone the log comes right under the buttons that write it.
- **Draw the states inside the structure that holds them.** Zones for the `clients` map, the `closed_txs` LRU, and "neither map" make `get_client`'s lookup order the layout itself. The changed type sits in its zone's header with the amber ring, the one hero, and the type before it in a gray line below. The removed `Aborted` variant stays visible, dashed and struck through.
- **Model what the message depends on, and start from the PR's test.** The default state replays `tx_expiration_cycle` (timeout 1000 ms, commit at 1500 ms), so the refusal is already drawn. A simulated clock plus "wait 500 ms" shows that the elapsed time is measured at the refused call. The wires are computed from the laid-out boxes with a ResizeObserver: curves on a desktop, a side bus on a phone.

### `record-bench`

`record-bench.micro.html`

**PR:** [rails/rails#43945](https://github.com/rails/rails/pull/43945), "Add `ActiveRecord::Base::normalizes`" (MIT, 292 added lines)

**The change.** `normalizes :email, with: -> email { email.strip.downcase }` wraps the attribute's type in `NormalizedValueType`. The value is normalized right after it is cast, so validations and the database see the normalized value. Finder keyword arguments get the same normalization. A SQL string does not, and `nil` is skipped unless `apply_to_nil: true`.

**Why this technique.** The change is a transformation applied stage by stage to one record's values. Its surprises (a keyword lookup matches but a SQL string with the same text does not, and `nil` passes through) only land when the reader types their own messy value and watches which stage changes it and which one rejects it.

**Craft notes to copy.**

- **Make the invisible visible.** Whitespace is drawn as glyph pills (`␣`, `\n`, `\t`). The normalize cell is a character diff of its input: removed characters struck through in red, characters whose case changed in amber, and a count ("2 removed, 23 lowercased").
- **Draw only the stages that change the value.** The cast and the validations change nothing, so a sentence under the lanes names the validations, and the stages left have room for a whole value on one line. The eye goes to the ringed green normalize column, the stored row, and the database verdict.
- **Add a lookup lane under the record lanes, on the same stage columns.** The keyword finder visibly passes through the same stages, and the SQL-string form hatches the normalizer out and ends in a red `false`. The inputs are Ruby literals (`"…\n"`, `nil`), typed as they would be in a console, which opens the `nil` branch. The defaults are the PR's own CHANGELOG example.
