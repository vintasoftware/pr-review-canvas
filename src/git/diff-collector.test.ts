// @vitest-environment node
import { createFakeGit } from '../testing/fakes.js'
import { BASE_SHA, HEAD_SHA, SYNTHETIC_DIFF } from '../testing/synthetic.js'
import {
  collectDiffs,
  parseBlock,
  parseUnifiedDiff,
  splitBlocks,
  toFileEntry,
  toPatchMap,
} from './diff-collector.js'

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(SYNTHETIC_DIFF)

  it('finds every file with its status, counts, key, and lang', () => {
    expect(
      files.map(f => ({
        path: f.path,
        key: f.key,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        lang: f.lang,
        oldPath: f.oldPath,
      }))
    ).toEqual([
      {
        path: 'src/app.ts',
        key: 'src_app_ts',
        status: 'modified',
        additions: 3,
        deletions: 1,
        lang: 'typescript',
        oldPath: undefined,
      },
      {
        path: 'src/new.ts',
        key: 'src_new_ts',
        status: 'added',
        additions: 2,
        deletions: 0,
        lang: 'typescript',
        oldPath: undefined,
      },
      {
        path: 'src/gone.ts',
        key: 'src_gone_ts',
        status: 'deleted',
        additions: 0,
        deletions: 2,
        lang: 'typescript',
        oldPath: undefined,
      },
      {
        path: 'src/new-name.ts',
        key: 'src_new_name_ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        lang: 'typescript',
        oldPath: 'src/old-name.ts',
      },
      {
        path: 'assets/logo.png',
        key: 'assets_logo_png',
        status: 'binary',
        additions: 0,
        deletions: 0,
        lang: undefined,
        oldPath: undefined,
      },
      {
        path: 'bin/run.sh',
        key: 'bin_run_sh',
        status: 'modified',
        additions: 0,
        deletions: 0,
        lang: 'bash',
        oldPath: undefined,
      },
      {
        path: 'src/app.test.ts',
        key: 'src_app_test_ts',
        status: 'modified',
        additions: 2,
        deletions: 1,
        lang: 'typescript',
        oldPath: undefined,
      },
    ])
  })

  it('starts each patch at its first @@ and keeps the no-newline marker', () => {
    expect(files[0]?.patch.startsWith('@@ -1,4 +1,5 @@')).toBe(true)
    expect(files[2]?.patch).toBe(
      '@@ -1,2 +0,0 @@\n-export const old = 1\n-// bye\n\\ No newline at end of file'
    )
    expect(files[4]?.patch).toBe('')
    expect(files[5]?.patch).toBe('')
  })

  it('keeps </script> in a patch as data, not markup', () => {
    expect(files[1]?.patch).toContain('</script>')
  })

  it('suffixes keys when two paths sanitize to the same key', () => {
    const diff = [
      'diff --git a/a-b.ts b/a-b.ts',
      '--- a/a-b.ts',
      '+++ b/a-b.ts',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      'diff --git a/a_b.ts b/a_b.ts',
      '--- a/a_b.ts',
      '+++ b/a_b.ts',
      '@@ -1 +1 @@',
      '-x',
      '+z',
    ].join('\n')
    expect(parseUnifiedDiff(diff).map(f => f.key)).toEqual(['a_b_ts', 'a_b_ts_2'])
  })

  it('returns nothing for an empty diff or a header without a path', () => {
    expect(parseUnifiedDiff('')).toEqual([])
    expect(parseUnifiedDiff('diff --git nonsense\n')).toEqual([])
  })
})

describe('splitBlocks and parseBlock', () => {
  it('drops text before the first diff header', () => {
    expect(splitBlocks('noise\ndiff --git a/x b/x\n--- a/x\n+++ b/x')).toEqual([
      ['diff --git a/x b/x', '--- a/x', '+++ b/x'],
    ])
  })

  it('returns null for a block without any path', () => {
    expect(parseBlock(['garbage line'])).toBeNull()
  })

  it('uses the diff header when there is no ---/+++ pair', () => {
    expect(parseBlock(['diff --git a/x/y.txt b/x/y.txt', 'old mode 100644', 'new mode 100755'])).toEqual({
      path: 'x/y.txt',
      status: 'modified',
      additions: 0,
      deletions: 0,
      patch: '',
    })
  })

  it('tells a renamed file in a folder b from one outside it, when git quotes both names', () => {
    const inFolder = [
      'diff --git a/old.ts "b/b/\\303\\251.ts"',
      'rename from old.ts',
      'rename to "b/\\303\\251.ts"',
    ]
    const outside = [
      'diff --git a/old2.ts "b/\\303\\251.ts"',
      'rename from old2.ts',
      'rename to "\\303\\251.ts"',
      '--- a/old2.ts',
      '+++ "b/\\303\\251.ts"',
      '@@ -1 +1 @@',
    ]
    expect([inFolder, outside].map(lines => parseBlock(lines)?.path)).toEqual([
      '"b/\\303\\251.ts"',
      '"\\303\\251.ts"',
    ])
  })

  it('treats a GIT binary patch as binary', () => {
    const withoutIndex = parseBlock([
      'diff --git a/i.png b/i.png',
      '--- a/i.png',
      '+++ b/i.png',
      'GIT binary patch',
    ])
    expect(withoutIndex?.status).toBe('binary')
    expect(withoutIndex?.blobIds).toBeUndefined()
    expect(
      parseBlock([
        'diff --git a/i.png b/i.png',
        'index 1111111..2222222 100644',
        'GIT binary patch',
        'index 9999999..aaaaaaa 100644',
      ])
    ).toMatchObject({ status: 'binary', blobIds: '1111111..2222222' })
  })

  it('keeps blob ids from the index line for binary blocks only', () => {
    expect(
      parseBlock([
        'diff --git a/a.png b/a.png',
        'new file mode 100644',
        'index 0000000..8888888',
        'Binary files /dev/null and b/a.png differ',
      ])
    ).toMatchObject({ status: 'binary', blobIds: '0000000..8888888' })
    expect(
      parseBlock([
        'diff --git a/a.png b/a.png',
        'deleted file mode 100644',
        'index 7777777..0000000',
        'Binary files a/a.png and /dev/null differ',
      ])
    ).toMatchObject({ status: 'binary', blobIds: '7777777..0000000' })
    expect(
      parseBlock([
        'diff --git a/old.png b/new.png',
        'similarity index 80%',
        'rename from old.png',
        'rename to new.png',
        'index 7777777..8888888 100644',
        'Binary files a/old.png and b/new.png differ',
      ])
    ).toMatchObject({ status: 'renamed', oldPath: 'old.png', blobIds: '7777777..8888888' })
    expect(
      parseBlock([
        'diff --git a/a.ts b/a.ts',
        'index 1111111..2222222 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1 +1 @@',
        '-a',
        '+b',
      ])?.blobIds
    ).toBeUndefined()
  })
})

describe('toFileEntry and toPatchMap', () => {
  const files = parseUnifiedDiff(SYNTHETIC_DIFF)

  it('builds the manifest entry with the hunk index', () => {
    expect(toFileEntry(files[0] as (typeof files)[number])).toEqual({
      path: 'src/app.ts',
      key: 'src_app_ts',
      status: 'modified',
      additions: 3,
      deletions: 1,
      lang: 'typescript',
      hunks: [
        { id: 'src_app_ts#1', header: '@@ -1,4 +1,5 @@', oldStart: 1, oldLines: 4, newStart: 1, newLines: 5 },
        {
          id: 'src_app_ts#2',
          header: '@@ -10,3 +11,4 @@ export function other() {',
          oldStart: 10,
          oldLines: 3,
          newStart: 11,
          newLines: 4,
        },
      ],
    })
    expect(toFileEntry(files[3] as (typeof files)[number]).oldPath).toBe('src/old-name.ts')
    expect(toFileEntry(files[4] as (typeof files)[number]).blobIds).toBe('7777777..8888888')
    expect(toFileEntry(files[0] as (typeof files)[number]).blobIds).toBeUndefined()
  })

  it('maps keys to patches', () => {
    const map = toPatchMap(files)
    expect(Object.keys(map)).toEqual(files.map(f => f.key))
    expect(map).toMatchObject({ src_new_ts: files[1]?.patch })
  })
})

describe('collectDiffs', () => {
  it('runs the diff through git and parses it', async () => {
    const git = createFakeGit({ diffs: { [`${BASE_SHA}..${HEAD_SHA}`]: SYNTHETIC_DIFF } })
    const files = await collectDiffs(git, BASE_SHA, HEAD_SHA)
    expect(files.map(f => f.path)).toEqual(parseUnifiedDiff(SYNTHETIC_DIFF).map(f => f.path))
    expect(git.calls).toEqual([['diff', BASE_SHA, HEAD_SHA]])
  })

  it('propagates a git failure', async () => {
    const git = createFakeGit()
    await expect(collectDiffs(git, BASE_SHA, HEAD_SHA)).rejects.toThrow(/bad revision/)
  })
})
