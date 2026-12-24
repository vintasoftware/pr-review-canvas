// @ts-check
import { describe, expect, it } from 'vitest'
import { emptyState } from '../../src/contract/state.js'
import { syntheticArtifact } from '../../src/testing/synthetic.js'
import { changedFiles, fileReviewed, fileTree, sharedFolders } from './file-tree.js'

const artifact = syntheticArtifact()
const state = emptyState('2026-09-10T12:00:00.000Z')

/** @param {string} path @returns {import('./file-tree.js').ChangedFile} */
const bare = path => ({ path, entry: undefined, parts: [], points: [] })

/**
 * The tree as text: a folder as its label, then what it holds; a file as its path. Each line is
 * indented by its depth.
 * @param {ReadonlyArray<import('./file-tree.js').TreeNode>} nodes
 * @returns {string[]}
 */
const outline = (nodes, indent = '') =>
  nodes.flatMap(node =>
    node.kind === 'dir'
      ? [`${indent}${node.label}`, ...outline(node.children, `${indent}  `)]
      : [`${indent}${node.file.path}`]
  )

/**
 * The files of the tree, in the order it lists them.
 * @param {ReadonlyArray<import('./file-tree.js').TreeNode>} nodes
 * @returns {Extract<import('./file-tree.js').TreeNode, { kind: 'file' }>[]}
 */
const filesOf = nodes => nodes.flatMap(node => (node.kind === 'dir' ? filesOf(node.children) : [node]))

describe('changedFiles', () => {
  it('lists every file of the diff with its cards in layer order and its open points', () => {
    const files = changedFiles(artifact, artifact.files, state)
    const byPath = new Map(files.map(file => [file.path, file]))
    expect([...byPath.keys()].sort()).toEqual(artifact.files.map(f => f.path).sort())
    // A file split across layers has a card in each: the first carries the file's own id.
    expect(byPath.get('src/app.ts')?.parts.map(p => [p.layer.key, p.index, p.cardId, p.reviewed])).toEqual([
      ['run-path', 0, 'file-src_app_ts', false],
      ['other', null, 'file-src_app_ts-other', false],
    ])
    expect(byPath.get('src/app.ts')?.points.map(p => p.id)).toEqual(['p-1', 'p-2'])
    expect(byPath.get('src/gone.ts')?.points.map(p => p.id)).toEqual(['p-3'])
    expect(byPath.get('src/new-name.ts')?.entry?.oldPath).toBe('src/old-name.ts')
    // A binary file has no chunk, so no layer holds it and the page has no card of it.
    expect(byPath.get('assets/logo.png')?.parts).toEqual([])
  })

  it('reads the reviewed marks of a card or of its whole layer, and drops the points acted on', () => {
    const marked = {
      ...state,
      reviewed: { 'layer:other/file:src_app_ts': /** @type {const} */ (true) },
      dismissed: { 'fp-1': { at: 'x' } },
    }
    const app = changedFiles(artifact, artifact.files, marked).find(f => f.path === 'src/app.ts')
    expect(app?.parts.map(p => p.reviewed)).toEqual([false, true])
    expect(app?.points.map(p => p.id)).toEqual(['p-2'])
    const layer = { ...state, reviewed: { 'layer:run-path': /** @type {const} */ (true) } }
    const again = changedFiles(artifact, artifact.files, layer).find(f => f.path === 'src/app.ts')
    expect(again?.parts.map(p => p.reviewed)).toEqual([true, false])
  })

  it('falls back on the files the layers hold when the diff is not there', () => {
    const files = changedFiles(artifact, [], state)
    expect(files.map(f => f.path).sort()).toEqual([
      'src/app.test.ts',
      'src/app.ts',
      'src/gone.ts',
      'src/new-name.ts',
      'src/new.ts',
    ])
    expect(files.every(f => f.entry === undefined)).toBe(true)
    expect(files.find(f => f.path === 'src/app.ts')?.parts[1]?.cardId).toBe('file-src_app_ts-other')
  })
})

describe('fileReviewed', () => {
  /** @param {Record<string, true>} reviewed */
  const reviewedOf = (reviewed, path = 'src/app.ts') => {
    const file = changedFiles(artifact, artifact.files, { ...state, reviewed }).find(f => f.path === path)
    return file === undefined ? undefined : fileReviewed(file)
  }

  it('counts the parts in semantic layers, never the Other layer', () => {
    expect(reviewedOf({})).toBe(false)
    expect(reviewedOf({ 'layer:other/file:src_app_ts': true })).toBe(false)
    expect(reviewedOf({ 'layer:run-path/file:src_app_ts': true })).toBe(true)
    expect(reviewedOf({ 'layer:run-path': true })).toBe(true)
    // A file held only by the Other layer, or by none, is neither reviewed nor not.
    expect(reviewedOf({ 'layer:other/file:src_gone_ts': true }, 'src/gone.ts')).toBeNull()
    expect(reviewedOf({}, 'assets/logo.png')).toBeNull()
  })

  it('waits for every part of a file split across semantic layers', () => {
    const [first] = artifact.layers
    if (first === undefined) throw new Error('the synthetic canvas has layers')
    const split = {
      ...artifact,
      layers: [
        first,
        {
          ...first,
          id: 'more',
          key: 'more',
          files: [{ path: 'src/app.ts', hunks: ['src_app_ts#2'], isTest: false, annotations: [] }],
        },
      ],
    }
    /** @param {Record<string, true>} reviewed */
    const app = reviewed =>
      changedFiles(split, split.files, { ...state, reviewed }).find(f => f.path === 'src/app.ts')
    expect(app({})?.parts.map(p => [p.layer.key, p.index, p.cardId])).toEqual([
      ['run-path', 0, 'file-src_app_ts'],
      ['more', 1, 'file-src_app_ts-more'],
    ])
    const half = app({ 'layer:more/file:src_app_ts': true })
    expect(half === undefined ? undefined : fileReviewed(half)).toBe(false)
    const both = app({ 'layer:more/file:src_app_ts': true, 'layer:run-path': true })
    expect(both === undefined ? undefined : fileReviewed(both)).toBe(true)
  })
})

describe('fileTree', () => {
  it('puts folders before files, each in name order', () => {
    const tree = fileTree(['src/b.ts', 'README.md', 'src/a/x.ts', 'docs/z.md', 'src/a.ts'].map(bare))
    expect(outline(tree)).toEqual([
      'docs/',
      '  docs/z.md',
      'src/',
      '  a/',
      '    src/a/x.ts',
      '  src/a.ts',
      '  src/b.ts',
      'README.md',
    ])
  })

  it('sorts names by character code: capitals first, and file10 before file2', () => {
    const tree = fileTree(['file2.ts', 'app.ts', 'lib/x.ts', 'File1.ts', 'Docs/a.md', 'file10.ts'].map(bare))
    expect(outline(tree)).toEqual([
      'Docs/',
      '  Docs/a.md',
      'lib/',
      '  lib/x.ts',
      'File1.ts',
      'app.ts',
      'file10.ts',
      'file2.ts',
    ])
  })

  it('folds a chain of folders with one child each into one row', () => {
    const tree = fileTree(
      ['src/git/diff/a.ts', 'src/git/diff/b.ts', 'src/git/log/c.ts', 'packages/one/lib/d.ts'].map(bare)
    )
    expect(outline(tree)).toEqual([
      'packages/one/lib/',
      '  packages/one/lib/d.ts',
      'src/git/',
      '  diff/',
      '    src/git/diff/a.ts',
      '    src/git/diff/b.ts',
      '  log/',
      '    src/git/log/c.ts',
    ])
  })

  it('splits each file’s folders into the ones it shares with the file before and the rest', () => {
    const tree = fileTree(['src/git/a.ts', 'src/git/b.ts', 'src/server/c.ts', 'top.ts'].map(bare))
    expect(filesOf(tree).map(node => [node.file.path, node.dirs.same, node.dirs.rest])).toEqual([
      ['src/git/a.ts', '', 'src/git/'],
      ['src/git/b.ts', 'src/git/', ''],
      ['src/server/c.ts', 'src/', 'server/'],
      ['top.ts', '', ''],
    ])
  })

  it('draws nothing for no files', () => {
    expect(fileTree([])).toEqual([])
  })
})

describe('sharedFolders', () => {
  it('gives the whole leading folders two paths share', () => {
    expect(sharedFolders('src/legacy/old.ts', 'src/lib/new.ts')).toBe('src/')
    expect(sharedFolders('src/git/a.ts', 'src/git/b.ts')).toBe('src/git/')
    // A folder name that only starts the same is not shared.
    expect(sharedFolders('src/gitx/a.ts', 'src/git/a.ts')).toBe('src/')
    expect(sharedFolders('old/a.ts', 'new/a.ts')).toBe('')
    expect(sharedFolders('README.md', 'src/README.md')).toBe('')
  })
})
