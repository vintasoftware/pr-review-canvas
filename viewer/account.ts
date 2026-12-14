// The sign-in control the viewer adds to every page: a button that starts GitHub sign-in, or the
// signed-in login with a sign-out command. Only drawn when the build has a GitHub App configured.
// A build requires sign-in unless told otherwise, so each reader reads on their own rate limit.
import type { Auth } from './auth.js'

export interface ViewerAuthConfig {
  clientId: string
  workerUrl: string
  /** Where an owner installs the app, built from its slug; absent when the build names none. */
  installUrl?: string
}

/** The sign-in settings the build was given, or null when it has none and stays anonymous. */
export function authConfigFrom(env: Record<string, string | undefined>): ViewerAuthConfig | null {
  const clientId = env['VITE_GITHUB_CLIENT_ID']?.trim()
  const workerUrl = env['VITE_AUTH_WORKER_URL']?.trim()
  if (!clientId || !workerUrl) return null
  const slug = env['VITE_GITHUB_APP_SLUG']?.trim()
  return {
    clientId,
    workerUrl,
    ...(slug ? { installUrl: `https://github.com/apps/${encodeURIComponent(slug)}/installations/new` } : {}),
  }
}

/**
 * Whether a reader must sign in before any pull request opens: on unless the build sets
 * `VITE_REQUIRE_SIGN_IN=false`. Signed in, each reader has GitHub's 5,000 requests an hour of their
 * own; anonymous readers share 60 an hour per address.
 */
export function signInRequired(env: Record<string, string | undefined>): boolean {
  return env['VITE_REQUIRE_SIGN_IN']?.trim() !== 'false'
}

/** Where to go back to after sign-in: a path on this site, never another origin. */
export function safeReturnTo(raw: string): string {
  return raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : '/'
}

/**
 * Draws the control into `host`, and again whenever the session changes. Returns a function that
 * says one line next to it, as when GitHub stops accepting the token.
 */
export function renderAccount(
  host: HTMLElement,
  opts: {
    auth: Auth
    redirectUri: string
    /** The signed-in login, once known. */
    login: () => Promise<string | null>
    /** A sign-in that just failed, said once. */
    notice: string | null
    /** Said next to the sign-in button; the anonymous strip when the build lets readers read without. */
    signedOut?: string
  }
): (message: string) => void {
  const { auth } = opts
  let notice = opts.notice

  const draw = () => {
    host.replaceChildren()
    if (notice !== null) {
      const alert = document.createElement('span')
      alert.className = 'viewer-account-notice'
      alert.setAttribute('role', 'alert')
      alert.textContent = notice
      host.append(alert)
      notice = null
    }
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cmd'
    if (!auth.signedIn()) {
      const status = document.createElement('span')
      status.className = 'viewer-account-status'
      status.textContent = opts.signedOut ?? 'Reading anonymously: public pull requests only.'
      host.append(status)
      button.textContent = 'sign in with GitHub'
      button.title = 'Read private repositories the GitHub App is installed on, and resolved threads'
      button.addEventListener('click', () => {
        button.disabled = true
        const here = `${location.pathname}${location.search}${location.hash}`
        void auth.signInUrl(opts.redirectUri, here).then(url => location.assign(url))
      })
      host.append(button)
      return
    }
    const who = document.createElement('span')
    who.className = 'viewer-account-status'
    who.textContent = 'Signed in to GitHub.'
    void opts.login().then(login => {
      if (login !== null) who.textContent = `Signed in to GitHub as @${login}.`
      return login
    })
    button.textContent = 'sign out'
    button.title = "End the GitHub sign-in on this browser's viewer tabs"
    button.addEventListener('click', () => {
      button.disabled = true
      void auth.revoke().then(() => location.reload())
    })
    host.append(who, button)
  }

  auth.onChange(draw)
  // Another tab signed out: what this page read with the token goes with it.
  auth.onSignedOutElsewhere(() => location.reload())
  draw()
  return message => {
    notice = message
    draw()
  }
}
