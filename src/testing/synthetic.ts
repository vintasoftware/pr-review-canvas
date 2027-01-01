// Synthetic PR data shared by server tests: one small diff with the shapes the collector must
// handle, the GitHub payloads that describe it, and an artifact that layers it.
import { marksOf } from '../../static/js/progress.js'
import { type ReviewArtifact, TEXT_CAPS } from '../contract/review-artifact.js'
import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../git/diff-collector.js'
import type { CliResponse } from '../host/client.js'
import { artifactToModelOutput, normalize } from '../review/normalize.js'
import {
  createFakeGh,
  createFakeGit,
  type FakeGh,
  type FakeGhOptions,
  type FakeGit,
  ghHandler,
  ghJson,
  ghPost,
} from './fakes.js'

export const HEAD_SHA = 'a'.repeat(40)
export const BASE_SHA = 'b'.repeat(40)

export const SYNTHETIC_DIFF = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,4 +1,5 @@',
  " import { a } from './a'",
  "+import { b } from './b'",
  ' export function run() {',
  '-  return a()',
  '+  return a() + b()',
  ' }',
  '@@ -10,3 +11,4 @@ export function other() {',
  '   const x = 1',
  '+  const y = 2',
  '   return x',
  ' }',
  'diff --git a/src/new.ts b/src/new.ts',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/src/new.ts',
  '@@ -0,0 +1,2 @@',
  '+export const fresh = true',
  '+// </script><script>alert(1)</script>',
  'diff --git a/src/gone.ts b/src/gone.ts',
  'deleted file mode 100644',
  'index 4444444..0000000',
  '--- a/src/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-export const old = 1',
  '-// bye',
  '\\ No newline at end of file',
  'diff --git a/src/old-name.ts b/src/new-name.ts',
  'similarity index 90%',
  'rename from src/old-name.ts',
  'rename to src/new-name.ts',
  'index 5555555..6666666 100644',
  '--- a/src/old-name.ts',
  '+++ b/src/new-name.ts',
  '@@ -1,2 +1,2 @@',
  '-export const name = "old"',
  '+export const name = "new"',
  ' export const keep = 1',
  'diff --git a/assets/logo.png b/assets/logo.png',
  'index 7777777..8888888 100644',
  'Binary files a/assets/logo.png and b/assets/logo.png differ',
  'diff --git a/bin/run.sh b/bin/run.sh',
  'old mode 100644',
  'new mode 100755',
  'diff --git a/src/app.test.ts b/src/app.test.ts',
  'index 9999999..aaaaaaa 100644',
  '--- a/src/app.test.ts',
  '+++ b/src/app.test.ts',
  '@@ -1,3 +1,4 @@',
  " import { run } from './app'",
  " test('runs', () => {",
  '-  expect(run()).toBe(1)',
  '+  expect(run()).toBe(3)',
  '+  expect(run()).not.toBe(1)',
  ' })',
  '',
].join('\n')

export const SYNTHETIC_FILES = parseUnifiedDiff(SYNTHETIC_DIFF)

export const SYNTHETIC_BLOBS: Record<string, string> = {
  [`${HEAD_SHA}:src/app.ts`]: [
    "import { a } from './a'",
    "import { b } from './b'",
    'export function run() {',
    '  return a() + b()',
    '}',
    '',
    '',
    '',
    '',
    '',
    'export function other() {',
    '  const x = 1',
    '  const y = 2',
    '  return x',
    '}',
    '',
  ].join('\n'),
  [`${BASE_SHA}:src/app.ts`]: "import { a } from './a'\nexport function run() {\n  return a()\n}\n",
  [`${HEAD_SHA}:src/new.ts`]: 'export const fresh = true\n// </script><script>alert(1)</script>\n',
  [`${BASE_SHA}:src/gone.ts`]: 'export const old = 1\n// bye',
  [`${HEAD_SHA}:src/new-name.ts`]: 'export const name = "new"\nexport const keep = 1\n',
  [`${BASE_SHA}:src/old-name.ts`]: 'export const name = "old"\nexport const keep = 1\n',
  [`${HEAD_SHA}:bin/run.sh`]: '#!/bin/sh\n',
  [`${BASE_SHA}:bin/run.sh`]: '#!/bin/sh\n',
  [`${HEAD_SHA}:src/app.test.ts`]:
    "import { run } from './app'\ntest('runs', () => {\n  expect(run()).toBe(3)\n  expect(run()).not.toBe(1)\n})\n",
  [`${BASE_SHA}:src/app.test.ts`]:
    "import { run } from './app'\ntest('runs', () => {\n  expect(run()).toBe(1)\n})\n",
}

export const GH_PULL = {
  number: 42,
  title: 'feat: add b',
  body: 'Adds `b()` to the run path.\n\nSee src/app.ts:4 for the change.',
  html_url: 'https://github.com/acme/widgets/pull/42',
  state: 'open',
  draft: false,
  updated_at: '2026-09-09T09:00:00Z',
  merged: false,
  additions: 7,
  deletions: 5,
  changed_files: 7,
  user: { login: 'octocat' },
  base: { ref: 'main' },
  head: { ref: 'feat/b', sha: HEAD_SHA },
}

export const GH_REVIEW_COMMENTS = [
  {
    id: 1001,
    user: { login: 'reviewer' },
    body: 'Why not `a() * b()`?',
    path: 'src/app.ts',
    line: 4,
    original_line: 4,
    side: 'RIGHT',
    commit_id: HEAD_SHA,
    created_at: '2026-09-09T10:00:00Z',
    html_url: 'https://github.com/acme/widgets/pull/42#discussion_r1001',
  },
  {
    id: 1002,
    user: { login: 'octocat' },
    body: 'Sum is what the spec says.',
    path: 'src/app.ts',
    line: 4,
    original_line: 4,
    side: 'RIGHT',
    commit_id: HEAD_SHA,
    in_reply_to_id: 1001,
    created_at: '2026-09-09T10:05:00Z',
    html_url: 'https://github.com/acme/widgets/pull/42#discussion_r1002',
  },
  {
    id: 1003,
    user: null,
    body: 'Outdated remark',
    path: 'src/app.ts',
    line: null,
    original_line: 2,
    side: 'LEFT',
    start_line: 1,
    commit_id: 'c'.repeat(40),
    created_at: '2026-09-08T10:00:00Z',
    html_url: 'https://github.com/acme/widgets/pull/42#discussion_r1003',
  },
]

export const GH_ISSUE_COMMENTS = [
  {
    id: 2001,
    user: { login: 'ci-bot[bot]' },
    body: 'Coverage 99%',
    created_at: '2026-09-09T11:00:00Z',
    html_url: 'https://github.com/acme/widgets/pull/42#issuecomment-2001',
  },
  {
    id: 2002,
    user: { login: 'reviewer' },
    body: null,
    created_at: '2026-09-09T12:00:00Z',
    html_url: 'https://github.com/acme/widgets/pull/42#issuecomment-2002',
  },
]

/** A change to `docs/relatório.md`, with its name as git and GitHub write it in a diff. */
export const ACCENTED_DIFF = [
  'diff --git "a/docs/relat\\303\\263rio.md" "b/docs/relat\\303\\263rio.md"',
  'index 1111111..2222222 100644',
  '--- "a/docs/relat\\303\\263rio.md"',
  '+++ "b/docs/relat\\303\\263rio.md"',
  '@@ -1 +1 @@',
  '-um',
  '+dois',
  '',
].join('\n')

/** The login behind the fake token, and what `gh api -i repos/acme/widgets` reports about it. */
export const GH_USER = { login: 'octocat' }

export const GH_REPO_RESPONSE: CliResponse = {
  status: 200,
  headers: { 'x-oauth-scopes': 'gist, read:org, repo', 'content-type': 'application/json' },
  body: {
    private: true,
    permissions: { admin: false, maintain: false, pull: true, push: true, triage: true },
  },
}

export const GH_THREADS_PAGE = {
  repository: {
    pullRequest: {
      reviewThreads: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [
          {
            isResolved: true,
            comments: { nodes: [{ databaseId: 1001 }, { databaseId: 1002 }, { databaseId: null }] },
          },
        ],
      },
    },
  },
}

export function syntheticArtifact(): ReviewArtifact {
  const files = SYNTHETIC_FILES.map(toFileEntry)
  return {
    version: 1,
    pr: {
      number: 42,
      title: GH_PULL.title,
      body: GH_PULL.body,
      author: 'octocat',
      url: GH_PULL.html_url,
      state: 'open',
      draft: false,
      updatedAt: '2026-09-09T09:00:00Z',
      baseRef: 'main',
      headRef: 'feat/b',
      headSha: HEAD_SHA,
      mergeBaseSha: BASE_SHA,
      additions: 7,
      deletions: 5,
      changedFiles: 7,
      repo: { owner: 'acme', name: 'widgets' },
    },
    files,
    summary: 'Before, `run()` returned `a()`. After, it adds `b()`, see [app.ts](#hunk:src/app.ts#1).',
    risk: [{ label: 'schema', source: 'config' }],
    layers: [
      {
        id: 'run-path',
        key: 'run-path',
        title: 'Run path',
        rationale: 'The change to `run()` and its test. See [line 4](#line:src/app.ts:4).',
        decisions: 'Sum over product, see [app.ts](#hunk:src/app.ts#1).',
        checkByHand: 'Run the app once and confirm the total.',
        kind: 'layer',
        risk: [{ label: 'schema', source: 'config' }],
        tests: [
          { behavior: 'run() adds b()', status: 'covered', testPath: 'src/app.test.ts' },
          {
            behavior: 'other() returns x',
            title: 'other() returns x',
            status: 'missing',
            note: 'y is unused',
            audience: 'author',
            anchor: { path: 'src/app.ts', line: 1, side: 'new' },
          },
          { behavior: 'binary asset', status: 'not-needed' },
        ],
        files: [
          {
            path: 'src/app.ts',
            hunks: ['src_app_ts#1'],
            isTest: false,
            note: 'Read the return first.',
            annotations: [{ side: 'new', startLine: 3, endLine: 4, text: 'The sum is the whole change.' }],
          },
          { path: 'src/new-name.ts', hunks: ['src_new_name_ts#1'], isTest: false, annotations: [] },
          { path: 'src/app.test.ts', hunks: ['src_app_test_ts#1'], isTest: true, annotations: [] },
        ],
      },
      {
        id: 'other',
        key: 'other',
        title: 'Other changes',
        rationale: 'Second hunk, new file, deletion.',
        kind: 'other',
        risk: [],
        tests: [],
        files: [
          { path: 'src/app.ts', hunks: ['src_app_ts#2'], isTest: false, annotations: [] },
          { path: 'src/new.ts', hunks: ['src_new_ts#1'], isTest: false, annotations: [] },
          { path: 'src/gone.ts', hunks: ['src_gone_ts#1'], isTest: false, annotations: [] },
        ],
      },
    ],
    points: [
      {
        id: 'p-1',
        fingerprint: 'fp-1',
        kind: 'decision',
        level: 'decide',
        impact: 'high',
        title: 'Sum instead of product',
        path: 'src/app.ts',
        line: 4,
        side: 'new',
        body: 'Look at the operator because the spec is ambiguous; if the spec says sum, this is fine.',
        layerId: 'run-path',
        origin: 'model',
        audience: 'reviewer',
      },
      {
        id: 'p-2',
        fingerprint: 'fp-2',
        kind: 'tests',
        level: 'check',
        title: 'other() has no test',
        path: 'src/app.ts',
        line: 13,
        body: 'The layer marks "other() returns x" as missing.',
        layerId: 'other',
        origin: 'tests',
        audience: 'author',
      },
      {
        id: 'p-3',
        fingerprint: 'fp-3',
        kind: 'debt',
        level: 'fyi',
        title: 'Deleted file had no owner',
        path: 'src/gone.ts',
        line: 1,
        side: 'old',
        body: 'Nothing imports it any more.',
        layerId: 'other',
        origin: 'model',
        audience: 'author',
      },
    ],
    background: [],
    generatedAt: '2026-09-10T11:00:00.000Z',
    generator: { agent: 'claude', model: 'claude-opus-4-1', harness: 'claude-code', attempts: 1 },
    source: 'local',
  }
}

/** The marks of the synthetic canvas's layer "Run path", one for each of its files. */
export const RUN_PATH_MARKS = marksOf(syntheticArtifact().layers[0]!.files, syntheticArtifact().files)
/** The first of them: the chunk of `src/app.ts` that the layer shows. */
export const APP_MARK = RUN_PATH_MARKS[0]!

/**
 * A canvas whose titles carry Markdown, as a generator writes them: the run path layer names code,
 * the Other layer bolds a word, and the decision point does both.
 */
export function withMarkdownTitles(artifact: ReviewArtifact): ReviewArtifact {
  const titled: Record<string, string> = { 'run-path': 'Run `path`', other: 'Other **changes**' }
  return {
    ...artifact,
    layers: artifact.layers.map(l => ({ ...l, title: titled[l.id] ?? l.title })),
    points: artifact.points.map(p => (p.id === 'p-1' ? { ...p, title: '`run()` sums **twice**' } : p)),
  }
}

/**
 * The synthetic canvas as publish writes it: the generator's output run through `normalize`, so the
 * point the missing test adds sits on the entry's anchor, in the entry's layer, after the decision
 * on the same chunk.
 */
export function publishedSyntheticArtifact(): ReviewArtifact {
  const artifact = syntheticArtifact()
  return normalize(artifactToModelOutput(artifact), {
    pr: artifact.pr,
    files: artifact.files,
    patches: toPatchMap(SYNTHETIC_FILES),
    highRisk: [],
    caps: TEXT_CAPS,
    generatedAt: artifact.generatedAt,
    generator: artifact.generator,
  })
}

/**
 * A clone that holds PR #42: the head and base refs, the diff between them, and the file blobs.
 * `content` swaps the diff and blobs for a variant of the PR, which keeps the same refs.
 */
export function gitFor42(
  content: { diff: string; blobs: Record<string, string> } = { diff: SYNTHETIC_DIFF, blobs: SYNTHETIC_BLOBS }
): FakeGit {
  return createFakeGit({
    refs: { 'refs/pull/42/head': HEAD_SHA, 'refs/heads/main': BASE_SHA, main: BASE_SHA, 'feat/b': HEAD_SHA },
    mergeBases: { [`refs/pr/42/base..${HEAD_SHA}`]: BASE_SHA, [`main..${HEAD_SHA}`]: BASE_SHA },
    diffs: { [`${BASE_SHA}..${HEAD_SHA}`]: content.diff },
    blobs: content.blobs,
    authors: { [HEAD_SHA]: 'octocat' },
    topLevel: '/repo',
  })
}

/** GitHub as seen through gh for PR #42: the pull, both comment lists, and one resolved thread. */
export function ghFor42(extra: FakeGhOptions = {}): FakeGh {
  return createFakeGh({
    ...extra,
    routes: {
      user: ghJson(GH_USER),
      'repos/acme/widgets/pulls/42': ghJson(GH_PULL),
      'repos/acme/widgets/pulls/42/comments': ghJson(GH_REVIEW_COMMENTS),
      'repos/acme/widgets/pulls/42/reviews': { kind: 'json' as const, body: [] },
      'repos/acme/widgets/issues/42/comments': ghJson(GH_ISSUE_COMMENTS),
      ...extra.routes,
    },
    rawRoutes: { 'repos/acme/widgets': GH_REPO_RESPONSE, ...extra.rawRoutes },
    graphql: extra.graphql ?? [GH_THREADS_PAGE, GH_THREADS_PAGE, GH_THREADS_PAGE],
  })
}

export const CANVAS_COMMENT = {
  id: 6001,
  user: { login: 'octocat' },
  body: 'canvas',
  created_at: '2026-09-10T12:00:00Z',
  html_url: 'https://github.com/acme/widgets/pull/42#issuecomment-6001',
}

/** The pull request on GitHub, whose comments every clone given this fake reads and writes. */
export function sharedGithub(now: () => Date, postRoutes: FakeGhOptions['postRoutes'] = {}) {
  const comments = new Map<number, typeof CANVAS_COMMENT>()
  const pull = { ...GH_PULL, head: { ...GH_PULL.head } }
  const save = ghPost(body => {
    const saved = { ...CANVAS_COMMENT, ...(body as object), updated_at: now().toISOString() }
    comments.set(saved.id, saved)
    return saved
  })
  const forge = ghFor42({
    routes: {
      'repos/acme/widgets/pulls/42': ghHandler(() => pull),
      'repos/acme/widgets/issues/42/comments': ghHandler(() => [...comments.values()]),
    },
    postRoutes: {
      'repos/acme/widgets/issues/42/comments': save,
      'repos/acme/widgets/issues/comments/6001': save,
      ...postRoutes,
    },
  })
  return { forge, comments, pull }
}

/**
 * A clone with work that has no pull request: `feat/b` is checked out on BASE_SHA, `origin/HEAD`
 * points at `origin/main`, and the working tree snapshots to HEAD_SHA unless the caller says the
 * tree is clean.
 */
export function gitForLocal(opts: { snapshot?: string | null; head?: string } = {}): FakeGit {
  const head = opts.head ?? BASE_SHA
  return createFakeGit({
    refs: {
      HEAD: head,
      'origin/HEAD': BASE_SHA,
      'origin/main': BASE_SHA,
      'refs/heads/main': BASE_SHA,
    },
    symbolicRefs: { 'refs/remotes/origin/HEAD': 'origin/main' },
    mergeBases: {
      [`origin/main..${HEAD_SHA}`]: BASE_SHA,
      [`origin/main..${BASE_SHA}`]: BASE_SHA,
    },
    diffs: { [`${BASE_SHA}..${HEAD_SHA}`]: SYNTHETIC_DIFF, [`${BASE_SHA}..${BASE_SHA}`]: '' },
    blobs: SYNTHETIC_BLOBS,
    authors: { [HEAD_SHA]: 'octocat', [BASE_SHA]: 'octocat' },
    branch: 'feat/b',
    user: 'dev',
    snapshot: opts.snapshot === undefined ? HEAD_SHA : opts.snapshot,
    topLevel: '/repo',
  })
}

/**
 * SYNTHETIC_DIFF as the same branch shows it after a base merge added three lines above every
 * change: the changed lines are the same, but the hunks moved, so it is not the identical diff.
 */
export const SYNTHETIC_DIFF_MOVED_BY_BASE = SYNTHETIC_DIFF.replace(
  /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/gm,
  (_m, oldStart: string, oldLines: string, newStart: string, newLines: string) => {
    const shift = (n: string) => (n === '0' ? n : String(Number(n) + 3))
    return `@@ -${shift(oldStart)},${oldLines} +${shift(newStart)},${newLines} @@`
  }
)

/** The guide PR 42 changes in `gitFor42WithMarkdown`: one paragraph rewritten and a diagram added. */
export const MARKDOWN_BLOBS: Record<string, string> = {
  [`${BASE_SHA}:docs/guide.md`]: '# Guide\n\nInstall it with npm.\n\n- run it\n- read the output\n',
  [`${HEAD_SHA}:docs/guide.md`]:
    '# Guide\n\nInstall it with pnpm.\n\n- run it\n- read the output\n\n```mermaid\nflowchart LR\n  install --> run\n```\n',
}

export const MARKDOWN_DIFF = [
  'diff --git a/docs/guide.md b/docs/guide.md',
  'index bbbbbbb..ccccccc 100644',
  '--- a/docs/guide.md',
  '+++ b/docs/guide.md',
  '@@ -1,6 +1,11 @@',
  ' # Guide',
  ' ',
  '-Install it with npm.',
  '+Install it with pnpm.',
  ' ',
  ' - run it',
  ' - read the output',
  '+',
  '+```mermaid',
  '+flowchart LR',
  '+  install --> run',
  '+```',
  '',
].join('\n')

/** PR 42 with a Markdown guide changed too, for the rendered view of a Markdown file. */
export function gitFor42WithMarkdown(): FakeGit {
  return gitFor42({ diff: SYNTHETIC_DIFF + MARKDOWN_DIFF, blobs: { ...SYNTHETIC_BLOBS, ...MARKDOWN_BLOBS } })
}

/** The synthetic canvas with the guide of `gitFor42WithMarkdown` in its first layer. */
export function markdownArtifact(): ReviewArtifact {
  const artifact = syntheticArtifact()
  const [first, ...rest] = artifact.layers
  if (first === undefined) {
    throw new Error('the synthetic canvas has no layer')
  }
  return {
    ...artifact,
    files: [...artifact.files, ...parseUnifiedDiff(MARKDOWN_DIFF).map(toFileEntry)],
    layers: [
      {
        ...first,
        files: [
          ...first.files,
          { path: 'docs/guide.md', hunks: ['docs_guide_md#1'], isTest: false, annotations: [] },
        ],
      },
      ...rest,
    ],
  }
}
