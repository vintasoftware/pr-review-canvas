// Sharing a stored canvas on its pull request as the author's canvas comment. Publish shares a new
// canvas this way, and self-review shares the author's revision of it.
import { deflateSync } from 'fflate'
import type { CanvasCoverage } from '../contract/coverage.js'
import type { CanvasSharing, SharedCoverage } from '../contract/self-review.js'
import { resolveSharing } from '../contract/settings.js'
import type { AppContext } from '../server/context.js'
import { trimTests } from '../test-coverage/encode.js'
import { buildCanvasComment, viewerPrUrl } from './comment.js'
import { tallyCanvas } from '../review/self-review.js'
import { exportCanvas, rezipWithCoverage, zipStoredCanvas } from './export.js'

/**
 * About what coverage adds to the comment: its compressed size as base64 takes 4 characters for
 * every 3 bytes.
 */
export function sharedCoverageChars(coverage: CanvasCoverage): number {
  return (deflateSync(new TextEncoder().encode(JSON.stringify(coverage)), { level: 6 }).length * 4) / 3
}

/**
 * The coverage the comment carries: all of it when it takes at most a quarter of the host's
 * limit, then the copy without test names, then none. Coverage never crowds out the canvas.
 */
export function fitCoverage(
  coverage: CanvasCoverage,
  limit: number
): { coverage: CanvasCoverage | null; shared: SharedCoverage } {
  const budget = limit / 4
  if (sharedCoverageChars(coverage) <= budget) {
    return { coverage, shared: 'full' }
  }
  // A copy of coverage that names no test is larger by its `trimmed` key, so it never fits here.
  const trimmed = trimTests(coverage)
  if (sharedCoverageChars(trimmed) <= budget) {
    return { coverage: trimmed, shared: 'trimmed' }
  }
  return { coverage: null, shared: 'dropped' }
}

/**
 * Creates or updates the canvas comment, unless the config turns it off. A failure is returned, not
 * thrown: the canvas is stored either way, and the exported zip is the manual fallback.
 */
export async function shareCanvasOnPr(
  ctx: AppContext,
  headSha: string,
  number: number,
  opts: { keepCoverage?: boolean | undefined } = {}
): Promise<CanvasSharing> {
  const sharing = resolveSharing(ctx.projectConfig.config.sharing, await ctx.settings.read())
  if (!sharing.canvasComment) {
    return { status: 'off' }
  }
  // The viewer reads GitHub only, so a GitLab merge request gets no link to it.
  const viewerUrl =
    sharing.viewerLink !== false && ctx.config.host.kind === 'github'
      ? viewerPrUrl(sharing.viewerLink, ctx.config.repo, number)
      : undefined
  try {
    const stored = await zipStoredCanvas(ctx, headSha, number)
    const limit = ctx.config.host.canvasCommentLimit
    const tally = tallyCanvas(stored.artifact)
    let shared: SharedCoverage | undefined
    let body: string
    if (stored.coverage === null) {
      body = buildCanvasComment(stored.zip, tally, limit, viewerUrl)
    } else if (opts.keepCoverage === true) {
      // Over the limit, this throws, and the export below keeps the whole coverage for an upload.
      shared = 'full'
      body = buildCanvasComment(stored.zip, tally, limit, viewerUrl)
    } else {
      const fitted = fitCoverage(stored.coverage, limit)
      try {
        shared = fitted.shared
        body = buildCanvasComment(rezipWithCoverage(stored, fitted.coverage), tally, limit, viewerUrl, shared)
      } catch {
        // The canvas and its coverage together pass the limit: the canvas goes without it. Past
        // the limit even then, this throws as a canvas with no coverage would.
        shared = 'dropped'
        body = buildCanvasComment(rezipWithCoverage(stored, null), tally, limit, viewerUrl, shared)
      }
    }
    const comment = await ctx.prs.postComments(number, async () => {
      const posted = await ctx.config.host.shareCanvas(ctx.gh, ctx.config.repo, number, body)
      return { result: posted, comments: [{ kind: 'issue', comment: posted }] }
    })
    return shared === undefined
      ? { status: 'shared', url: comment.url }
      : { status: 'shared', url: comment.url, coverage: shared }
  } catch (err) {
    const exported = await exportCanvas(ctx, { headSha, prNumber: number })
    return {
      status: 'failed',
      warning: `Automatic canvas sharing failed: ${err instanceof Error ? err.message : String(err)}. Upload the ZIP to the ${ctx.config.host.noun} description manually.`,
      zipPath: exported.path,
    }
  }
}
