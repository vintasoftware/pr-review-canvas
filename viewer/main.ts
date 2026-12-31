// The static viewer's entry. With `?pr=<owner>/<repo>/<number>` it answers the review page's
// /api calls in the browser (viewer-api.ts) and boots the same app module the local server
// serves; without one it shows a form that asks for a pull request. When the build names a GitHub
// App, the reader can sign in (auth.ts) to read the private repositories it is installed on, and
// unless the build says otherwise (`signInRequired`), must sign in before any pull request opens.
// oxlint-disable-next-line import/no-unassigned-import -- must run before any module builds a zod schema.
import './zod-config.js'
import { version } from '../package.json'

import type { ReviewBootstrap } from '../src/contract/api.js'
import { type Choices, readChoices, saveChoices, settingsResponse } from './choices.js'
import { authConfigFrom, renderAccount, safeReturnTo, signInRequired } from './account.js'
import { type Auth, createAuth } from './auth.js'
import { type BrowserGithub, createBrowserGithub } from './github-client.js'
import { createStateStore } from '../src/store/state-store.js'
import { resolveLocks } from './resolve-lock.js'
import { browserState } from './review-state.js'
import { parseTarget } from './target.js'
import { createViewerApi, type ViewerTarget } from './viewer-api.js'

/**
 * What the account bar says when the session ends without the reader signing out here: GitHub
 * refused the token, or the auth service has no session (seven days passed, sign-out in another
 * tab, the app revoked).
 */
const SIGN_IN_LOST = 'Your GitHub sign-in ended; the page reads anonymously. Sign in again.'
/** The same, when the build requires sign-in: the reader is back on the sign-in page. */
const SIGN_IN_AGAIN = 'Your GitHub sign-in ended. Sign in again.'
/** The account bar's line beside the sign-in button when the build requires sign-in. */
const SIGN_IN_FIRST = 'Sign in with GitHub to open a pull request.'

/** The page's API base. Nothing is served here: the fetch below answers it. */
const API_BASE = '/__viewer/'

/** This browser's localStorage, or null where it is blocked. */
function localStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function bootstrapFor(target: ViewerTarget, choices: Choices): ReviewBootstrap {
  return {
    prNumber: target.number,
    owner: target.owner,
    repo: target.repo,
    project: `${target.owner}/${target.repo}`,
    base: API_BASE,
    // The footer names the exact build, so a reader or an auditor can match it to a commit.
    version: `${version}+${import.meta.env.VITE_VIEWER_COMMIT ?? 'dev'}`,
    host: { kind: 'github', label: 'GitHub', webBase: 'https://github.com' },
    foldLevel: choices.foldLevel,
    diffLayout: choices.diffLayout,
    layerView: choices.layerView,
    readByPoints: choices.readByPoints,
    pointColors: choices.pointColors,
    startCollapsed: choices.startCollapsed,
    backgroundOpen: choices.backgroundOpen,
    compactPoints: choices.compactPoints,
    fullWidthText: choices.fullWidthText,
    hideInline: choices.hideInline,
    hideInlineKinds: choices.hideInlineKinds,
    hiddenItemClick: choices.hiddenItemClick,
    toastCorner: choices.toastCorner,
    viewer: true,
  }
}

/** Routes the page's calls under API_BASE to the viewer's API; every other request goes out as is. */
function installApi(handle: ReturnType<typeof createViewerApi>['handle'], realFetch: typeof fetch): void {
  window.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, location.href)
    if (url.origin !== location.origin || !url.pathname.startsWith(API_BASE)) {
      return realFetch(input, init)
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    let body: unknown = null
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = null
      }
    }
    const apiUrl = new URL(`/${url.pathname.slice(API_BASE.length)}${url.search}`, location.origin)
    // The header's commands and the settings dialog save here what they save to the local app's
    // settings file.
    const answer =
      method === 'PUT' && apiUrl.pathname === '/api/appearance'
        ? { status: 200, body: saveChoices(localStore(), body) }
        : apiUrl.pathname === '/api/settings' && (method === 'GET' || method === 'PUT')
          ? {
              status: 200,
              body: settingsResponse(
                method === 'PUT' ? saveChoices(localStore(), body) : readChoices(localStore())
              ),
            }
          : await handle(method, apiUrl, body)
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'content-type': 'application/json' },
    })
  }
}

/**
 * The landing page. `which` names the pull requests the reader can open, and `form` says whether
 * they can open one now: with sign-in required, a signed-out reader is asked to sign in first.
 */
function renderLanding(error: string | null, which: string, form: boolean): void {
  document.title = 'PR review canvas viewer'
  const example = 'vintasoftware/pr-review-canvas/123'
  document.body.innerHTML = `<main class="viewer-landing">
  <h1><img src="/static/brand.svg" width="32" height="32" alt=""> PR review canvas viewer</h1>
  <p>Open the canvas shared on ${which}. Nothing to install: the page reads the pull request
  from GitHub's API, and your review marks stay in this browser.</p>
  ${
    form
      ? `<form class="viewer-form" method="get">
    <label for="pr">Pull request</label>
    <input id="pr" name="pr" required placeholder="https://github.com/owner/repo/pull/123" autocomplete="off">
    <button class="cmd" type="submit">open</button>
  </form>`
      : ''
  }
  ${error === null ? '' : '<p class="viewer-error" role="alert"></p>'}
  <p class="muted">For example <a href="?pr=${example}">${example}</a>. Signed in, you can
  comment and submit reviews. AI chat and generating a canvas need the local app:
  <code>pr-review serve</code>.</p>
</main>`
  const alert = document.querySelector('.viewer-error')
  if (alert !== null && error !== null) alert.textContent = error
}

/** Finishes a sign-in when GitHub just redirected back, and puts the reader's page back in place. */
async function finishSignIn(auth: Auth, redirectUri: string): Promise<string | null> {
  const result = await auth.completeSignIn(new URL(location.href), redirectUri)
  if (result.status === 'none') return null
  // oxlint-disable-next-line no-restricted-properties -- no canvas is drawn yet, so the reader has no place on it.
  history.replaceState(null, '', safeReturnTo(result.returnTo))
  return result.status === 'failed' ? result.error : null
}

/** The bar that holds the sign-in control, on every page. */
function mountAccount(
  auth: Auth | null,
  gh: BrowserGithub,
  redirectUri: string,
  notice: string | null,
  required: boolean
): (message: string) => void {
  if (auth === null) return () => {}
  const host = document.createElement('div')
  host.className = 'viewer-account'
  host.setAttribute('aria-label', 'GitHub sign-in')
  document.body.prepend(host)
  return renderAccount(host, {
    auth,
    redirectUri,
    notice,
    ...(required ? { signedOut: SIGN_IN_FIRST } : {}),
    login: async () => {
      try {
        const user = (await gh.api('user')) as { login?: unknown }
        return typeof user.login === 'string' ? user.login : null
      } catch {
        return null
      }
    },
  })
}

/**
 * Whether this tab resolves the canvas's points. When another tab of this browser does, a line under
 * the account bar says so, with a command that takes resolving over. The page refreshes after a
 * take-over, reading the canvas again before its first revision, and after another tab took over.
 */
function resolvingIn(target: ViewerTarget): (canvasSha: string) => Promise<boolean> {
  const line = document.createElement('div')
  line.className = 'viewer-account'
  line.setAttribute('role', 'status')
  const refreshPage = () => document.querySelector<HTMLButtonElement>('#refresh')?.click()
  const name = `${target.owner}/${target.repo}#${target.number}`.toLowerCase()
  const locks = resolveLocks(globalThis.navigator?.locks, name, refreshPage)
  return async canvasSha => {
    const held = await locks.holds(canvasSha)
    if (held) {
      line.remove()
      return true
    }
    const text = document.createElement('span')
    text.className = 'viewer-account-status'
    text.textContent = 'Resolving points is open in another tab of this browser.'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cmd'
    button.textContent = 'resolve here'
    button.title = 'Resolve and reopen points in this tab; the other tab stops'
    button.addEventListener('click', () => {
      button.disabled = true
      void locks.takeOver(canvasSha).then(refreshPage)
    })
    line.replaceChildren(text, button)
    document.querySelector('.viewer-account')?.after(line)
    return false
  }
}

async function main(): Promise<void> {
  const choices = readChoices(localStore())
  document.documentElement.dataset['skin'] = choices.skin
  document.documentElement.dataset['theme'] = choices.theme

  const realFetch = window.fetch.bind(window)
  const config = authConfigFrom(import.meta.env)
  const auth = config === null ? null : createAuth(config)
  // GitHub sends the code back to the viewer's own page, without its query.
  const redirectUri = `${location.origin}${location.pathname}`
  // A sign-in GitHub just sent back, or else the browser's session from the auth service.
  const notice = auth === null ? null : ((await finishSignIn(auth, redirectUri)) ?? (await auth.restore()))
  // The build refuses to require sign-in without a GitHub App (vite.config.js).
  const required = auth !== null && signInRequired(import.meta.env)
  /** Says a line in the account bar, once it is drawn. */
  let say: (message: string) => void = () => {}
  const raw = new URL(location.href).searchParams.get('pr')
  const target = parseTarget(raw)
  /** The landing page, with the account bar on top saying `message` when there is one. */
  const landing = (error: string | null, message: string | null) => {
    const signedIn = auth?.signedIn() === true
    const which = required
      ? signedIn
        ? 'a GitHub pull request: public ones, and private ones the GitHub App is installed on'
        : `${target === null ? 'a GitHub pull request' : `${target.owner}/${target.repo}#${target.number}`} once you sign in with GitHub, at the top of the page`
      : auth !== null
        ? 'a GitHub pull request. Public ones open as they are; sign in to open private ones'
        : 'a public GitHub pull request'
    renderLanding(error, which, !required || signedIn)
    say = mountAccount(auth, gh, redirectUri, message, required)
  }
  /** The session ended: anonymous reading goes on, unless the build requires sign-in. */
  const lost = () => (required ? landing(null, SIGN_IN_AGAIN) : say(SIGN_IN_LOST))
  auth?.onLost(lost)
  const gh = createBrowserGithub({
    fetchImpl: realFetch,
    ...(auth === null
      ? {}
      : {
          token: () => auth.token(),
          onUnauthorized: () => {
            auth.signOut()
            lost()
          },
          requireToken: required,
        }),
  })

  if (target === null || (required && !auth.signedIn())) {
    landing(
      raw === null || target !== null
        ? null
        : `"${raw}" is not a GitHub pull request; use owner/repo/123 or its URL`,
      notice
    )
    return
  }

  const kept = browserState()
  const api = createViewerApi(target, {
    gh,
    state: createStateStore(kept, () => new Date()),
    learn: artifact => kept.learn(artifact),
    markedCanvas: (key, sha) => kept.markedCanvas(key, sha),
    links: kept,
    ...(config?.installUrl === undefined ? {} : { installUrl: config.installUrl }),
    resolving: resolvingIn(target),
    pageUrl: redirectUri,
  })
  installApi(api.handle, realFetch)

  document.title = `PR #${target.number} · ${target.owner}/${target.repo} · review canvas`
  const bootstrap = document.createElement('script')
  bootstrap.id = 'bootstrap'
  bootstrap.type = 'application/json'
  bootstrap.textContent = JSON.stringify(bootstrapFor(target, choices))
  document.head.append(bootstrap)
  document.body.innerHTML = `<a class="skip" href="#main">Skip to content</a>
<pr-app class="page" data-pr="${target.number}"><div class="loading">Loading PR #${target.number}…</div></pr-app>`
  say = mountAccount(auth, gh, redirectUri, notice, required)
  await import('../static/js/app.js')
}

void main()
