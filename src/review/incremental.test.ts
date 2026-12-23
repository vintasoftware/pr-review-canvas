// @vitest-environment node
import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../git/diff-collector.js'
import type { Derived } from '../store/derived-store.js'
import { createFakeGit } from '../testing/fakes.js'
import {
  HEAD_SHA,
  SYNTHETIC_DIFF,
  SYNTHETIC_DIFF_MOVED_BY_BASE,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { fileDelta, findBasis, findResolutionSource, splitBasis } from './incremental.js'
import { pointLinesInHead, type SideText, stableLines } from './point-carry.js'
import type { CanvasIndex } from '../contract/canvas-manifest.js'
import { canvasBelongsTo, type CanvasEntry, type CanvasStore } from '../store/canvas-store.js'

const OLD = 'e'.repeat(40)
const OLDER = 'd'.repeat(40)
const FORCE_PUSHED = 'f'.repeat(40)

function derivedOf(diff: string): Derived {
  const collected = parseUnifiedDiff(diff)
  return { files: collected.map(toFileEntry), patches: toPatchMap(collected) }
}

/** The diff with one file's changed line rewritten: that file changed, the rest did not. */
const TOUCHED_APP = SYNTHETIC_DIFF.replace('+  const y = 2', '+  const y = 3')

describe('fileDelta', () => {
  it('calls a file unchanged only when its whole patch is byte-identical', () => {
    const basis = derivedOf(SYNTHETIC_DIFF)
    expect(fileDelta(basis, derivedOf(SYNTHETIC_DIFF)).changed).toEqual([])
    const touched = fileDelta(basis, derivedOf(TOUCHED_APP))
    expect(touched.changed).toEqual(['src/app.ts'])
    expect(touched.unchanged).toContain('src/app.test.ts')
    expect(touched.added).toEqual([])
    expect(touched.removed).toEqual([])
  })

  it('reads a hunk the base moved as a change, since the canvas anchors on line numbers', () => {
    const moved = fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(SYNTHETIC_DIFF_MOVED_BY_BASE))
    expect(moved.changed.length).toBeGreaterThan(0)
    expect(moved.unchanged).not.toContain('src/app.ts')
  })

  it('names the files each side has alone', () => {
    const basis = derivedOf(SYNTHETIC_DIFF)
    const head: Derived = {
      files: basis.files.filter(f => f.path !== 'src/gone.ts'),
      patches: Object.fromEntries(Object.entries(basis.patches).filter(([key]) => key !== 'src_gone_ts')),
    }
    const extra = basis.files.find(f => f.path === 'src/new.ts')
    expect(extra).toBeDefined()
    head.files.push({ ...(extra as (typeof basis.files)[number]), path: 'src/later.ts', key: 'src_later_ts' })
    head.patches['src_later_ts'] = 'whatever this file changed'
    const delta = fileDelta(basis, head)
    expect(delta.removed).toEqual(['src/gone.ts'])
    expect(delta.added).toEqual(['src/later.ts'])
  })

  it('matches the two sides by path, so two paths that sanitize alike are not confused', () => {
    // `a-b.ts` and `a_b.ts` share a sanitized key; uniqueKey separates them by their order in
    // whichever diff holds both, so the plain key names a different file on each side.
    const patch = 'whatever this file changed'
    const entry = derivedOf(SYNTHETIC_DIFF).files[0]
    if (entry === undefined) {
      throw new Error('no file')
    }
    const basis: Derived = {
      files: [{ ...entry, path: 'src/a-b.ts', key: 'src_a_b_ts' }],
      patches: { src_a_b_ts: patch },
    }
    const head: Derived = {
      files: [
        { ...entry, path: 'src/a_b.ts', key: 'src_a_b_ts' },
        { ...entry, path: 'src/a-b.ts', key: 'src_a_b_ts_2' },
      ],
      patches: { src_a_b_ts: patch, src_a_b_ts_2: patch },
    }
    const delta = fileDelta(basis, head)
    // The file the basis canvas describes is the one that kept its patch, whatever its key is now.
    expect(delta.unchanged).toEqual(['src/a-b.ts'])
    expect(delta.added).toEqual(['src/a_b.ts'])
    expect(delta.removed).toEqual([])
  })

  it('marks a replaced binary file or one missing blob ids as changed', () => {
    const basis = derivedOf(SYNTHETIC_DIFF)
    const replaced = derivedOf(SYNTHETIC_DIFF.replace('index 7777777..8888888', 'index 7777777..9999999'))
    const delta = fileDelta(basis, replaced)
    expect(delta.changed).toEqual(['assets/logo.png'])
    expect(delta.unchanged).not.toContain('assets/logo.png')
    const legacyBasis: Derived = {
      files: basis.files.map(({ blobIds: _blobIds, ...rest }) => rest),
      patches: basis.patches,
    }
    expect(fileDelta(legacyBasis, basis).changed).toEqual(['assets/logo.png'])
  })
})

describe('splitBasis', () => {
  it('carries a layer whole only when the head touches none of its files', () => {
    const delta = fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(TOUCHED_APP))
    const split = splitBasis(syntheticArtifact(), delta, new Map())
    // Both layers of the fixture hold a hunk of src/app.ts, so both are re-judged.
    expect(split.layers.map(l => [l.key, l.status])).toEqual([
      ['run-path', 're-judged'],
      ['other', 're-judged'],
    ])
    const runPath = split.layers[0]
    expect(runPath?.reJudgedFiles).toEqual(['src/app.ts'])
    // The untouched files of a re-judged layer still keep their note, folds, and annotations.
    expect(runPath?.carriedFiles).toEqual(['src/new-name.ts', 'src/app.test.ts'])
  })

  it('carries every layer and point when the head changed nothing in the diff', () => {
    const same = derivedOf(SYNTHETIC_DIFF)
    const split = splitBasis(syntheticArtifact(), fileDelta(same, same), new Map())
    expect(split.layers.every(l => l.status === 'carried')).toBe(true)
    expect(split.points.every(p => p.status === 'carried')).toBe(true)
  })

  it('re-judges a point whose file the head touched, and carries the rest with their titles', () => {
    const delta = fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(TOUCHED_APP))
    const split = splitBasis(syntheticArtifact(), delta, new Map())
    const onApp = split.points.filter(p => p.path === 'src/app.ts')
    expect(onApp.length).toBeGreaterThan(0)
    expect(onApp.every(p => p.status === 're-judged')).toBe(true)
    const elsewhere = split.points.filter(p => p.path !== 'src/app.ts')
    expect(elsewhere.every(p => p.status === 'carried')).toBe(true)
    // The title travels, so a carried point keeps its fingerprint and any dismissal with it.
    expect(split.points.map(p => p.title)).toEqual(syntheticArtifact().points.map(p => p.title))
  })

  it('re-judges a point in an untouched file whose body links into a changed file', () => {
    const delta = fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(TOUCHED_APP))
    const artifact = syntheticArtifact()
    const elsewhere = artifact.points.find(p => p.path !== 'src/app.ts')
    if (elsewhere === undefined) {
      throw new Error('fixture changed')
    }
    const status = (body: string) =>
      splitBasis({ ...artifact, points: [{ ...elsewhere, body }] }, delta, new Map()).points[0]?.status
    expect(status('Nothing calls it.')).toBe('carried')
    expect(status('Only [run](#line:src/app.ts:4) calls it.')).toBe('re-judged')
    expect(status('See [the change](#hunk:src/app.ts#1).')).toBe('re-judged')
    expect(status('See #file:src/app.ts.')).toBe('re-judged')
    // Its own untouched file, and a section of the canvas, are not code that moved.
    expect(status(`See [itself](#file:${elsewhere.path}) and [the layer](#layer:run-path).`)).toBe('carried')
  })

  it('re-judges a point whose body links into a file the head dropped', () => {
    const basis = derivedOf(SYNTHETIC_DIFF)
    const head: Derived = {
      files: basis.files.filter(f => f.path !== 'src/gone.ts'),
      patches: Object.fromEntries(Object.entries(basis.patches).filter(([key]) => key !== 'src_gone_ts')),
    }
    const delta = fileDelta(basis, head)
    expect(delta.removed).toEqual(['src/gone.ts'])
    const artifact = syntheticArtifact()
    const model = artifact.points.find(p => p.origin === 'model')
    if (model === undefined) {
      throw new Error('fixture changed')
    }
    const status = (body: string) =>
      splitBasis({ ...artifact, points: [{ ...model, path: 'src/new-name.ts', body }] }, delta, new Map())
        .points[0]?.status
    expect(status('Nothing calls it.')).toBe('carried')
    expect(status('Only [the old module](#file:src/gone.ts) used it.')).toBe('re-judged')
  })

  it('leaves a missing-test point to its layer, since publish rebuilds it from the tests entry', () => {
    const delta = fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(TOUCHED_APP))
    const artifact = syntheticArtifact()
    const layer = artifact.layers[0]
    const generated = artifact.points.find(p => p.origin === 'tests')
    if (layer === undefined || generated === undefined) {
      throw new Error('fixture changed')
    }
    // A layer of untouched files only, whose test note links into the changed file.
    const gone = { path: 'src/gone.ts', hunks: ['src_gone_ts#1'], isTest: false, annotations: [] }
    const body = 'It calls [run](#line:src/app.ts:4).'
    const split = (origin: 'model' | 'tests') =>
      splitBasis(
        {
          ...artifact,
          layers: [{ ...layer, files: [gone] }],
          points: [{ ...generated, origin, path: 'src/gone.ts', side: 'old', line: 1, body }],
        },
        delta,
        new Map()
      )
    expect(split('tests').layers[0]?.status).toBe('carried')
    expect(split('tests').points[0]?.status).toBe('carried')
    // The same text written by the generator is its own claim, copied word for word.
    expect(split('model').points[0]?.status).toBe('re-judged')
  })

  it('re-judges a point carried by its lines when its body links into its own changed file', () => {
    const delta = fileDelta(derivedOf(SYNTHETIC_DIFF), derivedOf(TOUCHED_APP))
    const artifact = syntheticArtifact()
    const onApp = artifact.points.find(p => p.path === 'src/app.ts')
    if (onApp === undefined) {
      throw new Error('fixture changed')
    }
    const at = { side: 'new' as const, line: 4, endLine: 4 }
    const split = (body: string) => {
      const point = { ...onApp, body }
      return splitBasis({ ...artifact, points: [point] }, delta, new Map([[point, at]])).points[0]
    }
    expect(split('Check it.')).toMatchObject({ status: 'carried', headLines: at })
    // The body is copied word for word, and the linked line may have moved with the edit.
    expect(split('Check [the line](#line:src/app.ts:4).')).toMatchObject({ status: 're-judged' })
  })
})

// The merge base holds a..h. The basis canvas's commit rewrites f; later heads edit around it.
const BASE = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const BASIS: SideText = {
  lines: ['a', 'b', 'c', 'd', 'e', 'F!', 'g', 'h'],
  patch: ['@@ -5,3 +5,3 @@', ' e', '-f', '+F!', ' g'].join('\n'),
}
/** A line added at the top: everything below moves down by one. */
const SHIFTED: SideText = {
  lines: ['z', ...BASIS.lines],
  patch: ['@@ -1 +1,2 @@', '+z', ' a', '@@ -5,3 +6,3 @@', ' e', '-f', '+F!', ' g'].join('\n'),
}
const old = (text: SideText): SideText => ({ lines: BASE, patch: text.patch })

/** The point's lines in the head, through the same two steps `carriedPointLines` takes. */
function linesInHead(
  point: { side: 'new' | 'old'; line: number; endLine?: number },
  basis: SideText,
  head: SideText
) {
  const stable = stableLines(basis, head, point.side)
  return stable === null ? null : pointLinesInHead(point, point.side, stable, head.patch)
}

describe('pointLinesInHead', () => {
  it('carries a point whose lines an edit above shifted, at its new lines', () => {
    expect(linesInHead({ side: 'new', line: 6 }, BASIS, SHIFTED)).toEqual({
      side: 'new',
      line: 7,
      endLine: 7,
    })
    // A range over a context line and a changed line moves as one block.
    expect(linesInHead({ side: 'new', line: 5, endLine: 6 }, BASIS, SHIFTED)).toEqual({
      side: 'new',
      line: 6,
      endLine: 7,
    })
  })

  it('re-judges a point when one of its anchored lines was edited', () => {
    const edited: SideText = {
      lines: ['a', 'b', 'c', 'd', 'e', 'F?', 'g', 'h'],
      patch: ['@@ -5,3 +5,3 @@', ' e', '-f', '+F?', ' g'].join('\n'),
    }
    expect(linesInHead({ side: 'new', line: 6 }, BASIS, edited)).toBeNull()
  })

  it('re-judges a point when its anchored lines were deleted', () => {
    const deleted: SideText = {
      lines: ['A', 'b', 'c', 'd', 'e', 'g', 'h'],
      patch: ['@@ -1,2 +1,2 @@', '-a', '+A', ' b', '@@ -5,3 +5,2 @@', ' e', '-f', ' g'].join('\n'),
    }
    expect(linesInHead({ side: 'new', line: 6 }, BASIS, deleted)).toBeNull()
  })

  it('re-judges a range that a new line now splits, since it no longer moved as one block', () => {
    const split: SideText = {
      lines: ['a', 'b', 'c', 'd', 'e', 'new', 'F!', 'g', 'h'],
      patch: ['@@ -5,3 +5,4 @@', ' e', '-f', '+new', '+F!', ' g'].join('\n'),
    }
    expect(linesInHead({ side: 'new', line: 5, endLine: 7 }, BASIS, split)).toBeNull()
  })

  it('re-judges a point whose line is the same text but no longer a change in the diff', () => {
    // The head keeps F! but the base now has it too: the row became context.
    const merged: SideText = {
      lines: ['z', ...BASIS.lines],
      patch: ['@@ -1 +1,2 @@', '+z', ' a'].join('\n'),
    }
    expect(linesInHead({ side: 'new', line: 6 }, BASIS, merged)).toBeNull()
  })

  it('carries an old-side point on a deleted line while it is still deleted', () => {
    expect(linesInHead({ side: 'old', line: 6 }, old(BASIS), old(SHIFTED))).toEqual({
      side: 'old',
      line: 6,
      endLine: 6,
    })
    // The head puts f back, so the old line is context now, not the deletion the point was about.
    const restored: SideText = {
      lines: BASE,
      patch: ['@@ -5,3 +5,4 @@', ' e', ' f', '+F!', ' g'].join('\n'),
    }
    expect(linesInHead({ side: 'old', line: 6 }, old(BASIS), restored)).toBeNull()
  })
})

describe('findBasis', () => {
  const index = (canvases: CanvasIndex['canvases']) => canvases
  const ofPr = (prNumber: number | undefined) => (entry: CanvasEntry) =>
    entry.prNumber === undefined || entry.prNumber === prNumber
  const findBasisCanvas = (
    canvases: CanvasIndex['canvases'],
    gitArg: ReturnType<typeof createFakeGit>,
    prNumber: number | undefined,
    headSha: string
  ) => findBasis(gitArg, headSha, canvases, ofPr(prNumber))

  const git = createFakeGit({
    ancestors: { [`${OLD}..${HEAD_SHA}`]: true, [`${OLDER}..${HEAD_SHA}`]: true },
  })

  it('takes the newest canvas of a commit the head was built on', async () => {
    const store = index({
      [OLDER]: { prNumber: 42, generatedAt: '2026-09-01T00:00:00Z', source: 'local' },
      [OLD]: { prNumber: 42, generatedAt: '2026-09-09T00:00:00Z', source: 'local' },
    })
    expect(await findBasisCanvas(store, git, 42, HEAD_SHA)).toBe(OLD)
  })

  it('never takes a canvas of a line the head no longer contains, however recent', async () => {
    const store = index({
      [OLDER]: { prNumber: 42, generatedAt: '2026-09-01T00:00:00Z', source: 'local' },
      [FORCE_PUSHED]: { prNumber: 42, generatedAt: '2026-09-17T00:00:00Z', source: 'local' },
    })
    expect(await findBasisCanvas(store, git, 42, HEAD_SHA)).toBe(OLDER)
  })

  it('leaves out the head itself, and canvases stamped with another pull request', async () => {
    expect(
      await findBasisCanvas(
        index({ [HEAD_SHA]: { prNumber: 42, generatedAt: '2026-09-09T00:00:00Z', source: 'local' } }),
        git,
        42,
        HEAD_SHA
      )
    ).toBeNull()
    expect(
      await findBasisCanvas(
        index({ [OLD]: { prNumber: 7, generatedAt: '2026-09-09T00:00:00Z', source: 'local' } }),
        git,
        42,
        HEAD_SHA
      )
    ).toBeNull()
  })

  it('takes a canvas made before the pull request existed, for a PR run and a refs run alike', async () => {
    const store = index({ [OLD]: { generatedAt: '2026-09-09T00:00:00Z', source: 'local' } })
    expect(await findBasisCanvas(store, git, 42, HEAD_SHA)).toBe(OLD)
    expect(await findBasisCanvas(store, git, undefined, HEAD_SHA)).toBe(OLD)
  })

  it('has no basis when the store is empty', async () => {
    expect(await findBasisCanvas(index({}), git, 42, HEAD_SHA)).toBeNull()
  })
})

describe('findResolutionSource', () => {
  /** The store of linked worktree `a`, which owns canvases the way the page does. */
  const store = (canvases: CanvasIndex['canvases']): CanvasStore =>
    ({
      readIndex: async () => ({ canvases }),
      belongsTo: (entry, key) => canvasBelongsTo(entry, key, 'a'),
    }) as Pick<CanvasStore, 'readIndex' | 'belongsTo'> as unknown as CanvasStore
  const git = createFakeGit({ ancestors: { [`${OLD}..${HEAD_SHA}`]: true } })
  const at = (generatedAt: string) => ({ generatedAt, source: 'local' as const })

  it('takes the pull request’s newest numbered canvas on any commit, else a number-less one on its line', async () => {
    const pr = store({
      [OLD]: { ...at('2026-09-09T00:00:00Z'), prNumber: 42 },
      [FORCE_PUSHED]: { ...at('2026-09-17T00:00:00Z'), prNumber: 42 },
    })
    expect(await findResolutionSource(pr, git, 42, HEAD_SHA)).toBe(FORCE_PUSHED)
    // A later branch review of the same work carries no number and none of the PR's resolutions.
    const branchReview = store({
      [FORCE_PUSHED]: { ...at('2026-09-09T00:00:00Z'), prNumber: 42 },
      [OLD]: at('2026-09-17T00:00:00Z'),
    })
    expect(await findResolutionSource(branchReview, git, 42, HEAD_SHA)).toBe(FORCE_PUSHED)
    const beforeThePr = store({
      [FORCE_PUSHED]: at('2026-09-01T00:00:00Z'),
      [OLD]: at('2026-09-09T00:00:00Z'),
    })
    expect(await findResolutionSource(beforeThePr, git, 42, HEAD_SHA)).toBe(OLD)
  })

  it('takes a local review’s canvases from its own checkout only', async () => {
    const canvases = store({
      [OLDER]: { ...at('2026-09-01T00:00:00Z'), checkout: 'a' },
      [OLD]: { ...at('2026-09-09T00:00:00Z'), checkout: 'b' },
    })
    const lineage = createFakeGit({
      ancestors: { [`${OLD}..${HEAD_SHA}`]: true, [`${OLDER}..${HEAD_SHA}`]: true },
    })
    expect(await findResolutionSource(canvases, lineage, 'branch', HEAD_SHA)).toBe(OLDER)
  })

  it('takes the head’s own canvas whoever owned it, since the run replaces it', async () => {
    const canvases = store({ [HEAD_SHA]: { ...at('2026-09-09T00:00:00Z'), prNumber: 42 } })
    expect(await findResolutionSource(canvases, git, 'branch', HEAD_SHA)).toBe(HEAD_SHA)
    expect(await findResolutionSource(canvases, git, undefined, HEAD_SHA)).toBe(HEAD_SHA)
    expect(await findResolutionSource(store({}), git, 42, HEAD_SHA)).toBeNull()
  })

  it('leaves out the head’s canvas when it was imported for another pull request', async () => {
    const imported = { ...at('2026-09-09T00:00:00Z'), source: 'import' as const, prNumber: 7 }
    const canvases = store({ [HEAD_SHA]: imported })
    expect(await findResolutionSource(canvases, git, 7, HEAD_SHA)).toBe(HEAD_SHA)
    expect(await findResolutionSource(canvases, git, 42, HEAD_SHA)).toBeNull()
    expect(await findResolutionSource(canvases, git, 'branch', HEAD_SHA)).toBeNull()
    expect(await findResolutionSource(canvases, git, undefined, HEAD_SHA)).toBeNull()
  })
})
