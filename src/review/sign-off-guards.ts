// The refusals a write and a review go through, in the local app's routes and in the static
// viewer alike, so the two never disagree on what they refuse or how they word it.
import type { PendingComment } from '../contract/pending.js'
import type { ReviewEvent } from '../contract/reviews.js'
import type { Pr, ReviewArtifact } from '../contract/review-artifact.js'
import type { PrState } from '../contract/state.js'
import { AppError } from '../server/app-error.js'
import type { Derived, DiffedCommit } from '../store/derived-store.js'
import { unreviewedLayers } from './review-body.js'
import { authorSignOffReason } from './self-review.js'
import { draftDiff, sameDiff, samePatches } from '../../static/js/diff-identity.js'

/** Refuses a write from a page drawn on another head or base than the pull request has now. */
export function requireSameDiff(
  page: { headSha?: string | undefined; mergeBaseSha?: string | undefined },
  current: DiffedCommit
): void {
  const moved = (seen: string | undefined, now: string) => seen !== undefined && seen !== now
  if (moved(page.headSha, current.headSha) || moved(page.mergeBaseSha, current.mergeBaseSha)) {
    throw new AppError(
      'CANVAS_STALE',
      'the pull request has a new head commit or base since this page was drawn',
      409,
      'reload the page and try again'
    )
  }
}

/**
 * Refuses a review that carries a draft written on another diff, of an earlier commit or of
 * another base, unless that diff is identical to the one the review lands on: only then do the
 * draft's lines name the same code. `changeOf` reads what a diff changes, or null when it cannot.
 */
export async function requireDraftsOnDiff(
  pending: readonly PendingComment[],
  pr: DiffedCommit,
  changeOf: (diff: DiffedCommit) => Promise<Pick<Derived, 'files' | 'patches'> | null>
): Promise<void> {
  const written = new Map(pending.map(p => draftDiff(p, pr)).map(d => [`${d.headSha}..${d.mergeBaseSha}`, d]))
  for (const other of written.values()) {
    if (sameDiff(other, pr)) continue
    const [original, current] = await Promise.all([changeOf(other), changeOf(pr)])
    if (original === null || current === null || !samePatches(original, current)) {
      throw new AppError(
        'CANVAS_STALE',
        'pending comments were written on a different diff',
        409,
        'copy or delete the drafts written on an earlier diff in the pending review, then comment on the current code'
      )
    }
  }
}

/** A review signs off on a canvas that describes the head; any other is refused with this. */
export function signOffOnStaleCanvas(): AppError {
  return new AppError(
    'SIGNOFF_INCOMPLETE',
    'the canvas on screen was generated for another commit or another base',
    409,
    'regenerate the canvas for the current head, then review its layers'
  )
}

/**
 * Refuses an approval or a request for changes from the pull request's author, even when the forge
 * allows it. A comment-only review goes through. When the login is unknown, the forge decides.
 */
export function refuseAuthorSignOff(
  login: string | null,
  pr: Pick<Pr, 'author'>,
  noun: string,
  event: ReviewEvent
): void {
  if (event === 'COMMENT') return
  const reason = authorSignOffReason(login, pr, noun)
  if (reason !== null) {
    throw new AppError(
      'SIGNOFF_BY_AUTHOR',
      reason,
      403,
      'ask another reviewer to sign off, or post a comment-only review'
    )
  }
}

/** Refuses an approval while a layer of the canvas is not marked reviewed. */
export function requireLayersReviewed(artifact: ReviewArtifact, state: PrState, event: ReviewEvent): void {
  if (event !== 'APPROVE') return
  const missing = unreviewedLayers(artifact, state)
  if (missing.length > 0) {
    throw new AppError(
      'SIGNOFF_INCOMPLETE',
      `${missing.length} ${missing.length === 1 ? 'layer is' : 'layers are'} not reviewed yet`,
      409,
      missing.map(l => l.title).join(', ')
    )
  }
}
