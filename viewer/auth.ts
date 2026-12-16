// GitHub sign-in for the viewer: the authorization-code flow with PKCE, finished by the auth
// service on the viewer's own origin, at /__auth (worker/auth-worker.ts), which holds the app's
// client secret. The service keeps the tokens in an encrypted cookie that page script cannot
// read; the page holds only the access token, in memory, and asks the service for it on load and
// again before it expires (docs/adr/0006-viewer-session-cookie.md). One sign-in serves every tab
// of the browser, for seven days at most.

export interface AuthConfig {
  /** The GitHub App's client ID. */
  clientId: string
}

/** A sign-in started on this tab, waiting for GitHub to redirect back. */
interface Pending {
  state: string
  verifier: string
  returnTo: string
  at: number
}

/** The access token, and when it expires in epoch milliseconds; null for a token that does not. */
interface Session {
  accessToken: string
  expiresAt: number | null
}

export type CallbackResult =
  | { status: 'none' }
  | { status: 'signed-in'; returnTo: string }
  | { status: 'failed'; error: string; returnTo: string }

const AUTH_PATH = '/__auth'
/** The Web Lock every call to the auth service holds, so one tab at a time spends a refresh token. */
const LOCK = 'pr-review-viewer:auth'
const PENDING_KEY = 'pr-review-viewer:auth-pending'
/** A sign-in not finished within this long is dropped. */
const PENDING_MS = 10 * 60 * 1000
/** A token this close to expiring is renewed before use; the service renews at the same margin. */
const REFRESH_MARGIN_MS = 60 * 1000
const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'
/**
 * What `token()` throws when the access token has expired and its renewal failed in a way worth
 * retrying. The reader stays signed in, and the request fails instead of going out anonymously,
 * where a private repository would read as not found.
 */
export class RenewalPendingError extends Error {
  constructor() {
    super("GitHub sign-in can't be renewed right now; try again in a moment")
    this.name = 'RenewalPendingError'
  }
}

/**
 * Why the service gave no token. `retry` when the session most likely still stands: the request
 * never reached the service, Cloudflare refused it past a rate limit (429), or the service or GitHub
 * failed (a 5xx, `github_unavailable` among them). A 401 means no session.
 */
interface Failure {
  error: string
  retry: boolean
}

export interface AuthDeps {
  /** Holds the pending sign-in across GitHub's redirect; never a token. */
  storage: Storage | null
  fetchImpl: typeof fetch
  now: () => number
  /** Fills a buffer with secure random bytes. */
  randomBytes: (length: number) => Uint8Array
  sha256: (data: Uint8Array) => Promise<ArrayBuffer>
  /** Runs `task` while no other tab of this browser runs one under the same lock. */
  locked: <T>(task: () => Promise<T>) => Promise<T>
}

function browserDeps(): AuthDeps {
  let storage: Storage | null = null
  try {
    storage = globalThis.sessionStorage ?? null
  } catch {
    storage = null
  }
  const locks = globalThis.navigator?.locks
  return {
    storage,
    fetchImpl: globalThis.fetch.bind(globalThis),
    now: () => Date.now(),
    randomBytes: length => crypto.getRandomValues(new Uint8Array(length)),
    sha256: data => crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>),
    // The lock resolves to what `task` resolves to; its typing says a promise of that promise.
    locked: task =>
      locks === undefined ? task() : (locks.request(LOCK, task) as unknown as ReturnType<typeof task>),
  }
}

export function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function readPending(storage: Storage | null): Pending | null {
  try {
    const raw = storage?.getItem(PENDING_KEY)
    return raw ? (JSON.parse(raw) as Pending) : null
  } catch {
    return null
  }
}

function writePending(storage: Storage | null, value: Pending | null): void {
  try {
    if (value === null) storage?.removeItem(PENDING_KEY)
    else storage?.setItem(PENDING_KEY, JSON.stringify(value))
  } catch {
    // Without storage the sign-in fails when GitHub redirects back, and says so.
  }
}

export function createAuth(config: AuthConfig, deps: AuthDeps = browserDeps()) {
  let session: Session | null = null
  let renewing: Promise<Session | null> | null = null
  const listeners = new Set<() => void>()
  /** Told when the session ends without the reader signing out here: the service has none now. */
  const lost = new Set<() => void>()

  const save = (next: Session | null) => {
    session = next
    for (const listener of listeners) listener()
  }

  /** Calls the auth service, under the lock; the browser sends and keeps its cookie. */
  function call(path: string, body: unknown = {}): Promise<Session | Failure> {
    return deps.locked(async () => {
      let res: Response
      try {
        res = await deps.fetchImpl(`${AUTH_PATH}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      } catch {
        return { error: 'the sign-in service could not be reached', retry: true }
      }
      const answer = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (!res.ok) {
        const code = answer?.['error']
        return {
          error: typeof code === 'string' ? code : `the sign-in service answered ${res.status}`,
          retry: res.status >= 500 || res.status === 429,
        }
      }
      if (typeof answer?.['accessToken'] !== 'string') {
        return { error: 'the sign-in service sent no token', retry: false }
      }
      const expiresIn = answer['expiresIn']
      return {
        accessToken: answer['accessToken'],
        expiresAt: typeof expiresIn === 'number' ? deps.now() + expiresIn * 1000 : null,
      }
    })
  }

  async function renew(): Promise<Session | null> {
    const current = session
    const next = await call('/session')
    if (!('retry' in next)) {
      save(next)
      return next
    }
    if (next.retry) {
      // The session most likely still stands: use the token meanwhile while GitHub still takes it,
      // and leave the next request to retry.
      if (current !== null && current.expiresAt !== null && current.expiresAt > deps.now()) return current
      throw new RenewalPendingError()
    }
    save(null)
    for (const listener of lost) listener()
    return null
  }

  return {
    /** Starts a sign-in: keeps its state and verifier, and returns GitHub's authorize URL. */
    async signInUrl(redirectUri: string, returnTo: string): Promise<string> {
      const state = base64Url(deps.randomBytes(24))
      const verifier = base64Url(deps.randomBytes(32))
      const challenge = base64Url(new Uint8Array(await deps.sha256(new TextEncoder().encode(verifier))))
      writePending(deps.storage, { state, verifier, returnTo, at: deps.now() })
      const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
      return `${AUTHORIZE_URL}?${params.toString()}`
    },

    /**
     * Finishes a sign-in when `url` is GitHub's redirect back: checks the state, and trades the
     * code through the service, which sets the session cookie. `none` when the URL is no such
     * redirect.
     */
    async completeSignIn(url: URL, redirectUri: string): Promise<CallbackResult> {
      const code = url.searchParams.get('code')
      const state = url.searchParams.get('state')
      const denied = url.searchParams.get('error')
      if (state === null || (code === null && denied === null)) return { status: 'none' }
      const pending = readPending(deps.storage)
      writePending(deps.storage, null)
      const returnTo = pending?.returnTo ?? '/'
      if (pending === null || pending.state !== state || deps.now() - pending.at > PENDING_MS) {
        return {
          status: 'failed',
          error: 'the sign-in did not start on this tab, or took too long; try again',
          returnTo,
        }
      }
      if (denied !== null || code === null) {
        return {
          status: 'failed',
          error:
            denied === 'access_denied' ? 'GitHub sign-in was cancelled' : `GitHub sign-in failed: ${denied}`,
          returnTo,
        }
      }
      const next = await call('/token', { code, codeVerifier: pending.verifier, redirectUri })
      if ('retry' in next)
        return { status: 'failed', error: `GitHub sign-in failed: ${next.error}`, returnTo }
      save(next)
      return { status: 'signed-in', returnTo }
    },

    /**
     * Picks up the browser's session on load, unless this page already has one. Returns what to
     * tell the reader when the service could not say, and null otherwise, signed in or not.
     */
    async restore(): Promise<string | null> {
      if (session !== null) return null
      const next = await call('/session')
      if (!('retry' in next)) {
        save(next)
        return null
      }
      return next.retry ? `Could not check your GitHub sign-in (${next.error}); reload to try again.` : null
    },

    /**
     * The token to send to GitHub, renewed first when it is about to expire; null when signed
     * out. Throws `RenewalPendingError` while an expired token's renewal is being retried.
     */
    async token(): Promise<string | null> {
      const current = session
      if (current === null) return null
      if (current.expiresAt === null || current.expiresAt - REFRESH_MARGIN_MS > deps.now()) {
        return current.accessToken
      }
      renewing ??= renew().finally(() => {
        renewing = null
      })
      return (await renewing)?.accessToken ?? null
    },

    signedIn: (): boolean => session !== null,

    /** Forgets the token on this page, as when GitHub no longer takes it. */
    signOut(): void {
      save(null)
    },

    /**
     * Signs the browser out: the service revokes the token on GitHub, which ends its refresh token
     * too, and drops the cookie, so a copy of either stops working. Other tabs find out at their
     * next call, when GitHub refuses the token. Other devices stay signed in.
     */
    async revoke(): Promise<void> {
      await call('/revoke')
      save(null)
    },

    onChange(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /**
     * Calls `listener` when the session ends because the service no longer has it, as after the
     * seven days, sign-out in another tab, or the reader revoking the app on GitHub, so the page
     * can say why it is signed out now.
     */
    onLost(listener: () => void): () => void {
      lost.add(listener)
      return () => lost.delete(listener)
    },
  }
}

export type Auth = ReturnType<typeof createAuth>
