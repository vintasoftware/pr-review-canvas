# Coverage travels with the canvas, and pr-review never runs tests

A reviewer reading a canvas wants to know whether the tests ran the lines the pull request adds.
`publish` now reads the coverage reports the generator's checkout already has (LCOV, Cobertura
XML, or coverage.py JSON), keeps only the added lines of the changed files, and stores the result
as `coverage.json` beside `review.json`. It travels with the canvas: in the export ZIP, in the
canvas comment, and into every reader's page, where each measured line gets a square.

pr-review never runs the tests to make a report. A pull request's tests are its author's code,
and running them on a reviewer's or generator's machine would run that code with their rights. The
project makes the report, in CI, a hook, or a step its rulebook asks for; a canvas published
without one shows no coverage.

Coverage is collected at `publish`, after the model validates. A report the generator made while
writing the canvas is then included, and there is no test run to repeat when the model needs a
repair. A file that changed after the tests ran is marked stale and gets no squares: its content
must match the head commit, and the report must be newer than the file. An incremental canvas
keeps the basis canvas's coverage for a file this publish's reports do not list, when the file is
the same at both commits.

## Considered options

- **A local overlay each reader loads from their own reports.** Keeps the canvas unchanged, but
  only readers who ran the tests would see coverage, and reviewers rarely have.
- **Run the tests during `prepare` or `publish`.** Always fresh, but runs untrusted code, needs each
  stack's toolchain, and can take longer than the generation itself.
- **Download reports from CI.** Needs host APIs, tokens and artifact names per CI system; it can
  come later on top of the same `coverage.json`.
- **Collect at `prepare`.** Misses a report the generator makes while writing the canvas.

## Consequences

- The canvas grows by `coverage.json`, at most 512 KB on disk; over that, test names are left out,
  then the coverage. In the canvas comment the coverage may take a quarter of the host's size
  limit: past that the comment leaves out the test names, then the coverage, and says so under the
  comment. `publish --keep-coverage` keeps all of it, and a comment over the limit falls back to
  the ZIP to upload by hand. Coverage never stops a canvas from being shared by default.
- `coverage.json` holds repository paths, line numbers, run counts and test names, never source.
  Anyone who can read the canvas comment can read it.
- Cobertura is XML, so a report could carry entity declarations. The parser decodes no entities,
  and a report with a DTD subset or an entity declaration is refused; the bare `<!DOCTYPE>`
  Istanbul writes is removed before parsing. `fast-xml-parser` is the one new runtime dependency.
- Older pr-review versions skip the unknown ZIP entry and import the canvas without coverage.
- The `coverage` block in `pr-review.config.yml` turns collection off or names the reports, and the
  personal `showCoverage` setting hides the squares for one reader.
