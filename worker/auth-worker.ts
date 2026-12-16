// The viewer's auth service: the steps of GitHub sign-in a static page cannot do, because GitHub
// only does them with the app's client secret. It trades the authorization code for the reader's
// tokens, renews them, and revokes them at sign-out. See docs/adr/0006-viewer-session-cookie.md.
//
// It answers on the viewer's own origin, at /__auth/*: a Pages Function
// (viewer/functions/__auth/[[path]].ts) hands it each request over a service binding, and the
// Worker has no public address of its own. It keeps the tokens in a cookie encrypted with
// COOKIE_KEY that page script cannot read, and answers the page the access token alone. It stores
// nothing itself, logs nothing, and proxies no API traffic.

export interface AuthEnv {
  /** The GitHub App's client ID. Public: the viewer sends it to GitHub's authorize page too. */
  GITHUB_CLIENT_ID: string
  /** The GitHub App's client secret. A Worker secret, never a plain variable. */
  GITHUB_CLIENT_SECRET: string
  /** 32 random bytes, base64: the session cookie's AES-GCM key. A Worker secret; changing it signs every reader out. */
  COOKIE_KEY: string
  /** The viewer origins allowed to call, comma separated, as `https://viewer.example.com`. */
  ALLOWED_ORIGINS: string
  /** Cloudflare's rate limit, per client address (wrangler.toml); absent in tests. */
  LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const GITHUB_API = 'https://api.github.com'
/** Codes and verifiers are short; anything larger is not a sign-in. */
const MAX_BODY_BYTES = 4096
const TOKEN_FIELD = /^[A-Za-z0-9._~-]{1,512}$/
/** `__Host-`: only this exact origin, over https, can set or read it. */
const COOKIE = '__Host-pr-review-viewer-session'
/** The longest a session lasts without signing in again. Renewals do not extend it. */
const SESSION_MS = 7 * 24 * 60 * 60 * 1000
/**
 * An access token this close to expiring is renewed: the page's own margin (viewer/auth.ts).
 * Renewing ends the old token at GitHub, so the service renews only once every tab holding it is
 * inside that margin too, and asks for the new one before its next request.
 */
const RENEW_MS = 60 * 1000

/** What the cookie holds. Times are epoch milliseconds; `expiresAt` is null for a token that does not expire. */
interface Session {
  accessToken: string
  refreshToken: string | null
  expiresAt: number | null
  signedInAt: number
}

const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' }

function answer(status: number, body: unknown, cookie?: string): Response {
  const response = new Response(body === null ? null : JSON.stringify(body), { status, headers })
  if (cookie !== undefined) response.headers.set('set-cookie', cookie)
  return response
}

const refuse = (status: number, error: string) => answer(status, { error })

const setCookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`

/** No session: 401, and the browser drops the cookie. */
const signedOut = () => answer(401, { error: 'signed_out' }, setCookie('', 0))

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

async function cookieKey(env: AuthEnv): Promise<CryptoKey> {
  const raw = fromBase64(env.COOKIE_KEY)
  if (raw.length !== 32) throw new Error('COOKIE_KEY must be 32 bytes, base64')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function seal(session: Session, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plain = new TextEncoder().encode(JSON.stringify(session))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))
  return base64Url(new Uint8Array([...iv, ...sealed]))
}

/** The session in the request's cookie; null without one, or when it was not sealed with this key. */
async function unseal(request: Request, key: CryptoKey): Promise<Session | null> {
  const value = (request.headers.get('cookie') ?? '')
    .split(/;\s*/)
    .find(pair => pair.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
  if (!value) return null
  try {
    const bytes = fromBase64(value)
    const iv = bytes.slice(0, 12)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, bytes.slice(12))
    return JSON.parse(new TextDecoder().decode(plain)) as Session
  } catch {
    return null
  }
}

/**
 * Answers the page the access token and the seconds it has left, and with `renewed` writes the
 * cookie again. The cookie keeps the sign-in's deadline, so renewing does not extend it.
 */
async function signedIn(session: Session, key: CryptoKey, renewed: boolean): Promise<Response> {
  const now = Date.now()
  const cookie = renewed
    ? setCookie(await seal(session, key), Math.ceil((session.signedInAt + SESSION_MS - now) / 1000))
    : undefined
  const expiresIn = session.expiresAt === null ? null : Math.floor((session.expiresAt - now) / 1000)
  return answer(200, { accessToken: session.accessToken, expiresIn }, cookie)
}

/** The body as text, read no further than MAX_BODY_BYTES whatever length the request declares. */
async function readText(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return null
  if (request.body === null) return ''
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength
    if (size > MAX_BODY_BYTES) {
      void reader.cancel()
      return null
    }
    text += decoder.decode(chunk.value, { stream: true })
  }
  return text + decoder.decode()
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await readText(request)
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const field = (body: Record<string, unknown>, name: string): string | null => {
  const value = body[name]
  return typeof value === 'string' && TOKEN_FIELD.test(value) ? value : null
}

/** GitHub gave no usable answer; its HTTP status follows, as `github_unavailable_429`. */
const UNAVAILABLE = 'github_unavailable_'
/** The status of a call GitHub failed. Cloudflare puts its own page over a 502 or a 504. */
const GITHUB_FAILED = 503

/** GitHub's token endpoint answers 200 even on failure, with `error` in the body. */
async function exchange(
  params: Record<string, string>,
  fetchImpl: typeof fetch
): Promise<Omit<Session, 'signedInAt'> | string> {
  const res = await fetchImpl(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(params),
  })
  // GitHub answers 404 for a client ID it does not know: the Worker's configuration is wrong.
  if (res.status === 404) return 'unknown_client'
  const body = res.ok ? ((await res.json().catch(() => null)) as Record<string, unknown> | null) : null
  if (body === null) return `${UNAVAILABLE}${res.status}`
  if (typeof body['error'] === 'string')
    return TOKEN_FIELD.test(body['error']) ? body['error'] : 'github_error'
  if (typeof body['access_token'] !== 'string') return 'github_error'
  const expiresIn = body['expires_in']
  return {
    accessToken: body['access_token'],
    refreshToken: typeof body['refresh_token'] === 'string' ? body['refresh_token'] : null,
    expiresAt:
      typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
        ? Date.now() + expiresIn * 1000
        : null,
  }
}

/**
 * Revokes one access token of the app. GitHub ends its refresh token at once, and stops taking the
 * access token within about a minute. The reader's other sessions and their authorization of the
 * app stay.
 */
async function revoke(accessToken: string, env: AuthEnv, fetchImpl: typeof fetch): Promise<boolean> {
  const res = await fetchImpl(
    `${GITHUB_API}/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}/token`,
    {
      method: 'DELETE',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
        'content-type': 'application/json',
        'user-agent': 'pr-review-canvas-auth',
      },
      body: JSON.stringify({ access_token: accessToken }),
    }
  )
  return res.status === 204
}

/**
 * Every route is `POST` with a JSON body, from an allowed origin:
 *
 * - `/token` with `{ code, codeVerifier, redirectUri }` after GitHub redirects back: sets the cookie.
 * - `/session` with `{}`: the cookie's access token, renewed first when it has a minute left or
 *   less. 401 with no session, or once the sign-in is seven days old.
 * - `/revoke` with `{}` at sign-out: revokes the token on GitHub and drops the cookie; 204.
 *
 * `/token` and `/session` answer `{ accessToken, expiresIn }`, in seconds, or `{ error }` with
 * GitHub's error code (as `bad_verification_code`) and never its description. Every `/token` call
 * counts against the rate limit, and the other routes' calls that reach GitHub.
 */
export async function handleAuth(
  request: Request,
  env: AuthEnv,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const origin = request.headers.get('origin')
  const allowed = env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
  if (origin === null || !allowed.includes(origin)) return refuse(403, 'origin_not_allowed')
  const route = /\/(token|session|revoke)\/?$/.exec(new URL(request.url).pathname)?.[1]
  if (request.method !== 'POST' || route === undefined) return refuse(404, 'not_found')
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
    return refuse(415, 'json_required')
  }
  const body = await readJson(request)
  if (body === null) return refuse(400, 'bad_request')
  const key = await cookieKey(env)
  /** Counts one call against this address's limit, and says whether it is over. */
  const limited = async () =>
    (await env.LIMITER?.limit({ key: request.headers.get('cf-connecting-ip') ?? '' }))?.success === false
  const client = { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET }

  /** The session with an access token good for RENEW_MS more, or the response that ends the call. */
  const fresh = async (): Promise<{ session: Session; renewed: boolean } | Response> => {
    const session = await unseal(request, key)
    if (session === null || Date.now() - session.signedInAt >= SESSION_MS) return signedOut()
    if (session.expiresAt === null || session.expiresAt - RENEW_MS > Date.now()) {
      return { session, renewed: false }
    }
    if (session.refreshToken === null) return signedOut()
    if (await limited()) return refuse(429, 'rate_limited')
    const next = await exchange(
      { ...client, grant_type: 'refresh_token', refresh_token: session.refreshToken },
      fetchImpl
    )
    // The refresh token most likely still works when GitHub did not answer: keep the cookie.
    // A refresh token works once: one GitHub refused leaves nothing to renew with.
    if (typeof next === 'string')
      return next.startsWith(UNAVAILABLE) ? refuse(GITHUB_FAILED, next) : signedOut()
    return { session: { ...next, signedInAt: session.signedInAt }, renewed: true }
  }

  if (route === 'session') {
    const current = await fresh()
    return current instanceof Response ? current : signedIn(current.session, key, current.renewed)
  }

  if (route === 'revoke') {
    // The browser drops the cookie whatever happens. An expired token cannot be revoked, and then
    // neither can its refresh token, so `fresh` renews it first.
    const current = await fresh()
    const done =
      current instanceof Response
        ? current.status === 401
        : !(await limited()) && (await revoke(current.session.accessToken, env, fetchImpl))
    return answer(done ? 204 : GITHUB_FAILED, done ? null : { error: 'not_revoked' }, setCookie('', 0))
  }

  // Counted before the fields are checked, so a check of the limit can send calls GitHub never sees.
  if (await limited()) return refuse(429, 'rate_limited')
  const code = field(body, 'code')
  const codeVerifier = field(body, 'codeVerifier')
  const redirectUri = typeof body['redirectUri'] === 'string' ? body['redirectUri'] : ''
  // GitHub redirects only to the app's callback URLs; this keeps the Worker from exchanging a code
  // for a page outside the origin that asked.
  let redirectOrigin: string | null = null
  try {
    redirectOrigin = new URL(redirectUri).origin
  } catch {
    redirectOrigin = null
  }
  if (code === null || codeVerifier === null || redirectOrigin !== origin) {
    return refuse(400, 'bad_request')
  }
  const tokens = await exchange(
    { ...client, code, code_verifier: codeVerifier, redirect_uri: redirectUri },
    fetchImpl
  )
  if (typeof tokens === 'string') return refuse(tokens.startsWith(UNAVAILABLE) ? GITHUB_FAILED : 400, tokens)
  return signedIn({ ...tokens, signedInAt: Date.now() }, key, true)
}

export default {
  fetch: (request: Request, env: AuthEnv) => handleAuth(request, env),
}
