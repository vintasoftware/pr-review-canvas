// @ts-check
import { emptyState } from '../../src/contract/state.js'
import {
  draftDiff,
  draftsByCommit,
  explainsHead,
  marksOn,
  sameDiff,
  sameFileChange,
  samePatchAt,
  samePatches,
  writtenOn,
} from './diff-identity.js'

const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const OTHER = 'c'.repeat(40)
const ON = { headSha: HEAD, mergeBaseSha: BASE }

/** @param {Partial<import('./contract-types.js').PendingComment>} [over] */
function draft(over = {}) {
  return {
    id: 'd1',
    path: 'a.ts',
    line: 1,
    side: /** @type {const} */ ('new'),
    body: 'x',
    headSha: HEAD,
    createdAt: '',
    updatedAt: '',
    ...over,
  }
}

it('tells two diffs apart by their commit and by their merge base', () => {
  expect(sameDiff(ON, { ...ON })).toBe(true)
  expect(sameDiff(ON, { ...ON, mergeBaseSha: OTHER })).toBe(false)
  expect(sameDiff(ON, { ...ON, headSha: OTHER })).toBe(false)
})

it('reads a draft without a merge base as written on the current one', () => {
  expect(draftDiff(draft(), ON)).toEqual(ON)
  expect(draftDiff(draft({ mergeBaseSha: OTHER }), ON)).toEqual({ headSha: HEAD, mergeBaseSha: OTHER })
  expect(writtenOn(draft(), ON)).toBe(true)
  expect(writtenOn(draft({ mergeBaseSha: BASE }), ON)).toBe(true)
  expect(writtenOn(draft({ mergeBaseSha: OTHER }), ON)).toBe(false)
  expect(writtenOn(draft({ headSha: OTHER }), ON)).toBe(false)
})

it('splits the drafts by the diff they were written on, and keeps the summary apart on any diff', () => {
  const pending = [
    draft(),
    draft({ id: 'later', headSha: OTHER }),
    draft({ id: 'rebased', mergeBaseSha: OTHER }),
    draft({ id: 'moved', headSha: OTHER, inSummary: true }),
  ]
  /** @param {ReadonlyArray<{ id: string }>} drafts */
  const ids = drafts => drafts.map(d => d.id)
  const split = draftsByCommit(pending, ON)
  expect([ids(split.current), ids(split.earlier), ids(split.summary)]).toEqual([
    ['d1'],
    ['later', 'rebased'],
    ['moved'],
  ])
  const anyDiff = draftsByCommit(pending)
  expect([ids(anyDiff.current), ids(anyDiff.earlier), ids(anyDiff.summary)]).toEqual([
    ['d1', 'later', 'rebased'],
    [],
    ['moved'],
  ])
})

it('reads marks without a merge base as made on the canvas diff, and none as made on nothing', () => {
  const state = { ...emptyState('2026-09-10T12:00:00.000Z'), reviewedCanvasSha: HEAD }
  expect(marksOn(state, ON)).toBe(true)
  expect(marksOn({ ...state, reviewedMergeBaseSha: BASE }, ON)).toBe(true)
  expect(marksOn({ ...state, reviewedMergeBaseSha: OTHER }, ON)).toBe(false)
  expect(marksOn({ ...state, reviewedCanvasSha: OTHER }, ON)).toBe(false)
  expect(marksOn(emptyState('2026-09-10T12:00:00.000Z'), ON)).toBe(false)
})

it('compares binary files by their blob ids, requires matching status and oldPath, and refuses binary entries without ids', () => {
  /** @type {(f: import('./diff-identity.js').ChangeFile) => import('./diff-identity.js').ChangeFile} */
  const file = f => f
  const logoA = file({
    path: 'assets/logo.png',
    key: 'assets_logo_png',
    status: 'binary',
    blobIds: '1111111..2222222',
  })
  const logoB = file({
    path: 'assets/logo.png',
    key: 'assets_logo_png',
    status: 'binary',
    blobIds: '1111111..3333333',
  })
  const legacy = file({ path: 'assets/logo.png', key: 'assets_logo_png', status: 'binary' })
  const renamedA = file({
    path: 'assets/logo.png',
    oldPath: 'assets/old.png',
    key: 'assets_logo_png',
    status: 'renamed',
    blobIds: '1111111..2222222',
  })
  const renamedOtherSource = file({
    path: 'assets/logo.png',
    oldPath: 'assets/other.png',
    key: 'assets_logo_png',
    status: 'renamed',
    blobIds: '1111111..2222222',
  })
  const renamedB = file({
    path: 'assets/logo.png',
    oldPath: 'assets/old.png',
    key: 'assets_logo_png',
    status: 'renamed',
    blobIds: '1111111..3333333',
  })
  const pureRenameA = file({
    path: 'assets/logo.png',
    oldPath: 'assets/old.png',
    key: 'assets_logo_png',
    status: 'renamed',
  })
  const pureRenameOther = file({
    path: 'assets/logo.png',
    oldPath: 'assets/other.png',
    key: 'assets_logo_png',
    status: 'renamed',
  })
  const text = file({ path: 'assets/logo.png', key: 'assets_logo_png', status: 'modified' })

  expect(sameFileChange(logoA, '', { ...logoA }, '')).toBe(true)
  expect(sameFileChange(logoA, '', logoB, '')).toBe(false)
  expect(sameFileChange(legacy, '', logoA, '')).toBe(false)
  expect(sameFileChange(logoA, '', legacy, '')).toBe(false)
  expect(sameFileChange(legacy, '', { ...legacy }, '')).toBe(false)
  expect(sameFileChange(logoA, '', text, '')).toBe(false)
  expect(sameFileChange(text, '', logoA, '')).toBe(false)
  // A renamed binary and an in-place binary with the same blob ids are different diffs.
  expect(sameFileChange(renamedA, '', logoA, '')).toBe(false)
  expect(sameFileChange(logoA, '', renamedA, '')).toBe(false)
  // Two renames to the same path from different oldPaths are different diffs, binary or pure.
  expect(sameFileChange(renamedA, '', renamedOtherSource, '')).toBe(false)
  expect(sameFileChange(pureRenameA, '', pureRenameOther, '')).toBe(false)
  expect(sameFileChange(pureRenameA, '', { ...pureRenameA }, '')).toBe(true)
  expect(sameFileChange(renamedA, '', { ...renamedA }, '')).toBe(true)
  expect(sameFileChange(renamedA, '', renamedB, '')).toBe(false)
  expect(sameFileChange(pureRenameA, '', renamedA, '')).toBe(false)
  expect(sameFileChange(renamedA, '', pureRenameA, '')).toBe(false)

  const change = (/** @type {import('./diff-identity.js').ChangeFile} */ entry) => ({
    files: [entry],
    patches: { [entry.key]: '' },
  })
  expect(samePatches(change(logoA), change({ ...logoA }))).toBe(true)
  expect(samePatches(change(logoA), change(logoB))).toBe(false)
  expect(samePatches(change(legacy), change(legacy))).toBe(false)
  expect(explainsHead(change(logoA), change({ ...logoA }))).toBe(true)
  expect(explainsHead(change(logoA), change(logoB))).toBe(false)
  expect(explainsHead({ files: [], patches: {} }, { files: [], patches: {} })).toBe(false)
  // A draft follows only when its file's change is the same, blob ids and rename source included.
  expect(samePatchAt(change(logoA), change({ ...logoA }), logoA.path)).toBe(true)
  expect(samePatchAt(change(logoA), change(logoB), logoA.path)).toBe(false)
  expect(samePatchAt(change(renamedA), change(renamedOtherSource), logoA.path)).toBe(false)
  expect(samePatchAt(change(logoA), { files: [], patches: {} }, logoA.path)).toBe(false)
})
