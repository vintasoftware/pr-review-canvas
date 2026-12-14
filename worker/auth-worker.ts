// The one step of GitHub sign-in a static page cannot do: trading an authorization code, or a
// refresh token, for a user access token, which GitHub only does with the app's client secret.
// It also revokes the reader's token at sign-out, which takes the secret too.
// See docs/adr/0005-static-read-only-viewer.md. The Worker keeps the secret and nothing else: it
// stores no token, logs nothing, and proxies no API traffic. Its origin check keeps other sites'
// pages out, but not a script, which can send any Origin: the rate limit bounds what one address
// can make it do.

export interface AuthEnv {
  /** The GitHub App's client ID. Public: the viewer sends it to GitHub's authorize page too. */
  GITHUB_CLIENT_ID: string
  /** The GitHub App's client secret. A Worker secret, never a plain variable. */
  GITHUB_CLIENT_SECRET: string
  /** The viewer origins allowed to call, comma separated, as `https://viewer.example.com`. */
  ALLOWED_ORIGINS: string
  /** Cloudflare's rate limit, per client address (wrangler.toml); absent in tests. */
  LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const GITHUB_API = 'https://api.github.com'
/** Codes, verifiers and refresh tokens are short; anything larger is not a sign-in. */
const MAX_BODY_BYTES = 4096
const TOKEN_FIELD = /^[A-Za-z0-9._~-]{1,512}$/

/** What the viewer keeps: the token, the refresh token, and how long each lasts, in seconds. */
export interface TokenAnswer {
  accessToken: string
  expiresIn: number | null
  refreshToken: string | null
  refreshTokenExpiresIn: number | null
}

function allowedOrigins(env: AuthEnv): Set<string> {
  return new Set(
    env.ALLOWED_ORIGINS.split(',')
      .map(origin => origin.trim())
      .filter(origin => origin !== '')
  )
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'origin',
  }
}

function answer(status: number, body: unknown, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...(origin === null ? {} : corsHeaders(origin)),
    },
  })
}

const refuse = (status: number, error: string, origin: string | null) => answer(status, { error }, origin)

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

const seconds = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

/** GitHub's token endpoint answers 200 even on failure, with `error` in the body. */
async function exchange(
  params: Record<string, string>,
  fetchImpl: typeof fetch
): Promise<TokenAnswer | string> {
  const res = await fetchImpl(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(params),
  })
  // GitHub answers 404 for a client ID it does not know: the Worker's configuration is wrong.
  if (res.status === 404) return 'unknown_client'
  if (!res.ok) return 'github_unavailable'
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (body === null) return 'github_unavailable'
  if (typeof body['error'] === 'string')
    return TOKEN_FIELD.test(body['error']) ? body['error'] : 'github_error'
  if (typeof body['access_token'] !== 'string') return 'github_error'
  return {
    accessToken: body['access_token'],
    expiresIn: seconds(body['expires_in']),
    refreshToken: typeof body['refresh_token'] === 'string' ? body['refresh_token'] : null,
    refreshTokenExpiresIn: seconds(body['refresh_token_expires_in']),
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
 * `POST /token` with `{ code, codeVerifier, redirectUri }` after GitHub redirects back, and
 * `POST /refresh` with `{ refreshToken }` before the token runs out. Both answer a TokenAnswer, or
 * `{ error }` with GitHub's error code (as `bad_verification_code`) and never its description.
 * `POST /revoke` with `{ accessToken }` at sign-out answers 204, or `{ error: 'not_revoked' }`.
 */
export async function handleAuth(
  request: Request,
  env: AuthEnv,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const origin = request.headers.get('origin')
  if (origin === null || !allowedOrigins(env).has(origin)) {
    return refuse(403, 'origin_not_allowed', null)
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) })
  }
  const path = new URL(request.url).pathname.replace(/\/+$/, '')
  if (request.method !== 'POST' || !/\/(token|refresh|revoke)$/.test(path)) {
    return refuse(404, 'not_found', origin)
  }
  const allowed = await env.LIMITER?.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })
  if (allowed?.success === false) return refuse(429, 'rate_limited', origin)
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
    return refuse(415, 'json_required', origin)
  }
  const body = await readJson(request)
  if (body === null) return refuse(400, 'bad_request', origin)

  if (path.endsWith('/revoke')) {
    const accessToken = field(body, 'accessToken')
    if (accessToken === null) return refuse(400, 'bad_request', origin)
    return (await revoke(accessToken, env, fetchImpl))
      ? new Response(null, { status: 204, headers: corsHeaders(origin) })
      : refuse(502, 'not_revoked', origin)
  }

  const client = { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET }
  let result: TokenAnswer | string
  if (path.endsWith('/token')) {
    const code = field(body, 'code')
    const codeVerifier = field(body, 'codeVerifier')
    const redirectUri = typeof body['redirectUri'] === 'string' ? body['redirectUri'] : ''
    // GitHub redirects only to the app's callback URLs; this keeps the Worker from exchanging a
    // code for a page outside the origin that asked.
    let redirectOrigin: string | null = null
    try {
      redirectOrigin = new URL(redirectUri).origin
    } catch {
      redirectOrigin = null
    }
    if (code === null || codeVerifier === null || redirectOrigin !== origin) {
      return refuse(400, 'bad_request', origin)
    }
    result = await exchange(
      { ...client, code, code_verifier: codeVerifier, redirect_uri: redirectUri },
      fetchImpl
    )
  } else {
    const refreshToken = field(body, 'refreshToken')
    if (refreshToken === null) return refuse(400, 'bad_request', origin)
    result = await exchange(
      { ...client, grant_type: 'refresh_token', refresh_token: refreshToken },
      fetchImpl
    )
  }
  if (typeof result === 'string') {
    return refuse(result === 'github_unavailable' ? 502 : 400, result, origin)
  }
  return answer(200, result, origin)
}

export default {
  fetch: (request: Request, env: AuthEnv) => handleAuth(request, env),
}
