// One import path for the three ways a canvas arrives: the drop zone, `pr-review import`, and a
// zip discovered on the pull request. Everything is checked here, so no caller can skip a step.
import type { ImportResult } from '../contract/api.js'
import { revisionTime } from '../contract/canvas-manifest.js'
import { type DiffedCommit, staleRelation, standsForHead } from '../review/carry-over.js'
import type { AppContext } from '../server/context.js'
import { AppError } from '../server/errors.js'
import { readsCanvas } from '../store/canvas-store.js'
import { sameRepo } from './name.js'
import { type CanvasZipContents, CanvasZipError, readCanvasZip } from './zip.js'

export interface ImportOptions {
  bytes: Uint8Array
  /** The pull request the canvas is imported for; recorded on the canvas. */
  prNumber?: number | undefined
  /**
   * The head the page is looking at, with the merge base its diff runs from. Absent means the
   * canvas is taken as the current one.
   */
  currentHead?: DiffedCommit | undefined
  /** Accepts a canvas exported from another repository. */
  force?: boolean | undefined
  /**
   * The canvas was found on the pull request rather than handed over by the reader, so whoever
   * shared it there decides nothing about a canvas stored for anything else.
   */
  discovered?: boolean | undefined
}

/**
 * A canvas found on a pull request whose commit already holds another review's canvas, one that
 * pull request cannot read. Only an import with `discovered` raises it, and discovery reports it.
 */
export class CanvasCommitTakenError extends Error {}

/** The zip error as the HTTP envelope the routes and the CLI both report. */
export function toAppErrorFromZip(err: CanvasZipError): AppError {
  if (err.code === 'CANVAS_TOO_LARGE') {
    return new AppError('CANVAS_TOO_LARGE', err.message, 413, 'a review canvas is a few hundred kilobytes')
  }
  return new AppError('CANVAS_INVALID', err.message, 400, err.issues[0], err.issues)
}

/**
 * Fetches the head commit when the clone does not have it, so an imported canvas can show its
 * diffs. A clone that cannot reach the commit reports `derivable: false` instead of failing.
 */
async function ensureDerived(
  ctx: AppContext,
  headSha: string,
  mergeBaseSha: string,
  warnings: string[]
): Promise<boolean> {
  if (!(await ctx.derived.derivable({ headSha, mergeBaseSha }))) {
    try {
      await ctx.git.fetch('origin', [headSha, mergeBaseSha])
    } catch {
      // Servers may refuse a fetch by sha; the next check reports the canvas as not derivable.
    }
  }
  if (!(await ctx.derived.derivable({ headSha, mergeBaseSha }))) {
    warnings.push(`${headSha.slice(0, 7)} is not in this clone, so the diffs are not available`)
    return false
  }
  try {
    await ctx.derived.ensure({ headSha, mergeBaseSha })
    return true
  } catch (err) {
    warnings.push(`the diffs for ${headSha.slice(0, 7)} could not be rebuilt: ${errorText(err)}`)
    return false
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Validates the zip, stores it under its head sha, and says how it relates to the PR head. A
 * canvas already on disk is kept unless the incoming one was generated or revised later. One found
 * on a pull request never replaces a canvas that is not that pull request's own.
 */
export async function importCanvas(ctx: AppContext, opts: ImportOptions): Promise<ImportResult> {
  let contents: CanvasZipContents
  try {
    contents = readCanvasZip(opts.bytes)
  } catch (err) {
    throw err instanceof CanvasZipError ? toAppErrorFromZip(err) : err
  }
  const { manifest, artifact, prNumber: canvasPr } = contents
  const incoming = revisionTime(artifact, ctx.now())
  if (incoming === null) {
    throw new AppError(
      'CANVAS_INVALID',
      'this canvas is dated in the future',
      400,
      'check the clock of the machine that generated it, then generate or export it again'
    )
  }
  const warnings: string[] = []
  if (contents.coverageWarning !== undefined) {
    warnings.push(contents.coverageWarning)
  }
  if (!sameRepo(manifest.repo, ctx.config.repo)) {
    const from = `${manifest.repo.owner}/${manifest.repo.name}`
    if (opts.force !== true) {
      throw new AppError(
        'CANVAS_REPO_MISMATCH',
        `this canvas was exported from ${from}, and origin here is ${ctx.config.repo.owner}/${ctx.config.repo.name}`,
        400,
        'import it with --force to use it anyway'
      )
    }
    warnings.push(`imported a canvas exported from ${from}`)
  }

  // The wrong zip attached to a pull request is the common mistake, and the head check below does
  // not catch it: two open pull requests have unrelated heads either way. This is the one check
  // --force cannot lift: the canvas in this zip may only be stored under the pull request it
  // names, so forcing could only write an index entry that contradicts the zip it came from.
  if (opts.prNumber !== undefined && canvasPr !== undefined && canvasPr !== opts.prNumber) {
    throw new AppError(
      'CANVAS_PR_MISMATCH',
      `this canvas was exported for #${canvasPr}, and it is being imported for #${opts.prNumber}`,
      400,
      `import it without --pr to store it under #${canvasPr}, or generate a canvas for #${opts.prNumber}`
    )
  }

  const headSha = manifest.headSha
  const currentHeadSha = opts.currentHead?.headSha ?? headSha
  const index = await ctx.canvases.readIndex()
  const stored = index.canvases[headSha]
  // One canvas is stored per commit, and two pull requests can have the same head commit. Whoever
  // shares a canvas on one is not trusted to explain the other, so a canvas found on a pull request
  // only fills an empty place or changes what is that pull request's own, by the store's rule,
  // other than a canvas generated on this machine for another review. Anything else stored there
  // stays as it is: kept when this pull request reads it anyway, and otherwise the import is
  // refused. A canvas the reader hands over replaces one its pull request cannot read.
  const owned =
    stored !== undefined && opts.prNumber !== undefined && ctx.canvases.belongsTo(stored, opts.prNumber)
  const readable =
    stored === undefined ||
    opts.prNumber === undefined ||
    readsCanvas(stored, owned, headSha === currentHeadSha)
  const others =
    opts.discovered === true &&
    stored !== undefined &&
    (!owned || (stored.source === 'local' && stored.prNumber !== opts.prNumber))
  if (others && !readable) {
    const owner = stored.prNumber === undefined ? 'a local review' : `#${stored.prNumber}`
    throw new CanvasCommitTakenError(
      `the canvas stored for ${headSha.slice(0, 7)} is the one of ${owner}, so the one shared on #${opts.prNumber} was not imported`
    )
  }
  // The author revises a shared canvas by settling points, which keeps its generation time, so a
  // copy is newer when it was generated or revised later. A stored copy with no time to trust, as
  // an earlier version could store, is never newer.
  const storedTime = stored === undefined ? null : revisionTime(stored, ctx.now())
  const keepStored =
    stored !== undefined && (others || (readable && storedTime !== null && storedTime >= incoming))
  if (!keepStored) {
    const importedAt = ctx.now().toISOString()
    await ctx.canvases.write(headSha, { ...artifact, source: 'import', importedAt }, manifest, opts.prNumber)
    // The coverage travels with the canvas it replaces: none in the zip removes the stored one.
    await ctx.canvases.writeCoverage(headSha, contents.coverage ?? null)
  } else if (opts.prNumber !== undefined && !others) {
    await ctx.canvases.attachPrNumber(headSha, opts.prNumber)
  }

  // On `exists` the stored canvas stays, so its own merge base decides what derived/ holds.
  const storedManifest = keepStored ? await ctx.canvases.readManifest(headSha) : null
  const mergeBaseSha = storedManifest?.mergeBaseSha ?? manifest.mergeBaseSha
  const derivable = await ensureDerived(ctx, headSha, mergeBaseSha, warnings)
  if (keepStored) {
    return { status: 'exists', headSha, currentHeadSha, derivable, warnings }
  }
  // The same rules the page reads: a canvas of another diff is current when the head's diff is
  // identical to the one it was generated from, and otherwise relates to the head as the page says,
  // so the CLI never calls stale what the page shows as carried over, nor the other way round.
  const canvas = { headSha, mergeBaseSha }
  if (opts.currentHead === undefined || (await standsForHead(ctx, opts.currentHead, canvas))) {
    return { status: 'ready', headSha, currentHeadSha, derivable, warnings }
  }
  const relation = await staleRelation(ctx, opts.currentHead, canvas)
  return { status: 'stale', headSha, currentHeadSha, derivable, warnings, ...relation }
}
