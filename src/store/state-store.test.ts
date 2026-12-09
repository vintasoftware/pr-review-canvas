// @vitest-environment node
// The local per-PR state: what was reviewed, dismissed, hidden, and posted.
import { emptyState, PrStateSchema } from '../contract/state.js'
import { makeTestContext, type TestContext } from '../testing/fakes.js'
import { readJson } from './atomic-json.js'
import { isReviewedId } from './state-store.js'

describe('state store', () => {
  let t: TestContext
  beforeEach(async () => {
    t = await makeTestContext()
  })
  afterEach(async () => {
    await t.cleanup()
  })

  it('answers with an empty state before anything is written', async () => {
    expect(await t.ctx.state.read(42)).toEqual(emptyState('2026-09-10T12:00:00.000Z'))
  })

  it('marks a layer and one of its files reviewed', async () => {
    await t.ctx.state.setReviewed(42, 'layer:layer-1', true)
    const both = await t.ctx.state.setReviewed(42, 'layer:layer-1/file:src_app_ts', true)
    expect(both.reviewed).toEqual({ 'layer:layer-1': true, 'layer:layer-1/file:src_app_ts': true })
  })

  it('reopening a layer reopens its files, and reopening a file reopens its layer', async () => {
    await t.ctx.state.setReviewed(42, 'layer:layer-1', true)
    await t.ctx.state.setReviewed(42, 'layer:layer-1/file:src_app_ts', true)
    await t.ctx.state.setReviewed(42, 'layer:layer-2', true)
    const layerOff = await t.ctx.state.setReviewed(42, 'layer:layer-1', false)
    expect(layerOff.reviewed).toEqual({ 'layer:layer-2': true })
    await t.ctx.state.setReviewed(42, 'layer:layer-2/file:src_new_ts', true)
    const fileOff = await t.ctx.state.setReviewed(42, 'layer:layer-2/file:src_new_ts', false)
    expect(fileOff.reviewed).toEqual({})
  })

  it('drops the marks of another canvas diff the first time the head or its base moves', async () => {
    const base = 'c'.repeat(40)
    const head = { headSha: 'a'.repeat(40), mergeBaseSha: base }
    const next = { headSha: 'b'.repeat(40), mergeBaseSha: base }
    const first = await t.ctx.state.setReviewed(42, 'layer:layer-1', true, { canvas: head })
    expect(first).toMatchObject({
      reviewed: { 'layer:layer-1': true },
      reviewedCanvasSha: head.headSha,
      reviewedMergeBaseSha: base,
    })
    const moved = await t.ctx.state.setReviewed(42, 'layer:layer-2', true, { canvas: next })
    expect(moved).toMatchObject({ reviewed: { 'layer:layer-2': true }, reviewedCanvasSha: next.headSha })
    const same = await t.ctx.state.setReviewed(42, 'layer:layer-3', true, { canvas: next })
    expect(same.reviewed).toEqual({ 'layer:layer-2': true, 'layer:layer-3': true })
    // The same commit's canvas generated again on another base describes another diff.
    const rebased = { headSha: next.headSha, mergeBaseSha: 'd'.repeat(40) }
    const again = await t.ctx.state.setReviewed(42, 'layer:layer-4', true, { canvas: rebased })
    expect(again).toMatchObject({
      reviewed: { 'layer:layer-4': true },
      reviewedMergeBaseSha: rebased.mergeBaseSha,
    })
  })

  it('dismisses a point with a reason and restores it', async () => {
    const dismissed = await t.ctx.state.setDismissed(42, 'fp-1', true, 'the spec says sum')
    expect(dismissed.dismissed).toEqual({
      'fp-1': { at: '2026-09-10T12:00:00.000Z', reason: 'the spec says sum' },
    })
    const noReason = await t.ctx.state.setDismissed(42, 'fp-2', true)
    expect(noReason.dismissed['fp-2']).toEqual({ at: '2026-09-10T12:00:00.000Z' })
    const restored = await t.ctx.state.setDismissed(42, 'fp-1', false)
    expect(restored.dismissed).toEqual({ 'fp-2': { at: '2026-09-10T12:00:00.000Z' } })
  })

  it('hides a thread by its root comment id and shows it again', async () => {
    const hidden = await t.ctx.state.setThreadHidden(42, 1001, true)
    expect(hidden.hiddenThreads).toEqual({ '1001': { at: '2026-09-10T12:00:00.000Z' } })
    expect((await t.ctx.state.setThreadHidden(42, 1001, false)).hiddenThreads).toEqual({})
  })

  it('records a posted comment once, with the point it came from', async () => {
    await t.ctx.state.addPosted(42, [{ commentId: 5, pointFingerprint: 'fp-1' }])
    const again = await t.ctx.state.addPosted(42, [{ commentId: 5 }])
    expect(again.rev).toBe(1)
    expect(again.posted).toEqual([{ commentId: 5, pointFingerprint: 'fp-1', at: '2026-09-10T12:00:00.000Z' }])
    const second = await t.ctx.state.addPosted(42, [{ commentId: 6 }])
    expect(second.posted.map(p => p.commentId)).toEqual([5, 6])
  })

  it('counts up on every write, so the page can order two answers', async () => {
    expect((await t.ctx.state.read(42)).rev).toBe(0)
    expect((await t.ctx.state.setReviewed(42, 'layer:layer-1', true)).rev).toBe(1)
    expect((await t.ctx.state.setDismissed(42, 'fp-1', true)).rev).toBe(2)
    expect((await t.ctx.state.addPosted(42, [{ commentId: 5 }])).rev).toBe(3)
  })

  it('starts counting from a state file that was written before the counter existed', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(t.ctx.prs.prDir(42), { recursive: true })
    const legacy = { ...emptyState('2026-09-01T00:00:00.000Z'), reviewed: { 'layer:layer-1': true } }
    const { rev: _rev, ...withoutRev } = legacy
    await writeFile(`${t.ctx.prs.prDir(42)}/state.json`, JSON.stringify(withoutRev), 'utf8')
    expect((await t.ctx.state.read(42)).rev).toBeUndefined()
    expect((await t.ctx.state.setDismissed(42, 'fp-1', true)).rev).toBe(1)
  })

  it('drops the marks of a state file written before marks were keyed by layer key', async () => {
    const { mkdir, readFile, writeFile } = await import('node:fs/promises')
    await mkdir(t.ctx.prs.prDir(42), { recursive: true })
    const canvas = 'e'.repeat(40)
    // Version 1 keyed a mark by the layer's position, which cannot be translated into a key.
    const old = {
      ...emptyState('2026-09-01T00:00:00.000Z'),
      version: 1,
      reviewed: { 'layer:layer-1': true },
      reviewedHeadSha: canvas,
      dismissed: { 'fp-1': { at: '2026-09-01T00:00:00.000Z' } },
    }
    await writeFile(`${t.ctx.prs.prDir(42)}/state.json`, JSON.stringify(old), 'utf8')
    const read = await t.ctx.state.read(42)
    expect(read.reviewed).toEqual({})
    expect(read.reviewedCanvasSha).toBeUndefined()
    // Everything that is not a mark survives the upgrade.
    expect(read.dismissed).toEqual({ 'fp-1': { at: '2026-09-01T00:00:00.000Z' } })
    const after = await t.ctx.state.setReviewed(42, 'layer:run-path', true, {
      canvas: { headSha: canvas, mergeBaseSha: 'c'.repeat(40) },
    })
    expect(after.reviewed).toEqual({ 'layer:run-path': true })
    const written = JSON.parse(await readFile(`${t.ctx.prs.prDir(42)}/state.json`, 'utf8'))
    expect(written.version).toBe(2)
    expect(written).not.toHaveProperty('reviewedHeadSha')
  })

  it('keeps both changes when two updates for one PR overlap', async () => {
    const [a, b] = await Promise.all([
      t.ctx.state.setReviewed(42, 'layer:layer-1', true),
      t.ctx.state.setDismissed(42, 'fp-9', true),
    ])
    const merged = a.dismissed['fp-9'] === undefined ? b : a
    expect(merged.reviewed).toEqual({ 'layer:layer-1': true })
    expect(Object.keys(merged.dismissed)).toEqual(['fp-9'])
    const onDisk = await readJson(`${t.ctx.prs.prDir(42)}/state.json`, PrStateSchema)
    expect(onDisk).toEqual(merged)
  })

  it('lets the next update through after one of them fails', async () => {
    const failing = t.ctx.state.update(42, () => {
      throw new Error('mutate failed')
    })
    const after = t.ctx.state.setReviewed(42, 'layer:layer-2', true)
    await expect(failing).rejects.toThrow('mutate failed')
    expect((await after).reviewed).toEqual({ 'layer:layer-2': true })
  })

  it('falls back to an empty state when the file holds something else', async () => {
    await t.ctx.state.setReviewed(42, 'layer:layer-1', true)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(`${t.ctx.prs.prDir(42)}/state.json`, '{"version":"nope"}', 'utf8')
    expect(await t.ctx.state.read(42)).toEqual(emptyState('2026-09-10T12:00:00.000Z'))
  })

  it('keeps the pending review in the order the comments were written', async () => {
    const first = await t.ctx.state.addPending(
      42,
      { path: 'src/app.ts', line: 4, side: 'new', body: 'one' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    const both = await t.ctx.state.addPending(
      42,
      { path: 'src/other.ts', line: 9, side: 'old', startLine: 7, body: 'two' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    expect(first.pending.map(p => p.body)).toEqual(['one'])
    expect(both.pending.map(p => p.body)).toEqual(['one', 'two'])
    expect(both.pending[1]).toMatchObject({
      path: 'src/other.ts',
      line: 9,
      side: 'old',
      startLine: 7,
      headSha: 'a'.repeat(40),
      mergeBaseSha: 'b'.repeat(40),
    })
    // Every draft is told apart from the others, which is all its id has to do.
    expect(new Set(both.pending.map(p => p.id)).size).toBe(2)
  })

  it('edits one body, leaves the other drafts alone, and stamps the change', async () => {
    const added = await t.ctx.state.addPending(
      42,
      { path: 'src/app.ts', line: 4, side: 'new', body: 'one' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    await t.ctx.state.addPending(
      42,
      { path: 'src/app.ts', line: 5, side: 'new', body: 'two' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    const id = added.pending[0]?.id ?? ''
    const edited = await t.ctx.state.editPending(42, id, { body: 'one, revised' })
    expect(edited.pending.map(p => p.body)).toEqual(['one, revised', 'two'])
    expect(edited.pending[0]?.createdAt).toBe(added.pending[0]?.createdAt)
    expect(edited.pending[0]?.updatedAt).toBe('2026-09-10T12:00:00.000Z')
  })

  it('leaves the state alone when the draft to edit is gone', async () => {
    const before = await t.ctx.state.addPending(
      42,
      { path: 'src/app.ts', line: 4, side: 'new', body: 'one' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    const after = await t.ctx.state.editPending(42, 'nope', { body: 'x' })
    expect(after.pending).toEqual(before.pending)
  })

  it('removes one draft and discards them all', async () => {
    const added = await t.ctx.state.addPending(
      42,
      { path: 'src/app.ts', line: 4, side: 'new', body: 'one' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    await t.ctx.state.addPending(
      42,
      { path: 'src/app.ts', line: 5, side: 'new', body: 'two' },
      { headSha: 'a'.repeat(40), mergeBaseSha: 'b'.repeat(40) }
    )
    const dropped = await t.ctx.state.removePending(42, added.pending[0]?.id ?? '')
    expect(dropped.pending.map(p => p.body)).toEqual(['two'])
    expect((await t.ctx.state.clearPending(42)).pending).toEqual([])
  })

  it('reads a state file written before pending reviews existed', async () => {
    const { writeFile } = await import('node:fs/promises')
    // One write first, so the directory the older file goes into exists.
    await t.ctx.state.setReviewed(42, 'layer:layer-1', true)
    const older = { ...emptyState('2026-09-10T12:00:00.000Z'), reviewed: { 'layer:layer-1': true } }
    const { pending: _pending, ...withoutPending } = older
    await writeFile(`${t.ctx.prs.prDir(42)}/state.json`, JSON.stringify(withoutPending), 'utf8')
    const read = await t.ctx.state.read(42)
    // The marks survive the upgrade; the drafts simply start empty.
    expect(read.reviewed).toEqual({ 'layer:layer-1': true })
    expect(read.pending).toEqual([])
  })

  it('accepts only layer and layer-file reviewed ids', () => {
    expect(['layer:layer-1', 'layer:layer-1/file:src_app_ts'].map(isReviewedId)).toEqual([true, true])
    expect(['layer-1', 'layer:', 'layer:a/file:', 'layer:a/file:b/c', '../../etc'].map(isReviewedId)).toEqual(
      [false, false, false, false, false]
    )
  })
})
