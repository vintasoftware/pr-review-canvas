// @ts-check
// Error cards for the review page, keyed by the server's error code. Each card says what happened,
// what to do, and offers a retry. Every code in the server's list has one; errors.test.js checks
// that, so a new code cannot ship without its card.
/** @typedef {import('./contract-types.js').ErrorEnvelope} ErrorEnvelope */
import { esc } from './dom.js'
import { isViewer } from './host.js'

/** @typedef {{ title: string, action: string }} ErrorCard */

/** @type {ErrorCard} */
const FALLBACK = {
  title: 'Something went wrong',
  action: 'Retry. If it keeps failing, check the server log in the terminal running pr-review.',
}

/** @type {Record<string, ErrorCard>} */
export const ERROR_CARDS = {
  BAD_REQUEST: {
    title: 'The page asked for something the server could not read',
    action: 'Check the URL. If you got here from a link inside the page, retry and report it.',
  },
  NOT_FOUND: {
    title: 'Not found',
    action: 'Retry. A missing diff usually means the PR head is not in this clone yet.',
  },
  FORBIDDEN_HOST: {
    title: 'This server only answers to localhost',
    action: 'Open the page as http://localhost:3010 or http://127.0.0.1:3010.',
  },
  CROSS_ORIGIN: {
    title: 'The request did not come from this page',
    action: 'Reload the page and try again. Do not drive this server from another site.',
  },
  NOT_A_REPO: {
    title: 'Not a git repository',
    action: 'Start pr-review from a clone, or pass --repo <dir>.',
  },
  NO_ORIGIN: {
    title: 'No GitHub or GitLab origin',
    action: 'Add an origin remote that points at github.com or GitLab, then restart the server.',
  },
  GIT_ERROR: {
    title: 'A git command failed',
    action: 'Check the message, then retry. Fetching the PR head by hand often clears it.',
  },
  GH_MISSING: {
    title: 'GitHub CLI is not installed',
    action: 'Install gh from https://cli.github.com and log in, then retry.',
  },
  GH_UNAUTHENTICATED: {
    title: 'GitHub CLI is not logged in',
    action: 'Run gh auth login in a terminal, then retry.',
  },
  GITHUB_API_ERROR: {
    title: 'GitHub refused the request',
    action: 'Retry in a moment. A rate limit or an outage both read like this.',
  },
  GLAB_MISSING: {
    title: 'GitLab CLI is not installed',
    action: 'Install glab from https://gitlab.com/gitlab-org/cli and log in, then retry.',
  },
  GLAB_UNAUTHENTICATED: {
    title: 'GitLab CLI is not logged in',
    action: 'Run glab auth login in a terminal, then retry.',
  },
  GITLAB_API_ERROR: {
    title: 'GitLab refused the request',
    action: 'Retry in a moment. A rate limit or an outage both read like this.',
  },
  PR_NOT_FOUND: {
    title: 'Pull request not found',
    action: 'Check the number, and that this clone’s origin is the right repository.',
  },
  CANVAS_NOT_FOUND: {
    title: 'No canvas for this pull request',
    action: 'Generate one with the pr-review-canvas skill, or import a zip a teammate attached.',
  },
  CANVAS_INVALID: {
    title: 'That canvas could not be read',
    action: 'Generate the canvas again for the current head, or import another zip.',
  },
  CANVAS_REPO_MISMATCH: {
    title: 'That canvas belongs to another repository',
    action: 'Import a canvas exported from this repository.',
  },
  CANVAS_PR_MISMATCH: {
    title: 'That canvas belongs to another pull request',
    action: 'Import the canvas exported for this PR, or generate one for it with the skill.',
  },
  CANVAS_TOO_LARGE: {
    title: 'That canvas is too large',
    action: 'A canvas zip holds two JSON files and stays under 20 MB. Export it again.',
  },
  CANVAS_STALE: {
    title: 'The pull request moved on',
    action: 'Reload the page: the head commit changed since this page was drawn.',
  },
  CANVAS_ELSEWHERE: {
    title: 'The canvas is in another data directory',
    action: 'Publish the canvasDir that prepare printed, with the --data-dir prepare used or none.',
  },
  MODEL_INVALID: {
    title: 'The generated canvas did not pass validation',
    action: 'Run the pr-review-canvas skill again; it prints one line per problem.',
  },
  SKILL_DIR_EXISTS: {
    title: 'The skill directory is already taken',
    action: 'Remove it, or run pr-review install-skill --force.',
  },
  COMMENT_FORBIDDEN: {
    title: 'This login cannot post here',
    action: 'Check the account’s repository access and token permissions, then retry.',
  },
  NOT_AUTHOR: {
    title: 'Only the author resolves points',
    action: 'Dismiss the point instead: a dismissal stays on your machine.',
  },
  RESOLVING_ELSEWHERE: {
    title: 'Resolving is open in another tab',
    action: 'Resolve the points there, or use resolve here at the top of this page.',
  },
  COMMENT_LINE_NOT_IN_DIFF: {
    title: 'Comments must sit on lines the diff shows',
    action: 'Pick a line inside a chunk of this pull request.',
  },
  SIGNOFF_BY_AUTHOR: {
    title: 'The author does not sign off',
    action: 'Ask another reviewer to approve or request changes; a comment-only review still works.',
  },
  SIGNOFF_INCOMPLETE: {
    title: 'Some layers are not reviewed yet',
    action: 'Mark every layer outside Other as reviewed, then approve.',
  },
  CHAT_BUSY: {
    title: 'The chat is answering another message',
    action: 'Wait for the answer, or stop it from the page that asked, then send again.',
  },
  GENERATION_BUSY: {
    title: 'A canvas is already being generated',
    action: 'Open the generation dialog to follow it, or stop it, then start again.',
  },
  GENERATION_FAILED: {
    title: 'The canvas could not be generated',
    action: 'Follow the hint, or run the skill from Claude Code or Codex.',
  },
  SERVER_NOT_RUNNING: {
    title: 'No review server is running',
    action: 'Start one with pr-review serve in any terminal, then run pr-review open again.',
  },
  SERVER_TOKEN_INVALID: {
    title: 'The review server refused the command',
    action: 'Run the command as the user who started pr-review serve, or restart the server.',
  },
  NOT_IMPLEMENTED: {
    title: 'That part is not built yet',
    action: 'Nothing to do here; the feature is not in this version.',
  },
  INTERNAL: FALLBACK,
}

/**
 * The hosted viewer's wording where the local app's names a clone, a CLI, or a server log: the
 * viewer has none of them, and reads GitHub as the reader, signed in or not.
 * @type {Record<string, ErrorCard>}
 */
export const VIEWER_ERROR_CARDS = {
  PR_NOT_FOUND: {
    title: 'Pull request not found',
    action: 'Check the owner, the repository, and the number.',
  },
  GH_UNAUTHENTICATED: {
    title: 'Not signed in to GitHub',
    action: 'Sign in with GitHub at the top of the page, then retry.',
  },
  INTERNAL: {
    title: 'Something went wrong',
    action: 'Retry. If it keeps failing, report it with the version in the footer.',
  },
}

/**
 * The card for an error, worded for the hosted viewer when the page is one: no local app is behind it.
 * @param {ErrorEnvelope['error']} error
 * @returns {ErrorCard}
 */
export function errorCardFor(error) {
  if (!isViewer()) return ERROR_CARDS[error.code] ?? FALLBACK
  return (
    VIEWER_ERROR_CARDS[error.code] ?? ERROR_CARDS[error.code] ?? VIEWER_ERROR_CARDS['INTERNAL'] ?? FALLBACK
  )
}

/**
 * A hint with its https addresses as links, such as the page where an owner installs the viewer's
 * GitHub App. Everything else stays text.
 * @param {string} hint
 */
function hintHtml(hint) {
  return hint
    .split(/(https:\/\/[^\s]+)/)
    .map((part, i) =>
      i % 2 === 1
        ? `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>`
        : esc(part)
    )
    .join('')
}

/**
 * @param {ErrorEnvelope['error']} error
 * @returns {string}
 */
export function errorCardHtml(error) {
  const card = errorCardFor(error)
  return (
    '<main id="main" class="home">' +
    `<section class="panel error-card" data-code="${esc(error.code)}" aria-labelledby="err-h">` +
    `<div class="panel-h"><h2 id="err-h">${esc(card.title)} <span class="mono muted">${esc(error.code)}</span></h2></div>` +
    `<div class="body"><p>${esc(error.message)}</p>${error.hint ? `<p class="muted">${hintHtml(error.hint)}</p>` : ''}` +
    `<p>${esc(card.action)}</p>` +
    '<p><button class="cmd fill" type="button" id="retry">retry</button></p></div></section></main>'
  )
}
