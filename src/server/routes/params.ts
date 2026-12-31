import { isLocalKey, parseReviewKey, type ReviewKey } from '../../contract/review-key.js'
import { AppError } from '../errors.js'

/** The target a route's `:n` names: a pull request number, or `local` for work with no PR yet. */
export function parseTargetKey(raw: string): ReviewKey {
  const key = parseReviewKey(raw)
  if (key === null) {
    throw new AppError(
      'BAD_REQUEST',
      `not a review target: ${raw}`,
      400,
      'use a PR number, `branch`, or `uncommitted`'
    )
  }
  return key
}

/**
 * The pull request behind a key, for the routes that talk to the forge. Local work has none, and
 * saying so is better than letting the call fail somewhere inside the host client.
 */
export function requirePrNumber(key: ReviewKey, what: string): number {
  if (isLocalKey(key)) {
    throw new AppError(
      'BAD_REQUEST',
      `${what} needs a pull request, and this canvas describes work that has none yet`,
      400,
      'open the pull request, then review it at /review/<number>'
    )
  }
  return key
}

const SHA_RE = /^[0-9a-f]{40}$/

export function parseHeadShaQuery(raw: string | undefined): string | undefined {
  if (raw !== undefined && !SHA_RE.test(raw)) {
    throw new AppError('BAD_REQUEST', 'headSha must be a 40-character lowercase hex sha', 400)
  }
  return raw
}
