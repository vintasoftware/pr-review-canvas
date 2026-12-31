// @vitest-environment node
// Random walks through the routes that save a review, taken by an author with two clones of one pull
// request. They check one rule: nothing you saved disappears, or moves onto code you did not see.
// A walk's steps come from its seed, so a walk that fails takes the same steps again.
//
// The walks leave out three cases: generating in a clone that has not read the canvas comment since
// it last changed, resolving from a page on another canvas than the comment's, and a commit's canvas
// generated again with other chunks in its layers (#241).
import { writeFile } from 'node:fs/promises'
import { readCanvasComment } from '../canvas/comment.js'
import { readCanvasZip } from '../canvas/zip.js'
import type { PrBundle } from '../contract/api.js'
import { reviewedId } from '../contract/keys.js'
import type { PendingComment } from '../contract/pending.js'
import { artifactToModelOutput } from '../review/normalize.js'
import { prepare } from '../review/prepare.js'
import { publish } from '../review/publish.js'
import { ghPost, makeTestContext, moveFakeHead } from '../testing/fakes.js'
import {
  BASE_SHA,
  CANVAS_COMMENT,
  GH_PULL,
  gitFor42,
  sharedGithub,
  SYNTHETIC_DIFF,
  syntheticArtifact,
} from '../testing/synthetic.js'
import { createApp } from './app.js'

const STEPS = 40
// Picked out of the first forty: two catch the bug that #191 fixed, and three the ones #243 fixes.
const SEEDS = [6, 7, 25, 39]

/** A draft as it was saved. `code` is its file's change on the page it was written on. */
interface Draft {
  id: string
  path: string
  line: number
  body: string
  inSummary: boolean
  code: string
}

async function walk(seed: number): Promise<void> {
  let random = seed
  const pick = <T>(from: readonly T[]): T => {
    random = (random * 48_271) % 2_147_483_647
    return from[random % from.length]!
  }
  const trail: string[] = []
  const check = (what: string, actual: unknown, expected: unknown) =>
    expect(actual, `seed ${seed}: ${trail.join(', ')}\n${what}`).toEqual(expected)

  let time = Date.parse('2026-09-10T12:00:00Z')
  const now = () => new Date(time)
  const reviews: Array<{ commit_id: string; body: string; comments?: PendingComment[] }> = []
  const { forge, comments, pull } = sharedGithub(now, {
    'repos/acme/widgets/pulls/42/reviews': ghPost(body => {
      const id = reviews.push(body as (typeof reviews)[number])
      return { id, state: 'COMMENTED', html_url: GH_PULL.html_url }
    }),
  })
  const inComment = () =>
    readCanvasZip(readCanvasComment(comments.get(CANVAS_COMMENT.id)!.body)!.bytes).artifact
  const resolved: Record<string, string> = {}

  // Both clones hold every commit. A push edits one of two files, or none, and a base moves the lines
  // of a third. A commit's canvas has the two chunks of `src/app.ts` in one layer, or in two.
  const git = gitFor42()
  const edits = { app: 2, fresh: 2, none: 0 }
  let appIsSplit = true
  let history: string[] = []
  const showHead = () => {
    const { head, base } = pull
    const onMain = base.ref === 'main'
    const mergeBaseSha = onMain ? BASE_SHA : '9'.repeat(40)
    Object.assign(git.options.refs!, { [`kept/${head.sha}`]: head.sha, [base.ref]: mergeBaseSha })
    moveFakeHead(git, {
      headSha: head.sha,
      mergeBaseSha,
      diff: SYNTHETIC_DIFF.replace('const y = 2', `const y = ${edits.app}`)
        .replace('fresh = true', `fresh = ${edits.fresh}`)
        .replace('@@ -1,3 +1,4 @@', onMain ? '@@ -1,3 +1,4 @@' : '@@ -4,3 +4,4 @@'),
      ahead: Object.fromEntries(history.map(sha => [sha, 1])),
    })
  }
  showHead()

  /** A clone's server, the page open on it, and what was saved from that page. */
  const openClone = async (name: string) => {
    const { ctx, cleanup } = await makeTestContext({ git, gh: forge, now })
    onTestFinished(cleanup)
    const app = createApp(ctx)
    const request = async (method: string, route: string, body?: object, status = 200) => {
      const res = await app.request(`/api/prs/42${route}`, {
        method,
        headers: { host: 'localhost:3010', 'content-type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
      })
      const answer = await res.json()
      check(`${name}: ${method} ${route} ${JSON.stringify(answer.error)}`, res.status, status)
      return answer
    }
    const page: PrBundle = await request('GET', '')
    return { name, ctx, request, page, drafts: [] as Draft[], marked: new Set<string>() }
  }
  type Clone = Awaited<ReturnType<typeof openClone>>

  const codeOf = (diff: Pick<PendingComment, 'headSha' | 'mergeBaseSha'>, path: string) =>
    git.options
      .diffs![`${diff.mergeBaseSha}..${diff.headSha}`]!.split('diff --git ')
      .find(change => change.includes(` b/${path}\n`))!
  /** Every mark the page offers, with the chunks it covers, each with its file's change. */
  const marksOn = ({ artifact, canvas }: PrBundle) =>
    new Map(
      (artifact?.layers ?? []).flatMap(({ key, files }) => {
        const marks = files.map(({ path, hunks }) => {
          const chunks = hunks.map(chunk => `${chunk} ${codeOf(canvas!.manifest!, path)}`)
          return [reviewedId(key, path), chunks] as const
        })
        return [[reviewedId(key), marks.flatMap(([, chunks]) => chunks)] as const, ...marks]
      })
    )
  const isOnHead = ({ page }: Clone, draft: Draft) => draft.code === codeOf(page.pr, draft.path)

  const load = async (clone: Clone, query = pick(['', '?refresh=1'])) => {
    const before = clone.page
    const page: PrBundle = await clone.request('GET', query)
    clone.page = page
    const { headSha, mergeBaseSha } = page.pr
    const [was, is] = [marksOn(before), marksOn(page)]
    const marks = Object.keys(page.state.reviewed)
    // Marks follow onto every canvas but the same commit's on another base.
    const follow =
      page.canvas?.headSha !== before.canvas?.headSha ||
      page.canvas?.manifest?.mergeBaseSha === before.canvas?.manifest?.mergeBaseSha
    check(
      `the page of ${clone.name}`,
      {
        marksOnUnseenCode: marks.filter(id => !is.get(id)?.every(code => clone.marked.has(`${id} ${code}`))),
        marksLost: Object.keys(before.state.reviewed).filter(
          id => follow && was.get(id)?.join() === is.get(id)?.join() && !marks.includes(id)
        ),
        draftsOnHead: page.state.pending
          .filter(p => !p.inSummary && p.headSha === headSha && p.mergeBaseSha === mergeBaseSha)
          .map(p => p.id),
      },
      {
        marksOnUnseenCode: [],
        marksLost: [],
        draftsOnHead: clone.drafts.filter(d => !d.inSummary && isOnHead(clone, d)).map(d => d.id),
      }
    )
  }

  const write = (clone: Clone, method: string, route: string, body: object, status?: number) => {
    const { headSha, mergeBaseSha } = clone.page.pr
    return clone.request(method, route, { ...body, headSha, mergeBaseSha }, status)
  }

  const moves = {
    push: () => {
      const file = pick(['app', 'fresh', 'none'] as const)
      const rebased = pick([true, false, false])
      edits[file] = pick([2, 3, 4])
      appIsSplit = pick([true, false])
      history = rebased ? [] : [...history, pull.head.sha]
      trail.push(`(${file}${rebased ? ', rebased' : ''})`)
      pull.head.sha = (0xc00 + trail.length).toString(16).padEnd(40, '0')
      showHead()
    },
    base: () => {
      pull.base = { ref: pull.base.ref === 'main' ? 'release' : 'main' }
      showHead()
    },
    load,
    generate: async (clone: Clone) => {
      await load(clone, '?refresh=1')
      const run = { force: clone.page.stale?.relation === 'other-base', log: () => undefined }
      const { status, canvasDir } = await prepare(clone.ctx, { kind: 'pr', number: 42 }, run)
      if (status === 'exists') return
      const model = artifactToModelOutput(syntheticArtifact())
      const [first, last] = model.layers
      if (!appIsSplit) first!.files[0]!.hunks.push(...last!.files.shift()!.hunks)
      await writeFile(`${canvasDir}/model.json`, JSON.stringify(model))
      await publish(clone.ctx, canvasDir, { agent: 'claude', harness: 'claude-code', allowStale: false })
      await load(clone, '')
    },
    draft: async (clone: Clone) => {
      const file = pick(clone.page.files.filter(f => f.hunks.some(h => h.newLines > 0)))
      const draft = { path: file.path, line: pick(file.hunks).newStart, body: `draft ${trail.length}` }
      const { state } = await write(clone, 'POST', '/pending', { ...draft, side: 'new' }, 201)
      const code = codeOf(clone.page.pr, file.path)
      clone.drafts.push({ id: state.pending.at(-1).id, ...draft, inSummary: false, code })
    },
    edit: async (clone: Clone) => {
      if (clone.drafts.length === 0) return
      const draft = pick(clone.drafts)
      draft.body = `edit ${trail.length}`
      // The page offers to move a draft left on an earlier diff to the review's summary.
      draft.inSummary ||= !isOnHead(clone, draft)
      const edit = { body: draft.body, inSummary: draft.inSummary || undefined }
      await write(clone, 'PATCH', `/pending/${draft.id}`, edit)
    },
    mark: async (clone: Clone) => {
      const { canvas, state } = clone.page
      const [id, chunks] = pick([...marksOn(clone.page)])
      const canvasDiff = { canvasSha: canvas!.headSha, canvasMergeBaseSha: canvas!.manifest!.mergeBaseSha }
      await write(clone, 'PUT', `/reviewed/${id}`, { reviewed: true, ...canvasDiff })
      state.reviewed[id] = true
      for (const code of chunks) clone.marked.add(`${id} ${code}`)
    },
    resolve: async (clone: Clone) => {
      const { generatedAt, points } = clone.page.artifact!
      if (generatedAt !== inComment().generatedAt) return load(clone, '?refresh=1')
      const { fingerprint } = pick(points)
      const settled = resolved[fingerprint] === undefined
      const reason = `reason ${trail.length}`
      await write(clone, 'PUT', `/points/${fingerprint}/settled`, { settled, reason })
      if (settled) resolved[fingerprint] = reason
      else delete resolved[fingerprint]
    },
    submit: async (clone: Clone) => {
      const summary = clone.drafts.filter(d => d.inSummary)
      const inline = clone.drafts.filter(d => !d.inSummary)
      const refused = !inline.every(d => isOnHead(clone, d))
      await write(clone, 'POST', '/review', { event: 'COMMENT' }, refused ? 409 : 201)
      if (refused) return
      const sent = reviews.at(-1)!
      const words = (d: Pick<Draft, 'path' | 'line' | 'body'>) => `${d.path}:${d.line} ${d.body}`
      check(
        'the review on GitHub',
        [sent.commit_id, (sent.comments ?? []).map(words), summary.filter(d => sent.body.includes(d.body))],
        [clone.page.pr.headSha, inline.map(words), summary]
      )
      clone.drafts = []
    },
  }

  const here = await openClone('here')
  await moves.generate(here)
  const clones = [here, await openClone('there')]
  for (let step = 0; step < STEPS; step++) {
    time += 60_000
    const clone = pick(clones)
    const anyPage = ['push', 'base', 'load', 'generate', 'edit', 'mark'] as const
    // The page of an outdated canvas offers none of the others.
    const readyPage = [...anyPage, 'draft', 'resolve', 'resolve', 'submit'] as const
    const act = pick(clone.page.status === 'ready' ? readyPage : anyPage)
    trail.push(`${clone.name} ${act}`)
    await moves[act](clone)
    const settled = Object.entries(inComment().settled ?? {}).map(([point, { reason }]) => [point, reason])
    check('resolutions in the canvas comment', Object.fromEntries(settled), resolved)
    for (const { name, request, drafts } of clones) {
      const pending: PendingComment[] = (await request('GET', '/state')).state.pending
      const saved = pending.map(p => {
        const { id, path, line, body, inSummary = false } = p
        return { id, path, line, body, inSummary, code: codeOf(p, path) }
      })
      check(`drafts of ${name}`, saved, drafts)
    }
  }
}

it.each(SEEDS)('nothing saved disappears or moves onto other code, seed %i', walk)
