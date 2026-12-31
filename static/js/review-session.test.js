// @ts-check
// @vitest-environment node
import { emptyState } from '../../src/contract/state.js'
import { syntheticArtifact } from '../../src/testing/synthetic.js'
import { withMarks } from './progress.js'
import { createReviewSession } from './review-session.js'

const artifact = syntheticArtifact()
const BASE = emptyState('2026-09-10T12:00:00.000Z')
/** The marks of two cards. */
const [A, B] = ['src/app.ts:src_app_ts#1', 'src/new.ts:src_new_ts#1']

/**
 * @param {Partial<import('./review-session.js').SessionApi>} api
 * @param {(state: import('./contract-types.js').PrState) => void} [onState]
 */
function session(api, onState) {
  return createReviewSession({
    prNumber: 42,
    artifact,
    files: artifact.files,
    state: BASE,
    capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
    headSha: artifact.pr.headSha,
    mergeBaseSha: artifact.pr.mergeBaseSha,
    api,
    ...(onState === undefined ? {} : { onState }),
  })
}

/**
 * The server answer: the state it wrote.
 * @param {import('./contract-types.js').PrState} state
 */
function answers(state) {
  return { prNumber: 42, state }
}

describe('createReviewSession', () => {
  it('reads the files by key and answers what is reviewed', () => {
    const s = session({})
    expect(s.pathForKey('src_app_ts')).toBe('src/app.ts')
    expect(s.pathForKey('nope')).toBeUndefined()
    expect(s.artifact).toBe(artifact)
    expect(s.prNumber).toBe(42)
  })

  it('shows a reviewed change at once and keeps the answer the server sends back', async () => {
    /** @type {Array<import('./contract-types.js').PrState>} */
    const seen = []
    const served = {
      ...BASE,
      reviewed: { [A]: /** @type {const} */ (true) },
      // The route keys every mark it writes to the commit the page sent.
      reviewedCanvasSha: artifact.pr.headSha,
      reviewedMergeBaseSha: artifact.pr.mergeBaseSha,
      updatedAt: 'server',
    }
    const s = session(
      {
        putReviewed: async () => {
          // By now the page already shows the change.
          expect(s.state.reviewed).toEqual({ [A]: true })
          return answers(served)
        },
      },
      state => seen.push(state)
    )
    await s.setReviewed([A], true)
    expect(seen.map(st => st.updatedAt)).toEqual([BASE.updatedAt, 'server'])
    expect(s.state).toBe(served)
  })

  it('puts the state back and passes the failure on when the server refuses', async () => {
    const failure = new Error('403')
    /** @type {Array<import('./contract-types.js').PrState>} */
    const seen = []
    const s = session(
      {
        putReviewed: () => Promise.reject(failure),
      },
      state => seen.push(state)
    )
    await expect(s.setReviewed([A], true)).rejects.toBe(failure)
    expect(s.state).toEqual(BASE)
    expect(seen.map(st => st.reviewed[A])).toEqual([true, undefined])
  })

  it('unmarks a layer', async () => {
    const s = session({
      putReviewed: async (_pr, _id, reviewed) => answers({ ...BASE, reviewed: reviewed ? { x: true } : {} }),
    })
    await s.setReviewed([A], true)
    const off = await s.setReviewed([A], false)
    expect(off.reviewed).toEqual({})
  })

  it('takes the settled points read back from the shared canvas, with its comments, once per change', () => {
    let draws = 0
    const s = session({}, () => {
      draws += 1
    })
    const settlement = { reason: 'Known.', at: '2026-09-10T12:00:00.000Z' }
    const comment = {
      id: 6001,
      author: 'octocat',
      body: 'canvas',
      createdAt: '2026-09-10T12:00:00Z',
      updatedAt: '2026-09-10T12:00:00Z',
      url: 'u',
    }
    /** @param {Record<string, typeof settlement>} settled */
    const read = settled => ({ generatedAt: artifact.generatedAt, settled, issueComments: [comment] })
    expect(s.takeSettled(read({ 'fp-1': settlement }))).toEqual(['fp-1'])
    expect(s.settled).toEqual({ 'fp-1': settlement })
    // The canvas comment that counts the points left comes with them, for the Conversation card.
    expect(s.issueComments).toEqual([comment])
    expect(draws).toBe(1)
    expect(s.takeSettled(read({ 'fp-1': settlement }))).toEqual([])
    expect(draws).toBe(1)
    // A point the author reopened is open again; nothing new was resolved.
    expect(s.takeSettled(read({}))).toEqual([])
    expect(draws).toBe(2)
  })

  it('dismisses and restores a point', async () => {
    /** @type {Array<boolean>} */
    const asked = []
    const s = session({
      putDismissed: async (_pr, fingerprint, dismissed) => {
        asked.push(dismissed)
        return answers({
          ...BASE,
          dismissed: dismissed ? { [fingerprint]: { at: 'server' } } : {},
        })
      },
    })
    expect((await s.setDismissed('fp-1', true)).dismissed).toEqual({ 'fp-1': { at: 'server' } })
    expect((await s.setDismissed('fp-1', false)).dismissed).toEqual({})
    expect(asked).toEqual([true, false])
  })

  it('hides and shows a thread', async () => {
    const s = session({
      putThreadHidden: async (_pr, id, hidden) =>
        answers({ ...BASE, hiddenThreads: hidden ? { [String(id)]: { at: 'server' } } : {} }),
    })
    expect((await s.setThreadHidden(1001, true)).hiddenThreads).toEqual({ 1001: { at: 'server' } })
    expect((await s.setThreadHidden(1001, false)).hiddenThreads).toEqual({})
  })

  it('keeps the state the comment route returns', async () => {
    const posted = { ...BASE, posted: [{ commentId: 5001, at: 'server' }] }
    const s = session({
      postComment: async () => ({
        kind: /** @type {const} */ ('issue'),
        comment: {
          id: 5001,
          author: 'octocat',
          body: 'x',
          createdAt: 'now',
          updatedAt: 'now',
          url: 'https://github.com/x',
        },
        state: posted,
      }),
    })
    const answer = await s.postComment({ kind: 'issue', body: 'x' })
    expect(answer.comment.id).toBe(5001)
    expect(s.state).toEqual(posted)
  })

  it('takes the marks of an answer only when they are keyed to its own commit', async () => {
    // The page was drawn with the marks fitted to its commit: none, since the stored mark was made
    // on another one. A draft's answer carries the stored mark all the same.
    /** @type {import('./contract-types.js').PrState} */
    const stored = {
      ...BASE,
      rev: 1,
      reviewed: { [A]: true },
      reviewedCanvasSha: 'f'.repeat(40),
    }
    // A mark write keys the stored marks to the commit the page sent, the head without a canvas.
    /** @type {import('./contract-types.js').PrState} */
    const marked = {
      ...stored,
      rev: 3,
      reviewed: { [B]: true },
      reviewedCanvasSha: artifact.pr.headSha,
      reviewedMergeBaseSha: artifact.pr.mergeBaseSha,
    }
    const s = session({
      addPending: async () => answers({ ...stored, rev: 2 }),
      putReviewed: async () => answers(marked),
      deletePending: async () => answers({ ...marked, rev: 4, reviewed: {} }),
    })
    await s.addPending({ path: 'src/app.ts', line: 4, side: 'new', body: 'x' })
    expect(s.state.rev).toBe(2)
    expect(s.state.reviewed).toEqual({})
    await s.setReviewed([B], true)
    expect(s.state.reviewed).toEqual({ [B]: true })
    // From then on every answer is keyed to this commit, so its marks are taken whatever the
    // write: here the marks a cascade on the server cleared.
    await s.deletePending('d1')
    expect(s.state.reviewed).toEqual({})
  })

  it('posts a review with and without an edited body', async () => {
    /** @type {unknown[]} */
    const sent = []
    const s = session({
      postReview: async (_pr, input) => {
        sent.push(input)
        return {
          review: { id: 7, state: 'APPROVED', url: 'https://github.com/r', submittedAt: null },
          comments: [],
          warnings: [],
          submitted: 0,
          state: BASE,
        }
      },
    })
    expect((await s.postReview('APPROVE')).review.id).toBe(7)
    await s.postReview('REQUEST_CHANGES', 'edited')
    await s.postReview('COMMENT', 'no verdict', { includePending: false })
    expect(sent).toEqual([
      { event: 'APPROVE', headSha: artifact.pr.headSha, mergeBaseSha: artifact.pr.mergeBaseSha },
      {
        event: 'REQUEST_CHANGES',
        body: 'edited',
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
      },
      {
        event: 'COMMENT',
        body: 'no verdict',
        includePending: false,
        headSha: artifact.pr.headSha,
        mergeBaseSha: artifact.pr.mergeBaseSha,
      },
    ])
  })

  it('puts a mark, a dismissal, and a hidden thread back when the server refuses to undo them', async () => {
    const marked = { ...BASE, reviewed: { [A]: /** @type {const} */ (true) } }
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: {
        ...marked,
        dismissed: { 'fp-1': { at: 'earlier' } },
        hiddenThreads: { 1001: { at: 'earlier' } },
      },
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: () => Promise.reject(new Error('offline')),
        putDismissed: () => Promise.reject(new Error('offline')),
        putThreadHidden: () => Promise.reject(new Error('offline')),
      },
    })
    await expect(s.setReviewed([A], false)).rejects.toThrow('offline')
    await expect(s.setDismissed('fp-1', false)).rejects.toThrow('offline')
    await expect(s.setThreadHidden(1001, false)).rejects.toThrow('offline')
    expect(s.state.reviewed).toEqual({ [A]: true })
    expect(Object.keys(s.state.dismissed)).toEqual(['fp-1'])
    expect(Object.keys(s.state.hiddenThreads)).toEqual(['1001'])
  })

  it('lets a listener unsubscribe', async () => {
    /** @type {number[]} */
    const counts = []
    const s = session({ putReviewed: async () => answers(BASE) })
    const off = s.subscribe(() => counts.push(1))
    await s.setReviewed([A], true)
    off()
    await s.setReviewed([A], false)
    expect(counts).toHaveLength(2)
  })

  it('holds the capabilities the probe answered with', () => {
    const s = session({})
    s.setCapabilities({ canComment: false, tokenKind: 'classic', login: 'octocat', reason: 'no scope' })
    expect(s.capabilities.canComment).toBe(false)
  })
})

describe('changes that overlap', () => {
  it('sends the marks of a card together, and takes back only the ones the refused change made', async () => {
    /** @type {string[][]} */
    const sent = []
    const s = session({
      putReviewed: (_pr, marks) => {
        sent.push(marks)
        return sent.length === 1
          ? Promise.resolve(
              answers({
                ...BASE,
                rev: 1,
                reviewed: { [A]: true },
                reviewedCanvasSha: artifact.pr.headSha,
                reviewedMergeBaseSha: artifact.pr.mergeBaseSha,
              })
            )
          : Promise.reject(new Error('offline'))
      },
    })
    await s.setReviewed([A], true)
    await expect(s.setReviewed([A, B], true)).rejects.toThrow('offline')
    expect(sent).toEqual([[A], [A, B]])
    expect(s.state.reviewed).toEqual({ [A]: true })
  })

  it('takes back only the change that failed', async () => {
    /** @type {Array<() => void>} */
    const finish = []
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: BASE,
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: () =>
          new Promise((_resolve, reject) => {
            finish.push(() => reject(new Error('offline')))
          }),
        putDismissed: async () => answers({ ...BASE, dismissed: { 'fp-1': { at: 'server' } } }),
      },
    })
    const failing = s.setReviewed([A], true)
    await s.setDismissed('fp-1', true)
    finish[0]?.()
    await expect(failing).rejects.toThrow('offline')
    expect(s.state.reviewed).toEqual({})
    expect(Object.keys(s.state.dismissed)).toEqual(['fp-1'])
  })

  it('keeps the state the server wrote when another change fails, without undoing it', async () => {
    /** @type {Array<() => void>} */
    const finish = []
    // The server holds neither mark after the second change, and answers with what it wrote.
    const cleared = {
      ...BASE,
      rev: 9,
      reviewed: {},
      reviewedCanvasSha: artifact.pr.headSha,
      reviewedMergeBaseSha: artifact.pr.mergeBaseSha,
    }
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: {
        ...BASE,
        rev: 7,
        reviewed: { [A]: true, [B]: true },
        reviewedCanvasSha: artifact.pr.headSha,
        reviewedMergeBaseSha: artifact.pr.mergeBaseSha,
      },
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: (_pr, marks) =>
          marks.includes(A)
            ? new Promise((_resolve, reject) => {
                finish.push(() => reject(new Error('offline')))
              })
            : Promise.resolve(answers(cleared)),
      },
    })
    const failing = s.setReviewed([A], false)
    await s.setReviewed([B], false)
    finish[0]?.()
    await expect(failing).rejects.toThrow('offline')
    expect(s.state.reviewed).toEqual({})
  })

  it('keeps what a comment recorded when another change fails at the same time', async () => {
    /** @type {Array<() => void>} */
    const finish = []
    const posted = { ...BASE, posted: [{ commentId: 5001, at: 'server' }] }
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: BASE,
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: () =>
          new Promise((_resolve, reject) => {
            finish.push(() => reject(new Error('offline')))
          }),
        postComment: async () => ({
          kind: /** @type {const} */ ('issue'),
          comment: {
            id: 5001,
            author: 'o',
            body: 'x',
            createdAt: 'n',
            updatedAt: 'n',
            url: 'https://x.test',
          },
          state: posted,
        }),
      },
    })
    const failing = s.setReviewed([A], true)
    await s.postComment({ kind: 'issue', body: 'x' })
    finish[0]?.()
    await expect(failing).rejects.toThrow('offline')
    expect(s.state.posted).toEqual(posted.posted)
    expect(s.state.reviewed).toEqual({})
  })

  it('ignores an answer that describes an older write than the one it already took', async () => {
    /** @type {number[]} */
    const revs = [9, 3]
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: { ...BASE, rev: 8 },
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: async (_pr, marks) =>
          answers({ ...BASE, rev: revs.shift() ?? 0, reviewed: withMarks({}, marks, true) }),
      },
    })
    await s.setReviewed([A], true)
    expect(s.state.rev).toBe(9)
    // A second call answers with an older write, which says nothing new about the page.
    await s.setReviewed([B], true)
    expect(s.state.rev).toBe(9)
    expect(s.state.reviewed).toEqual({ [A]: true, [B]: true })
  })

  it('keeps the exact value a failed change replaced, reason and time included', async () => {
    const before = { at: 'earlier', reason: 'the spec says sum' }
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: { ...BASE, dismissed: { 'fp-1': before } },
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: { putDismissed: () => Promise.reject(new Error('offline')) },
    })
    await expect(s.setDismissed('fp-1', false)).rejects.toThrow('offline')
    expect(s.state.dismissed['fp-1']).toEqual(before)
  })

  it('takes the newest write when an older answer arrives after it', async () => {
    /** @type {Array<(state: import('./contract-types.js').PrState) => void>} */
    const finish = []
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: { ...BASE, rev: 4 },
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: () =>
          new Promise(resolve => {
            finish.push(state => resolve(answers(state)))
          }),
      },
    })
    const first = s.setReviewed([A], true)
    const second = s.setReviewed([B], true)
    // The server wrote the first call (rev 5) and then the second (rev 6), but the answer of
    // the second one overtakes the first on the way back.
    finish[1]?.({ ...BASE, rev: 6, reviewed: { [A]: true, [B]: true } })
    finish[0]?.({ ...BASE, rev: 5, reviewed: { [A]: true } })
    await Promise.all([first, second])
    expect(s.state.rev).toBe(6)
    expect(s.state.reviewed).toEqual({ [A]: true, [B]: true })
  })

  it('takes the state of the answer that comes back last when no write count is given', async () => {
    /** @type {Array<(state: import('./contract-types.js').PrState) => void>} */
    const finish = []
    const s = createReviewSession({
      prNumber: 42,
      artifact,
      files: artifact.files,
      state: BASE,
      capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
      headSha: artifact.pr.headSha,
      mergeBaseSha: artifact.pr.mergeBaseSha,
      api: {
        putReviewed: () =>
          new Promise(resolve => {
            finish.push(state => resolve(answers(state)))
          }),
      },
    })
    const first = s.setReviewed([A], true)
    const second = s.setReviewed([B], true)
    // The second call reaches the server first, so its answer knows only its own mark. The
    // first call is written after it, and its answer, which comes back last, holds both.
    finish[1]?.({ ...BASE, reviewed: { [B]: true } })
    finish[0]?.({
      ...BASE,
      reviewed: { [A]: true, [B]: true },
      updatedAt: 'from the server',
    })
    await Promise.all([first, second])
    expect(s.state.reviewed).toEqual({ [A]: true, [B]: true })
    expect(s.state.updatedAt).toBe('from the server')
  })
})

it('names the canvas diff with every mark, and keeps its own marks over ones keyed to another base', async () => {
  const canvas = { canvasSha: 'c'.repeat(40), canvasMergeBaseSha: 'm'.repeat(40) }
  /** @type {Array<string | undefined>} */
  const answerBases = ['o'.repeat(40), canvas.canvasMergeBaseSha]
  const s = createReviewSession({
    prNumber: 42,
    artifact,
    files: artifact.files,
    state: BASE,
    capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
    headSha: artifact.pr.headSha,
    mergeBaseSha: artifact.pr.mergeBaseSha,
    ...canvas,
    api: {
      putReviewed: async (_pr, marks, _reviewed, input) => {
        expect(input).toMatchObject(canvas)
        return answers({
          ...BASE,
          reviewed: withMarks({}, [...marks, 'elsewhere.ts:elsewhere_ts#1'], true),
          reviewedCanvasSha: canvas.canvasSha,
          reviewedMergeBaseSha: answerBases.shift(),
        })
      },
    },
  })
  // The first answer's marks are keyed to another diff of the canvas's commit, so the page keeps its own.
  await s.setReviewed([A], true)
  expect(s.state.reviewed).toEqual({ [A]: true })
  await s.setReviewed([B], true)
  expect(s.state.reviewed).toEqual({ [B]: true, 'elsewhere.ts:elsewhere_ts#1': true })
})

it('accepts legacy state without a revision or pending list and sends the viewed canvas SHA', async () => {
  const { rev: _rev, pending: _pending, ...legacy } = BASE
  const s = createReviewSession({
    prNumber: 42,
    artifact,
    files: artifact.files,
    state: /** @type {import('./contract-types.js').PrState} */ (legacy),
    capabilities: { canComment: true, tokenKind: 'classic', login: 'octocat' },
    headSha: artifact.pr.headSha,
    mergeBaseSha: artifact.pr.mergeBaseSha,
    canvasSha: 'older-canvas',
    api: {
      putReviewed: async (_pr, marks, reviewed, input) => {
        expect(input).toEqual({
          headSha: artifact.pr.headSha,
          mergeBaseSha: artifact.pr.mergeBaseSha,
          canvasSha: 'older-canvas',
        })
        return answers({ ...legacy, pending: [], reviewed: withMarks({}, marks, reviewed) })
      },
    },
  })
  expect(s.pending).toEqual([])
  await s.setReviewed([A], true)
  expect(s.state.reviewed).toEqual({ [A]: true })
})
