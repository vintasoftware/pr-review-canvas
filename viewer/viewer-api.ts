// The local server's /api routes, answered in the browser for one GitHub pull request. The page's
// modules call fetch as they do against `pr-review serve`; this module answers the read routes from
// GitHub's API and the canvas comment, keeps marks in the browser and the pending review as
// GitHub's own, posts comments and reviews as the signed-in reader, and refuses what needs the
// local app (chat, generation, import).
import type { z } from 'zod'
import type {
  Capabilities,
  CarriedOverInfo,
  FileResponse,
  PrBundle,
  ReviewBodyResponse,
  StaleInfo,
  StateResponse,
} from '../src/contract/api.js'
import { PostCommentInputSchema, type PostCommentResult, withPosted } from '../src/contract/comments.js'
import {
  AddPendingInputSchema,
  AddPendingReplyInputSchema,
  EditPendingInputSchema,
} from '../src/contract/pending.js'
import { PostReviewInputSchema } from '../src/contract/reviews.js'
import { keyedValues, SETTLED_DECISION_KEY } from '../src/git/commit-lines.js'
import { parseUnifiedDiff, toFileEntry, toPatchMap } from '../src/git/diff-collector.js'
import { checkInlineTarget } from '../src/git/patch-lines.js'
import { postComment } from '../src/github/post-comment.js'
import {
  addDraft,
  addDraftReply,
  deleteDraft,
  discardReview,
  editDraft,
  type PendingReview,
  pendingReviewRefusal,
  readPendingReview,
  submitReview as submitPending,
} from '../src/github/pending-review.js'
import { type MarksForCanvas, marksFrom } from '../src/review/carry-marks.js'
import {
  buildReviewBody,
  type ReviewBodyInput,
  stateForCanvas,
  unreviewedLayers,
  VIEWER_REVIEW_BODY_FOOTER,
} from '../src/review/review-body.js'
import {
  authorSignOffReason,
  settlementCommentBody,
  tallyCanvas,
  withSettlement,
} from '../src/review/self-review.js'
import {
  refuseAuthorSignOff,
  requireLayersReviewed,
  requireSameDiff,
  signOffOnStaleCanvas,
} from '../src/review/sign-off-guards.js'
import { AppError } from '../src/server/app-error.js'
import type { StateStore } from '../src/store/state-store.js'
import type { Derived, DiffedCommit } from '../src/store/derived-store.js'
import { buildCanvasComment, readCanvasComment, viewerPrUrl, viewerUrlOf } from '../src/canvas/comment.js'
import { parseCanvasZipName, rankCandidates, sameRepo } from '../src/canvas/name.js'
import { isLargePr } from '../src/contract/large-pr.js'
import { buildSkillCommand } from '../src/review/skill-command.js'
import { explainsHead, sameDiff } from '../static/js/diff-identity.js'
import type { CanvasManifest } from '../src/contract/canvas-manifest.js'
import type { CommentsPayload, IssueComment } from '../src/contract/comments.js'
import type { Pr, ReviewArtifact, Settlement } from '../src/contract/review-artifact.js'
import { SettleInputSchema, type SettleResponse } from '../src/contract/self-review.js'
import type { PrState } from '../src/contract/state.js'
import { readCanvasZip, zipCanvas } from '../src/canvas/zip.js'
import { GITHUB_COMMENT_LIMIT, shareGithubCanvas } from '../src/github/canvas-comment.js'
import { oneAtATime } from '../src/server/one-at-a-time.js'
import { isAuthor } from '../static/js/host.js'
import { fetchComments, mapIssueComment } from '../src/github/comments.js'
import { mapPull } from '../src/github/pr.js'
import { commentAuthor, hasGithubRole, isReviewAuthor } from '../src/host/canvas-author.js'
import { fetchAllPages, HostCliError } from '../src/host/client.js'
import { toPr } from '../src/host/pr.js'
import type { BrowserGithub } from './github-client.js'
import type { BrowserState } from './review-state.js'

export interface ViewerTarget {
  owner: string
  repo: string
  number: number
}

export interface ApiAnswer {
  status: number
  body: unknown
}

const LOCAL_APP_HINT = 'install the CLI and run pr-review serve for this'

const notInViewer = (what: string) =>
  new AppError('NOT_IMPLEMENTED', `${what} is not available in the viewer`, 501, LOCAL_APP_HINT)

/** The largest file the rendered view reads: the local app's cap, `MATERIALIZE_MAX_BYTES`. */
const FILE_MAX_BYTES = 1024 * 1024

/**
 * Whether a comment's author may supply the canvas, by the local app's rule
 * (`src/host/canvas-author.ts`): the pull request's author, or an owner, member, or collaborator.
 */
function trustedAuthor(
  comment: Pick<IssueComment, 'author' | 'authorAssociation'>,
  prAuthor: string
): boolean {
  return isReviewAuthor(comment.author, prAuthor) || hasGithubRole(commentAuthor(comment))
}

/** A diff as GitHub sends it: `git diff` text, read with the server's parser. */
function diffFromText(text: string): Derived {
  const collected = parseUnifiedDiff(text)
  return { files: collected.map(toFileEntry), patches: toPatchMap(collected) }
}

/** Over 400 files or 50 000 changed lines, as the local app counts it. */
function largePr(diff: Derived): boolean {
  const counts = diff.files.reduce(
    (n, f) => ({ ...n, additions: n.additions + f.additions, deletions: n.deletions + f.deletions }),
    { files: diff.files.length, additions: 0, deletions: 0 }
  )
  return isLargePr(counts)
}

const APP_WRITE_HINT =
  'the GitHub App needs the Pull requests: read and write permission, and must be installed on this repository'

/**
 * Signed out, the reader cannot post. Signed in, a GitHub App token cannot say what it may do, so
 * posting is offered and GitHub decides, as the local app does with a fine-grained token.
 */
function capabilitiesFor(login: string | null): Capabilities {
  if (login === null) {
    return {
      canComment: false,
      tokenKind: 'none',
      login,
      reason: 'sign in with GitHub to post comments and reviews',
      hint: 'use sign in with GitHub at the top of the page',
    }
  }
  return {
    canComment: 'unknown',
    tokenKind: 'github-app',
    login,
    reason: 'GitHub decides whether the app may post here',
    hint: APP_WRITE_HINT,
  }
}

/** A route's answer with a status other than 200, as a write's 201. */
class Answer {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown) {
    this.status = status
    this.body = body
  }
}

/** The page's JSON body, checked against the schema the server reads it with. */
function parseBody<T>(schema: z.ZodType<T>, body: unknown, expected: string): T {
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw new AppError('BAD_REQUEST', `send a JSON body: ${expected}`, 400, parsed.error.issues[0]?.message)
  }
  return parsed.data
}

/**
 * What GitHub said, for the reader. The client words its failures like the local app's CLI errors
 * (`gh api <path> failed (1): HTTP 403: …`) so the shared code can read the status; the page names
 * no CLI, so it shows the status and GitHub's message only.
 */
function githubMessage(err: unknown): string {
  return err instanceof HostCliError ? err.stderr.trim() : err instanceof Error ? err.message : String(err)
}

const isNotFound = (err: unknown): boolean => /HTTP 404/.test(githubMessage(err))

/** GitHub's refusal of a write, as the page's error envelope. */
function writeError(err: unknown): AppError {
  if (err instanceof AppError) return err
  const message = err instanceof Error ? err.message : String(err)
  const refusal = pendingReviewRefusal(message)
  if (refusal !== null) return refusal
  if (/HTTP 401/.test(message)) {
    return new AppError('GH_UNAUTHENTICATED', 'sign in with GitHub to post', 401, 'sign in again')
  }
  if (/HTTP 40[34]/.test(message)) {
    return new AppError(
      'COMMENT_FORBIDDEN',
      `GitHub refused the post: ${githubMessage(err)}`,
      403,
      APP_WRITE_HINT
    )
  }
  return new AppError('GITHUB_API_ERROR', githubMessage(err), 502)
}

/** The review body the local app writes, signed as the viewer's: no local app wrote it. */
function viewerReviewBody(input: Omit<ReviewBodyInput, 'mentionCanvas' | 'footer'>): string {
  return buildReviewBody({ ...input, mentionCanvas: true, footer: VIEWER_REVIEW_BODY_FOOTER })
}

interface SharedCanvas {
  manifest: CanvasManifest
  artifact: ReviewArtifact
  commentUrl: string
  /** This viewer's page for the pull request, linked by the author's revision when the comment links one. */
  viewerUrl?: string
}

interface Loaded {
  pr: Pr
  comments: CommentsPayload
  canvas: SharedCanvas | null
  warnings: string[]
}

export function createViewerApi(
  target: ViewerTarget,
  deps: {
    gh: BrowserGithub
    /**
     * The review state, keyed per reader: the anonymous reader keeps the pull request's own key,
     * and each GitHub login gets its own, so a browser shared by two people never sends one
     * person's drafts, or counts their marks, under the other's name.
     */
    state: StateStore<string>
    /** Lets the marks the browser keeps on a canvas read back under its names (review-state.ts). */
    learn?: (artifact: ReviewArtifact) => Promise<void>
    /** The canvas the reader's marks were made on, for them to follow onto another (review-state.ts). */
    markedCanvas?: BrowserState['markedCanvas']
    now?: () => Date
    /** Where an owner installs the GitHub App, to name in a not-found answer to a signed-in reader. */
    installUrl?: string
    /** Whether this tab resolves the canvas's points, rather than another tab (resolve-lock.ts). */
    resolving?: (canvasSha: string) => Promise<boolean>
    /** Where the browser keeps the point each draft came from (review-state.ts); memory by default. */
    links?: Pick<BrowserState, 'links' | 'setLinks'>
    /** The pause between two draft writes, in ms: GitHub asks for a second between mutations. */
    draftGap?: number
    /** This page's address without its query, for the viewer link of a canvas comment it revises. */
    pageUrl?: string
  }
) {
  const { gh, state: store } = deps
  const kept = new Map<string, Record<string, string>>()
  const links = deps.links ?? {
    links: (key: string) => Promise.resolve(kept.get(key) ?? {}),
    setLinks: (key: string, value: Record<string, string>) => Promise.resolve(void kept.set(key, value)),
  }
  const draftGap = deps.draftGap ?? 1000
  const now = deps.now ?? (() => new Date())
  const repoPath = `repos/${target.owner}/${target.repo}`
  const prKey = `github/${target.owner}/${target.repo}/${target.number}`.toLowerCase()
  const keyOf = (reader: string | null): string =>
    reader === null ? prKey : `${prKey}@${reader.toLowerCase()}`
  const diffs = new Map<string, Promise<Derived>>()
  let loading: Promise<Loaded> | null = null
  /** One revision of a canvas at a time, so the comment shared last holds every settlement. */
  const reviseInTurn = oneAtATime<string>()
  /** Each reader's pending review on GitHub, as last read. */
  const reviews = new Map<string, PendingReview>()
  /** One draft write at a time, as GitHub asks of content it creates. */
  const draftTurn = oneAtATime<string>()
  let lastDraftWrite = 0
  /**
   * The drafts and reviews this page deleted. GitHub can answer a read made right after a
   * deletion with what it deleted, and never gives an id out again.
   */
  const deleted = new Set<string>()

  function diffOf(mergeBaseSha: string, headSha: string): Promise<Derived> {
    const key = `${mergeBaseSha}...${headSha}`
    let found = diffs.get(key)
    if (found === undefined) {
      found = gh.diff(target.owner, target.repo, mergeBaseSha, headSha).then(diffFromText)
      found.catch(() => diffs.delete(key))
      diffs.set(key, found)
    }
    return found
  }

  /**
   * The reader's pending review, read from GitHub, with the point each draft came from. A link
   * whose draft is gone is dropped.
   */
  async function readReview(reader: string, pr: Pr): Promise<PendingReview> {
    const key = keyOf(reader)
    const review = await readPendingReview(gh, pr.repo, target.number, pr.mergeBaseSha)
    if (review.review !== null && deleted.has(review.review.id)) {
      review.review = null
      review.drafts = []
      review.fileDrafts = 0
    }
    review.drafts = review.drafts.filter(d => !deleted.has(d.id))
    const known = await links.links(key)
    const live = Object.fromEntries(Object.entries(known).filter(([id]) => review.restIds.has(id)))
    if (Object.keys(live).length !== Object.keys(known).length) await links.setLinks(key, live)
    review.drafts = review.drafts.map(d => {
      const point = live[d.id]
      return point === undefined ? d : { ...d, pointFingerprint: point }
    })
    reviews.set(key, review)
    return review
  }

  /** The state with the reader's drafts as last read from GitHub. */
  const withDrafts = (key: string, s: PrState): PrState => ({ ...s, pending: reviews.get(key)?.drafts ?? [] })

  /**
   * Changes the reader's pending review on GitHub, a second after the last change, and answers
   * the state with the review read again. A new `rev` lets the page take this answer over one a
   * mark gave meanwhile. A failed change is never retried: the review is read again, so the page
   * shows what GitHub holds.
   */
  function draftWrite(
    reader: string | null,
    pr: Pr,
    write: (review: PendingReview, key: string) => Promise<void>
  ): Promise<StateResponse> {
    const key = keyOf(requireLogin(reader))
    return draftTurn(key, async () => {
      const wait = lastDraftWrite + draftGap - Date.now()
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
      try {
        await write(reviews.get(key) ?? (await readReview(reader!, pr)), key)
      } catch (err) {
        await readReview(reader!, pr).catch(() => undefined)
        throw writeError(err)
      } finally {
        lastDraftWrite = Date.now()
      }
      await readReview(reader!, pr)
      return stateBody(key, await store.update(key, s => ({ ...s })))
    })
  }

  /**
   * The canvas the pull request carries, read like the local app reads a canvas comment
   * (src/host/attachments.ts): only from the pull request's author or someone with a role on the
   * repository, since anyone can comment on a public one, and ranked the same way, a canvas of the
   * head first, then one exported for this pull request, then the newest. One that cannot be read,
   * or whose commit GitHub no longer has, gives way to the next.
   */
  async function findCanvas(
    comments: IssueComment[],
    pr: Pr,
    warnings: string[]
  ): Promise<SharedCanvas | null> {
    const repo = { owner: target.owner, name: target.repo }
    const candidates = comments.flatMap((comment, order) => {
      const embedded = readCanvasComment(comment.body)
      const parsed = embedded === null ? null : parseCanvasZipName(embedded.name, repo)
      if (embedded === null || parsed === null) return []
      if (!trustedAuthor(comment, pr.author)) {
        warnings.push(
          `the canvas comment at ${comment.url} is by @${comment.author}, who is neither the pull request's author nor an owner, member, or collaborator of ${target.owner}/${target.repo}; skipped`
        )
        return []
      }
      return [{ comment, bytes: embedded.bytes, parsed, postedAt: comment.updatedAt, order }]
    })
    for (const { comment, bytes } of rankCandidates(candidates, {
      headSha: pr.headSha,
      prNumber: target.number,
    })) {
      let contents: ReturnType<typeof readCanvasZip>
      try {
        contents = readCanvasZip(bytes)
      } catch (err) {
        warnings.push(`the canvas comment at ${comment.url} could not be read: ${githubMessage(err)}`)
        continue
      }
      const { repo: canvasRepo } = contents.manifest
      if (!sameRepo(canvasRepo, repo)) {
        warnings.push(
          `the canvas comment at ${comment.url} is for ${canvasRepo.owner}/${canvasRepo.name}; skipped`
        )
        continue
      }
      if (contents.prNumber !== undefined && contents.prNumber !== target.number) {
        warnings.push(`the canvas comment at ${comment.url} is for #${contents.prNumber}; skipped`)
        continue
      }
      try {
        await diffOf(contents.manifest.mergeBaseSha, contents.manifest.headSha)
      } catch (err) {
        if (!isNotFound(err)) throw err
        warnings.push(`the canvas comment at ${comment.url} is for a commit GitHub does not have; skipped`)
        continue
      }
      // A comment that links the viewer keeps a link, to this viewer: the link's text came from
      // whoever posted the comment, and the author's revision posts it under the author's name.
      const viewerUrl =
        deps.pageUrl !== undefined && viewerUrlOf(comment.body) !== undefined
          ? viewerPrUrl(deps.pageUrl, repo, target.number)
          : undefined
      return {
        manifest: contents.manifest,
        artifact: contents.artifact,
        commentUrl: comment.url,
        ...(viewerUrl === undefined ? {} : { viewerUrl }),
      }
    }
    return null
  }

  /**
   * What the head is diffed from, as src/git/pr-refs.ts picks it: the base branch, or for a merged
   * pull request the base as it was at merge time, the merge commit's first parent. Today's base
   * tip contains a merged head, so it would give an empty diff.
   */
  async function diffBase(baseRef: string, mergeCommitSha: string | null): Promise<string> {
    if (mergeCommitSha === null) return encodeURIComponent(baseRef)
    const commit = (await gh.api(`${repoPath}/commits/${mergeCommitSha}`)) as {
      parents: Array<{ sha: string }>
    }
    return commit.parents[0]!.sha
  }

  /** The login GitHub reported for the token it was asked with. */
  let holder: { token: string; login: string } | null = null

  /**
   * The signed-in reader's login, or null when reading anonymously. GitHub is asked once per token,
   * so a mark is stored without waiting on a request.
   */
  async function login(): Promise<string | null> {
    const token = await gh.authToken()
    if (token === null) return null
    if (holder?.token !== token)
      holder = { token, login: ((await gh.api('user')) as { login: string }).login }
    return holder.login
  }

  async function prNotFound(): Promise<AppError> {
    const name = `${target.owner}/${target.repo}#${target.number}`
    const signedIn = (await gh.authStatus()).authenticated
    const message = signedIn
      ? `${name} was not found, or the GitHub App is not installed where it can read ${target.owner}/${target.repo}`
      : `${name} was not found, or is not public`
    const hint = !signedIn
      ? 'sign in with GitHub to open a private repository'
      : deps.installUrl === undefined
        ? undefined
        : `ask an admin of ${target.owner} to install the app: ${deps.installUrl}`
    return new AppError('PR_NOT_FOUND', message, 404, hint)
  }

  /**
   * The pull request and the merge base its diff runs from. `read` is the client's cached read, or
   * its fresh one when a write must see the head as GitHub has it now.
   */
  async function readPr(read: (path: string) => Promise<unknown>): Promise<Pr> {
    const raw = await read(`${repoPath}/pulls/${target.number}`).catch(async (err: unknown) => {
      if (isNotFound(err)) throw await prNotFound()
      throw err
    })
    const meta = mapPull(raw)
    const compare = (await read(
      `${repoPath}/compare/${await diffBase(meta.baseRef, meta.mergeCommitSha)}...${meta.headSha}`
    )) as { merge_base_commit: { sha: string } }
    const mergeBaseSha = compare.merge_base_commit.sha
    return toPr(meta, { owner: target.owner, name: target.repo }, { headSha: meta.headSha, mergeBaseSha })
  }

  async function load(): Promise<Loaded> {
    const pr = await readPr(path => gh.api(path))
    const fetched = await fetchComments(gh, pr.repo, target.number, pr.headSha, now)
    // GraphQL needs a token, so resolved threads read as open; that is expected here, not news.
    const warnings = fetched.warnings.filter(w => !w.startsWith('resolved state unavailable'))
    const canvas = await findCanvas(fetched.payload.issueComments, pr, warnings)
    if (canvas !== null) await deps.learn?.(canvas.artifact)
    return { pr, comments: fetched.payload, canvas, warnings }
  }

  function loaded(refresh: boolean): Promise<Loaded> {
    if (loading === null || refresh) {
      if (refresh) gh.refresh()
      loading = load()
      loading.catch(() => {
        loading = null
      })
    }
    return loading
  }

  /** Adds what the reader just posted to the loaded comments, so the review body links it. */
  function keepPosted(posted: PostCommentResult[]): void {
    loading = loading?.then(l => ({ ...l, comments: withPosted(l.comments, posted) })) ?? null
  }

  /**
   * The `Settled-decision` lines of a diff's commits, which the local app's carry-over rule
   * compares after the patches (src/review/carry-over.ts): a commit that only settles a decision
   * leaves the diff as it was, and the canvas without the decision.
   */
  async function decisionLines(diff: DiffedCommit): Promise<string> {
    const compare = (await gh.api(`${repoPath}/compare/${diff.mergeBaseSha}...${diff.headSha}`)) as {
      commits: Array<{ commit: { message: string } }>
    }
    return compare.commits.flatMap(c => keyedValues(c.commit.message, SETTLED_DECISION_KEY)).join('\n')
  }

  /** How a canvas of another diff relates to the head, as the local app's stale bar says it. */
  async function staleRelation(pr: Pr, manifest: CanvasManifest): Promise<StaleInfo> {
    const base = { canvasHeadSha: manifest.headSha, currentHeadSha: pr.headSha }
    if (manifest.headSha === pr.headSha) {
      return {
        ...base,
        relation: 'other-base',
        canvasMergeBaseSha: manifest.mergeBaseSha,
        currentMergeBaseSha: pr.mergeBaseSha,
      }
    }
    try {
      const compare = (await gh.api(`${repoPath}/compare/${manifest.headSha}...${pr.headSha}`)) as {
        status?: unknown
        ahead_by?: unknown
      }
      if (compare.status === 'ahead' && typeof compare.ahead_by === 'number') {
        return { ...base, relation: 'ancestor', commitsBehind: compare.ahead_by }
      }
    } catch {
      // A force-pushed canvas commit may be gone from GitHub: it is on no line of the head.
    }
    return { ...base, relation: 'unrelated' }
  }

  /** The marks that count on the shared canvas, by the local app's rules. */
  const marksOnCanvas = (key: string, canvas: SharedCanvas, stored: PrState): Promise<MarksForCanvas> =>
    marksFrom(
      {
        markedCanvas: async sha => (await deps.markedCanvas?.(key, sha)) ?? null,
        // Any refusal but a missing commit stops here: read as no diff, it would drop the marks.
        diffOf: commit =>
          diffOf(commit.mergeBaseSha, commit.headSha).catch((err: unknown) => {
            if (isNotFound(err)) return null
            throw err
          }),
      },
      canvas.artifact,
      canvas.manifest,
      stored
    )

  async function bundle(refresh: boolean, reader: string | null): Promise<PrBundle> {
    const { pr, comments, canvas, warnings: loadWarnings } = await loaded(refresh)
    const key = keyOf(reader)
    const warnings = [...loadWarnings]
    if (reader !== null) {
      try {
        const { fileDrafts } = await readReview(reader, pr)
        if (fileDrafts > 0) {
          warnings.push(
            `${fileDrafts} of your pending comments ${fileDrafts === 1 ? 'is' : 'are'} on a whole file or on code GitHub no longer shows. The page cannot show ${fileDrafts === 1 ? 'it' : 'them'}, and ${fileDrafts === 1 ? 'it goes' : 'they go'} out with your review; see the review on GitHub.`
          )
        }
      } catch (err) {
        reviews.delete(key)
        warnings.push(`Your pending review on GitHub could not be read: ${githubMessage(err)}`)
      }
    }
    const stored = withDrafts(key, await store.read(key))
    const common = {
      pr,
      // The comments are cached, while the review was just read.
      comments: { ...comments, pendingReview: (reviews.get(key)?.review ?? null) !== null },
      capabilities: capabilitiesFor(reader),
      selfReview: false,
      authorSignOffReason: authorSignOffReason(reader, pr, 'pull request'),
      chat: { enabled: false, acpx: false },
      // The author's settlements update the canvas comment.
      canvasComment: true,
      mentionCanvas: true,
      // The command the local app shows: a canvas of the head itself is written again with --force.
      skillCommand: buildSkillCommand(target.number, { force: canvas?.manifest.headSha === pr.headSha }),
      warnings,
    }

    // With no canvas the page draws no diff, so none is asked of GitHub.
    if (canvas === null) {
      return {
        ...common,
        status: 'missing',
        files: [],
        derivable: true,
        state: stateForCanvas(stored, pr),
        largePr: false,
      }
    }

    const { manifest } = canvas
    const artifact: ReviewArtifact = { ...canvas.artifact, source: 'import' }
    const info = { headSha: manifest.headSha, source: 'import' as const, manifest }
    const own = await diffOf(manifest.mergeBaseSha, manifest.headSha)
    let status: PrBundle['status'] = 'ready'
    let carriedOver: CarriedOverInfo | undefined
    let stale: StaleInfo | undefined
    if (!sameDiff(manifest, pr)) {
      const head = await diffOf(pr.mergeBaseSha, pr.headSha)
      const stands = explainsHead(own, head) && (await decisionLines(manifest)) === (await decisionLines(pr))
      if (!stands) {
        status = 'stale'
        stale = await staleRelation(pr, manifest)
      } else if (manifest.headSha !== pr.headSha) {
        // The head's own canvas on another base with the same diff is simply ready, as locally.
        const relation = await staleRelation(pr, manifest)
        carriedOver = {
          canvasHeadSha: manifest.headSha,
          currentHeadSha: pr.headSha,
          ...(relation.relation === 'ancestor' ? { commitsBehind: relation.commitsBehind } : {}),
        }
      }
    }
    // The author resolves points on a canvas of the head, as the local app's settle route requires,
    // from one tab of this browser at a time.
    const selfReview =
      status === 'ready' && isAuthor(reader, pr) && ((await deps.resolving?.(manifest.headSha)) ?? true)
    const marks = await marksOnCanvas(key, canvas, stored)
    return {
      ...common,
      selfReview,
      status,
      files: own.files,
      derivable: true,
      artifact,
      canvas: info,
      state: marks.state,
      ...(marks.carriedFrom === undefined ? {} : { marksCarriedFrom: marks.carriedFrom }),
      largePr: largePr(own),
      ...(carriedOver === undefined ? {} : { carriedOver }),
      ...(stale === undefined ? {} : { stale }),
    }
  }

  /** The diff on screen: the canvas's own commits when `headSha` names the canvas, else the head's. */
  const onScreen = (pr: Pr, canvas: SharedCanvas, headSha: string): DiffedCommit =>
    headSha === canvas.manifest.headSha ? canvas.manifest : pr

  async function patches(
    headSha: string | null
  ): Promise<{ headSha: string; patches: Record<string, string> }> {
    const { pr, canvas } = await loaded(false)
    const named = headSha ?? pr.headSha
    if (canvas === null) return { headSha: named, patches: {} }
    const { mergeBaseSha, headSha: head } = onScreen(pr, canvas, named)
    return { headSha: named, patches: (await diffOf(mergeBaseSha, head)).patches }
  }

  /**
   * One side of a changed file, whole, for the rendered Markdown view: read at the head of the diff
   * on screen, or at its merge base for the old side.
   */
  async function file(query: URLSearchParams): Promise<FileResponse> {
    const path = query.get('path')
    const side = query.get('side')
    if (!path || (side !== 'new' && side !== 'old')) {
      throw new AppError('BAD_REQUEST', 'file needs path and side (new|old)', 400)
    }
    const { pr, canvas } = await loaded(false)
    const diff = canvas === null ? pr : onScreen(pr, canvas, query.get('headSha') ?? pr.headSha)
    const sha = side === 'new' ? diff.headSha : diff.mergeBaseSha
    let text: string
    try {
      text = await gh.file(target.owner, target.repo, path, sha)
    } catch (err) {
      // `handle` reports any other 404 as a GitHub error, where this one names the missing file.
      if (!isNotFound(err)) throw err
      throw new AppError('NOT_FOUND', `GitHub does not have ${path} at commit ${sha.slice(0, 7)}`, 404)
    }
    if (new Blob([text]).size > FILE_MAX_BYTES) {
      throw new AppError('NOT_FOUND', `${path} is over 1 MB, which is too large to render here`, 404)
    }
    return { path, side, headSha: diff.headSha, text }
  }

  const stateBody = (key: string, s: PrState): StateResponse => ({
    prNumber: target.number,
    state: withDrafts(key, s),
  })

  /**
   * The pull request, refusing a write made from a page drawn on another diff. A page that names
   * its diff gets it checked against the head and base GitHub reports now: the copy loaded with the
   * page would still hold the head it was drawn on, however many commits were pushed since. Only
   * the pull request is read again, not its comments.
   */
  async function currentPr(page: { headSha?: string | undefined; mergeBaseSha?: string | undefined }) {
    if (page.headSha === undefined && page.mergeBaseSha === undefined) return (await loaded(false)).pr
    const pr = await readPr(path => gh.apiFresh(path))
    requireSameDiff(page, pr)
    return pr
  }

  /** Refuses a line the diff on screen does not show. */
  async function requireInlineTarget(pr: Pr, line: Parameters<typeof checkInlineTarget>[1]) {
    const problem = checkInlineTarget((await diffOf(pr.mergeBaseSha, pr.headSha)).files, line)
    if (problem !== null) {
      throw new AppError('COMMENT_LINE_NOT_IN_DIFF', problem, 422, 'comment on a line the diff shows')
    }
  }

  function requireLogin(reader: string | null): string {
    if (reader === null) {
      throw new AppError(
        'GH_UNAUTHENTICATED',
        'sign in with GitHub to post',
        401,
        'use sign in with GitHub at the top of the page'
      )
    }
    return reader
  }

  /** The canvas a review signs off on, with the marks made on it: only one that describes the head. */
  async function signOffCanvas(reader: string | null): Promise<{
    artifact: ReviewArtifact
    state: PrState
    comments: CommentsPayload
    pr: Pr
  }> {
    const shown = await bundle(false, reader)
    if (shown.status !== 'ready' || shown.artifact === undefined) throw signOffOnStaleCanvas()
    return { artifact: shown.artifact, state: shown.state, comments: shown.comments, pr: shown.pr }
  }

  async function postOnPr(body: unknown, reader: string | null): Promise<Answer> {
    const input = parseBody(PostCommentInputSchema, body, 'an inline, reply, or issue comment')
    requireLogin(reader)
    const pr = await currentPr(input)
    if (input.kind === 'inline') await requireInlineTarget(pr, input)
    let posted: Awaited<ReturnType<typeof postComment>>
    try {
      posted = await postComment(gh, pr.repo, target.number, pr.headSha, input)
    } catch (err) {
      throw writeError(err)
    }
    keepPosted([posted])
    const entry = {
      commentId: posted.comment.id,
      ...(input.kind === 'inline' && input.pointFingerprint !== undefined
        ? { pointFingerprint: input.pointFingerprint }
        : {}),
      ...(input.kind === 'inline' && input.proposalFingerprint !== undefined
        ? { proposalFingerprint: input.proposalFingerprint }
        : {}),
    }
    const key = keyOf(reader)
    return new Answer(201, { ...posted, state: withDrafts(key, await store.addPosted(key, [entry])) })
  }

  /** Every comment the reader's review sends: GitHub sends the ones the page cannot show too. */
  const draftCount = (reader: string | null): number => {
    const review = reviews.get(keyOf(reader))
    return review === undefined ? 0 : review.drafts.length + review.fileDrafts
  }

  async function reviewBody(reader: string | null): Promise<ReviewBodyResponse> {
    const { artifact, state: marks, comments, pr } = await signOffCanvas(reader)
    return {
      headSha: pr.headSha,
      body: viewerReviewBody({ artifact, state: marks, comments, headSha: pr.headSha }),
      unreviewed: unreviewedLayers(artifact, marks).map(l => l.title),
      pending: draftCount(reader),
    }
  }

  async function submitReview(body: unknown, reader: string | null): Promise<Answer> {
    const input = parseBody(PostReviewInputSchema, body, '{ "event": "APPROVE" }')
    const who = requireLogin(reader)
    const pr = await currentPr(input)
    refuseAuthorSignOff(who, pr, 'pull request', input.event)
    const { artifact, state: marks, comments } = await signOffCanvas(reader)
    requireLayersReviewed(artifact, marks, input.event)
    const text = input.body ?? viewerReviewBody({ artifact, state: marks, comments, headSha: pr.headSha })
    const key = keyOf(reader)
    // The review as GitHub holds it now, read by `signOffCanvas`: drafts written elsewhere go too,
    // and a draft written on an earlier diff goes out as GitHub's outdated comment.
    const pending = reviews.get(key) ?? { review: null, drafts: [], restIds: new Map(), fileDrafts: 0 }
    const submitted = draftCount(reader)
    const pointOf = await links.links(key)
    let posted: Awaited<ReturnType<typeof submitPending>>
    try {
      posted = await submitPending(gh, pr.repo, target.number, pr.headSha, pending, {
        event: input.event,
        body: text,
      })
    } catch (err) {
      await readReview(who, pr).catch(() => undefined)
      throw writeError(err)
    }
    const { comments: sent, warnings, ...review } = posted
    keepPosted(sent.map(comment => ({ kind: 'review', comment })))
    // A draft keeps its id on GitHub once posted, so the points it came from read as posted.
    const restOf = new Map([...pending.restIds].map(([id, rest]) => [rest, id]))
    const fromPoints = sent.flatMap(c => {
      const point = pointOf[restOf.get(c.id) ?? '']
      return point === undefined ? [] : [{ commentId: c.id, pointFingerprint: point }]
    })
    await store.addPosted(key, fromPoints)
    await readReview(who, pr).catch(() => reviews.delete(key))
    return new Answer(201, {
      review,
      submitted,
      state: stateBody(key, await store.update(key, s => ({ ...s }))).state,
      comments: sent,
      warnings,
    })
  }

  async function addPending(body: unknown, reader: string | null): Promise<Answer> {
    if (typeof (body as { inReplyTo?: unknown } | null)?.inReplyTo === 'number') {
      const input = parseBody(AddPendingReplyInputSchema, body, 'a reply to a thread')
      const { pr } = await loaded(false)
      return new Answer(
        201,
        await draftWrite(reader, pr, async review => {
          const thread =
            review.threadOf.get(input.inReplyTo) ??
            (await readReview(reader!, pr)).threadOf.get(input.inReplyTo)
          if (thread === undefined) {
            throw new AppError('NOT_FOUND', 'the thread you reply to was not found', 404, 'reload the page')
          }
          await addDraftReply(gh, thread, input.body)
        })
      )
    }
    const input = parseBody(AddPendingInputSchema, body, 'a comment on a line of the diff')
    const pr = await currentPr(input)
    await requireInlineTarget(pr, input)
    return new Answer(
      201,
      await draftWrite(reader, pr, async (review, key) => {
        const id = await addDraft(gh, review.prId, input)
        if (input.pointFingerprint !== undefined) {
          await links.setLinks(key, { ...(await links.links(key)), [id]: input.pointFingerprint })
        }
      })
    )
  }

  /**
   * Changes one of the reader's drafts, which must still be in their review on GitHub: one deleted
   * on GitHub's own page, or with the review submitted elsewhere, is not found.
   */
  async function changeDraft(id: string, reader: string | null, change: () => Promise<void>) {
    const { pr } = await loaded(false)
    const notFound = () => new AppError('NOT_FOUND', `no pending comment ${id}`, 404, 'reload the page')
    return draftWrite(reader, pr, async review => {
      if (!review.drafts.some(p => p.id === id)) throw notFound()
      try {
        await change()
      } catch (err) {
        if (!(await readReview(reader!, pr)).drafts.some(p => p.id === id)) throw notFound()
        throw err
      }
    })
  }

  async function editPending(id: string, body: unknown, reader: string | null): Promise<StateResponse> {
    const edit = parseBody(EditPendingInputSchema, body, '{ "body": "…" }')
    // GitHub's review has no summary to hold a draft; a draft of an earlier diff goes out as it is.
    if (edit.inSummary === true) throw notInViewer('Moving a draft into the summary')
    return changeDraft(id, reader, () => editDraft(gh, id, edit.body))
  }

  /**
   * The local app's settle route (src/server/routes/self-review-routes.ts), for the canvas comment:
   * the author resolves a point with a reason, or reopens it, and the canvas comment is shared again
   * with the revised canvas.
   */
  async function settle(fingerprint: string, body: unknown, reader: string | null): Promise<SettleResponse> {
    const input = parseBody(SettleInputSchema, body, '{ "settled": true, "reason": "…" }')
    const who = requireLogin(reader)
    const pr = await currentPr(input)
    if (!isAuthor(who, pr)) {
      throw new AppError(
        'NOT_AUTHOR',
        `only ${pr.author}, who wrote this pull request, resolves its attention points`,
        403,
        'dismiss the point instead; a dismissal stays in this browser'
      )
    }
    const shown = await bundle(false, reader)
    if (shown.status !== 'ready' || shown.canvas === undefined) {
      throw new AppError(
        'CANVAS_STALE',
        'the canvas on screen was generated for another commit or another base',
        409,
        'ask for a canvas of the current head, then resolve its points'
      )
    }
    const canvasSha = shown.canvas.headSha
    if (!shown.selfReview) {
      throw new AppError(
        'RESOLVING_ELSEWHERE',
        'resolving is open in another tab of this browser',
        409,
        'use resolve here at the top of the page'
      )
    }
    const key = keyOf(reader)
    return reviseInTurn(canvasSha, async () => {
      // The comment is read again, since another tab or machine may have revised it. Right after a
      // revision GitHub may still answer the one before, so the later of the two is revised.
      const { canvas: held } = await loaded(false)
      gh.refresh()
      const raw = await fetchAllPages(gh, `${repoPath}/issues/${target.number}/comments`)
      const issueComments = raw.map(mapIssueComment)
      const read = await findCanvas(issueComments, pr, [])
      if (
        read !== null &&
        (read.manifest.headSha !== canvasSha || read.artifact.generatedAt !== held?.artifact.generatedAt)
      ) {
        throw new AppError(
          'CANVAS_STALE',
          'the canvas comment holds another canvas than the one on this page',
          409,
          'click refresh, then resolve its points'
        )
      }
      const canvas = (read?.artifact.revisedAt ?? '') > (held?.artifact.revisedAt ?? '') ? read : held
      const point = canvas?.artifact.points.find(p => p.fingerprint === fingerprint)
      if (canvas === null || canvas.manifest.headSha !== canvasSha || point === undefined) {
        throw new AppError(
          'NOT_FOUND',
          `no attention point ${fingerprint} on this canvas`,
          404,
          'reload the page'
        )
      }
      let state = await store.read(key)
      let settlement: Settlement | undefined
      if (input.settled) {
        settlement = { reason: input.reason, at: now().toISOString() }
        if (input.comment) {
          const line = {
            kind: 'inline' as const,
            path: point.path,
            line: point.endLine ?? point.line,
            ...(point.endLine !== undefined && point.endLine !== point.line ? { startLine: point.line } : {}),
            side: point.side ?? 'new',
            body: settlementCommentBody(point, input.reason, true),
          }
          await requireInlineTarget(pr, line)
          const posted = await postComment(gh, pr.repo, target.number, pr.headSha, line).catch(
            (err: unknown) => {
              throw writeError(err)
            }
          )
          keepPosted([posted])
          settlement.commentUrl = posted.comment.url
          state = await store.addPosted(key, [{ commentId: posted.comment.id }])
        }
      }
      const revised = withSettlement(canvas.artifact, fingerprint, settlement, now().toISOString())
      const text = buildCanvasComment(
        zipCanvas(canvas.manifest, revised, target.number),
        tallyCanvas(revised),
        GITHUB_COMMENT_LIMIT,
        canvas.viewerUrl
      )
      const shared = await shareGithubCanvas(gh, pr.repo, target.number, text).catch((err: unknown) => {
        throw writeError(err)
      })
      // Not the comments from before: the reader may have posted one meanwhile.
      const latest = await loaded(false)
      const comments = withPosted(
        latest.comments,
        [...issueComments, shared].map(comment => ({ kind: 'issue', comment }))
      )
      loading = Promise.resolve({
        ...latest,
        comments,
        canvas: { ...canvas, artifact: revised, commentUrl: shared.url },
      })
      return {
        settled: revised.settled,
        issueComments: comments.issueComments,
        state,
        sharing: { status: 'shared', url: shared.url },
      }
    })
  }

  async function route(method: string, url: URL, body: unknown, reader: string | null): Promise<unknown> {
    const parts = url.pathname.split('/').filter(Boolean)
    // ['api', 'prs', '<n>', ...rest] or ['api', '<name>']
    if (parts[0] !== 'api') throw new AppError('NOT_FOUND', `no route ${url.pathname}`, 404)
    if (parts[1] !== 'prs') throw notInViewer('this')
    if (parts[2] !== String(target.number)) {
      throw new AppError('NOT_FOUND', 'this viewer shows one pull request', 404)
    }
    const key = keyOf(reader)
    const rest = parts.slice(3)
    const sub = rest.join('/')
    if (method === 'GET' && sub === '') return bundle(url.searchParams.get('refresh') === '1', reader)
    if (method === 'GET' && sub === 'patches') return patches(url.searchParams.get('headSha'))
    if (method === 'GET' && sub === 'file') return file(url.searchParams)
    const input = (body ?? {}) as Record<string, unknown>
    if (method === 'PUT' && rest[0] === 'reviewed' && rest.length > 1) {
      const id = decodeURIComponent(rest.slice(1).join('/'))
      // The page names the canvas it shows with every mark.
      const canvas: DiffedCommit = {
        headSha: input['canvasSha'] as string,
        mergeBaseSha: input['canvasMergeBaseSha'] as string,
      }
      // As in the local app, the first mark on a canvas keeps the ones that followed onto it.
      const shown = (await loaded(false)).canvas
      const carried =
        shown !== null && sameDiff(shown.manifest, canvas)
          ? (await marksOnCanvas(key, shown, await store.read(key))).state.reviewed
          : undefined
      return stateBody(key, await store.setReviewed(key, id, input['reviewed'] === true, { canvas, carried }))
    }
    if (method === 'PUT' && rest[0] === 'points' && rest[2] === 'dismissed') {
      // The page sends no reason with a dismissal, so the browser keeps no text the reader typed.
      const fingerprint = decodeURIComponent(rest[1]!)
      return stateBody(key, await store.setDismissed(key, fingerprint, input['dismissed'] === true))
    }
    if (method === 'PUT' && rest[0] === 'points' && rest[2] === 'settled') {
      return settle(decodeURIComponent(rest[1]!), body, reader)
    }
    if (method === 'PUT' && rest[0] === 'threads' && rest[2] === 'hidden') {
      return stateBody(key, await store.setThreadHidden(key, Number(rest[1]), input['hidden'] === true))
    }
    if (method === 'POST' && sub === 'comments') return postOnPr(body, reader)
    if (method === 'POST' && sub === 'pending') return addPending(body, reader)
    if (method === 'DELETE' && sub === 'pending') {
      return draftWrite(reader, (await loaded(false)).pr, async review => {
        if (review.review === null) return
        await discardReview(gh, review.review.id)
        deleted.add(review.review.id)
      })
    }
    if (rest[0] === 'pending' && rest.length === 2) {
      const id = decodeURIComponent(rest[1]!)
      if (method === 'PATCH') return editPending(id, body, reader)
      if (method === 'DELETE') {
        return changeDraft(id, reader, async () => {
          await deleteDraft(gh, id)
          deleted.add(id)
        })
      }
    }
    if (method === 'GET' && sub === 'review/body') return reviewBody(reader)
    if (method === 'POST' && sub === 'review') return submitReview(body, reader)
    throw notInViewer(rest[0] === 'chat' ? 'AI chat' : 'this')
  }

  /** One request, answered as the server would: JSON, or the error envelope. */
  async function handle(method: string, url: URL, body: unknown): Promise<ApiAnswer> {
    try {
      const answer = await route(method, url, body, await login())
      return answer instanceof Answer
        ? { status: answer.status, body: answer.body }
        : { status: 200, body: answer }
    } catch (err) {
      if (err instanceof AppError) return { status: err.status, body: err.toEnvelope() }
      return { status: 502, body: { error: { code: 'GITHUB_API_ERROR', message: githubMessage(err) } } }
    }
  }

  return { handle }
}
