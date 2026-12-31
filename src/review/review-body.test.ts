// @vitest-environment node
// The body of the sign-off review, and the check that decides whether approve is allowed.
import type { CommentsPayload } from '../contract/comments.js'
import { emptyState, type PrState } from '../contract/state.js'
import { HEAD_SHA, RUN_PATH_MARKS, syntheticArtifact } from '../testing/synthetic.js'
import { withMarks } from '../../static/js/progress.js'
import {
  buildReviewBody,
  inlineText,
  REVIEW_BODY_FOOTER,
  stateForCanvas,
  unreviewedLayers,
} from './review-body.js'

const COMMENTS: CommentsPayload = {
  fetchedAt: '2026-09-10T12:00:00.000Z',
  headSha: HEAD_SHA,
  reviewComments: [
    {
      id: 5001,
      author: 'octocat',
      body: 'Look at this',
      path: 'src/app.ts',
      line: 4,
      originalLine: 4,
      side: 'new',
      outdated: false,
      commitId: HEAD_SHA,
      createdAt: '2026-09-10T12:00:00Z',
      updatedAt: '2026-09-10T12:00:00Z',
      url: 'https://github.com/acme/widgets/pull/42#discussion_r5001',
      resolved: false,
    },
  ],
  issueComments: [],
}

function stateWith(partial: Partial<PrState>): PrState {
  return { ...emptyState('2026-09-10T12:00:00.000Z'), ...partial }
}

describe('stateForCanvas', () => {
  it('keeps the marks made on this canvas diff and drops the ones made on another', () => {
    const canvas = { headSha: HEAD_SHA, mergeBaseSha: 'b'.repeat(40) }
    const marked = {
      ...emptyState('2026-09-10T12:00:00.000Z'),
      reviewed: withMarks({}, ['x.ts:x_ts#1'], true),
      reviewedCanvasSha: HEAD_SHA,
    }
    expect(stateForCanvas({ ...marked, reviewedMergeBaseSha: canvas.mergeBaseSha }, canvas)).toEqual({
      ...marked,
      reviewedMergeBaseSha: canvas.mergeBaseSha,
    })
    expect(stateForCanvas({ ...marked, reviewedMergeBaseSha: 'c'.repeat(40) }, canvas).reviewed).toEqual({})
  })
})

describe('unreviewedLayers', () => {
  it('counts only the layers that are not Other', () => {
    const artifact = syntheticArtifact()
    expect(unreviewedLayers(artifact, emptyState('x')).map(l => l.id)).toEqual(['run-path'])
    expect(unreviewedLayers(artifact, stateWith({ reviewed: withMarks({}, RUN_PATH_MARKS, true) }))).toEqual(
      []
    )
  })

  it('counts a layer as reviewed when every one of its files is', () => {
    const artifact = syntheticArtifact()
    const reviewed = {
      ...withMarks({}, RUN_PATH_MARKS, true),
    } as const
    expect(unreviewedLayers(artifact, stateWith({ reviewed: { ...reviewed } }))).toEqual([])
  })
})

describe('inlineText', () => {
  it('puts a title on one line, keeps its code and emphasis, and escapes what opens anything else', () => {
    expect(inlineText('  Sum\ninstead of *product*  ')).toBe('Sum instead of *product*')
    expect(inlineText('[link](x) `code` <b> # | _a_ ~~b~~ \\')).toBe(
      '\\[link\\](x) `code` \\<b\\> \\# \\| _a_ ~~b~~ \\\\'
    )
    // Markdown reads no escapes inside a code span, so a span is copied as written.
    expect(inlineText('`items[0]` and items[0], `Map<K, V>`, ``a`|b`` and a lone ` [x]')).toBe(
      '`items[0]` and items\\[0\\], `Map<K, V>`, ``a`|b`` and a lone ` \\[x\\]'
    )
  })
})

describe('buildReviewBody', () => {
  it('lists the layers read, the points set aside, and the comments posted', () => {
    const artifact = syntheticArtifact()
    const state = stateWith({
      reviewed: withMarks({}, RUN_PATH_MARKS, true),
      dismissed: { 'fp-3': { at: '2026-09-10T12:00:00.000Z' } },
      posted: [{ commentId: 5001, at: '2026-09-10T12:00:00.000Z' }],
    })
    expect(
      buildReviewBody({ artifact, state, comments: COMMENTS, headSha: HEAD_SHA, mentionCanvas: true })
    ).toBe(
      [
        'Reviewed 1 of 1 layer on `aaaaaaa`.',
        '',
        '**Layers reviewed**',
        '- Run path',
        '',
        '**Attention points dismissed**',
        '- Deleted file had no owner',
        '',
        '**Comments posted from the canvas**',
        '- https://github.com/acme/widgets/pull/42#discussion_r5001',
        '',
        REVIEW_BODY_FOOTER,
        '',
      ].join('\n')
    )
  })

  it('counts more than one layer in the head line', () => {
    const artifact = syntheticArtifact()
    const first = artifact.layers[0]
    if (first === undefined) {
      throw new Error('no layer')
    }
    const two = {
      ...artifact,
      layers: [...artifact.layers, { ...first, id: 'layer-3', key: 'third', title: 'Third' }],
    }
    const body = buildReviewBody({
      artifact: two,
      state: emptyState('x'),
      comments: COMMENTS,
      headSha: HEAD_SHA,
      mentionCanvas: true,
    })
    expect(body.split('\n')[0]).toBe('Reviewed 0 of 2 layers on `aaaaaaa`.')
  })

  it('keeps the head line and the footer when nothing was reviewed', () => {
    const artifact = syntheticArtifact()
    expect(
      buildReviewBody({
        artifact,
        state: emptyState('x'),
        comments: COMMENTS,
        headSha: HEAD_SHA,
        mentionCanvas: true,
      })
    ).toBe(`Reviewed 0 of 1 layer on \`aaaaaaa\`.\n\n${REVIEW_BODY_FOOTER}\n`)
  })

  it('leaves the body empty for the reviewer to write when mentionCanvas is off', () => {
    const artifact = syntheticArtifact()
    const state = stateWith({
      reviewed: withMarks({}, RUN_PATH_MARKS, true),
      posted: [{ commentId: 5001, at: '2026-09-10T12:00:00.000Z' }],
    })
    expect(
      buildReviewBody({ artifact, state, comments: COMMENTS, headSha: HEAD_SHA, mentionCanvas: false })
    ).toBe('')
  })

  it('puts the drafts moved into the summary first, under where they were written, even with mentionCanvas off', () => {
    const at = '2026-09-10T12:00:00.000Z'
    const moved = {
      path: 'src/app.ts',
      side: 'new' as const,
      headSha: 'f'.repeat(40),
      createdAt: at,
      updatedAt: at,
    }
    const state = stateWith({
      pending: [
        { ...moved, id: 'a', line: 4, body: 'Mind the guard.', inSummary: true },
        { ...moved, id: 'b', startLine: 2, line: 3, side: 'old', body: 'Why go?', inSummary: true },
        { ...moved, id: 'c', line: 9, body: 'Still on a line.' },
      ],
    })
    const notes =
      'On `src/app.ts:4` at `fffffff`:\n\nMind the guard.\n\nOn `src/app.ts:2-3 (old)` at `fffffff`:\n\nWhy go?'
    const body = (mentionCanvas: boolean) =>
      buildReviewBody({
        artifact: syntheticArtifact(),
        state,
        comments: COMMENTS,
        headSha: HEAD_SHA,
        mentionCanvas,
      })
    expect(body(false)).toBe(notes)
    expect(body(true).startsWith(`${notes}\n\nReviewed 0 of`)).toBe(true)
    // The pull request's author names the files, so no line of a path may run as a command.
    state.pending = [{ ...moved, id: 'd', path: 'a\n/close\nb.ts', line: 4, body: 'x', inSummary: true }]
    expect(body(false)).toBe('On `a\n /close\nb.ts:4` at `fffffff`:\n\nx')
  })

  it('names a posted comment by its id when its url is not cached', () => {
    const artifact = syntheticArtifact()
    const state = stateWith({ posted: [{ commentId: 9999, at: '2026-09-10T12:00:00.000Z' }] })
    expect(
      buildReviewBody({ artifact, state, comments: COMMENTS, headSha: HEAD_SHA, mentionCanvas: true })
    ).toContain('- comment 9999')
  })
})
