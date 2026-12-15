// @ts-check
// The forge this server talks to, as the page shell's bootstrap names it. One server serves one
// host, so the words and links that depend on it are read from here rather than threaded through
// every renderer.
/** @typedef {import('./contract-types.js').PublicHost} PublicHost */

/** @type {PublicHost} */
const DEFAULT_HOST = { kind: 'github', label: 'GitHub', webBase: 'https://github.com' }

/** @type {PublicHost} */
let current = DEFAULT_HOST

/** @param {PublicHost | undefined} host */
export function setHost(host) {
  current = host ?? DEFAULT_HOST
}

/**
 * Whether the page is the hosted static viewer (viewer/), as its bootstrap says. No local app
 * stands behind that page, so it draws no command that generates, imports, or exports a canvas,
 * or opens the settings, and words what it says without a clone, a CLI, or a server.
 */
let viewer = false

/** @param {boolean | undefined} on */
export function setViewer(on) {
  viewer = on === true
}

export function isViewer() {
  return viewer
}

/**
 * Whether the reader has a pending review on GitHub. GitHub then takes no single comment from them,
 * so a comment on a line can only join the review, as on GitHub's own page.
 */
let pendingOnHost = false

/** @param {boolean | undefined} on */
export function setPendingOnHost(on) {
  pendingOnHost = on === true
}

export function isPendingOnHost() {
  return pendingOnHost
}

export function currentHost() {
  return current
}

/** `GitHub` or `GitLab`, for sentences. */
export function hostLabel() {
  return current.label
}

/** `post to github` / `post to gitlab`, the command label. */
export function postToLabel() {
  return `post to ${current.kind}`
}

/** What a command says when this login may not post. */
export function noPostingTitle() {
  return `this ${current.label} login cannot post on this repository`
}

/**
 * Forge logins are case-insensitive.
 * @param {string | null} login
 * @param {{author: string}} pr
 */
export function isAuthor(login, pr) {
  return login !== null && login.toLowerCase() === pr.author.toLowerCase()
}

/** @param {string} author */
export function authorProfileUrl(author) {
  return `${current.webBase}/${author}`
}
