import { type AuthEnv, handleAuth } from './auth-worker.js'

const VIEWER = 'https://viewer.example.com'
const COOKIE = '__Host-pr-review-viewer-session'
const env: AuthEnv = {
  GITHUB_CLIENT_ID: 'Iv1.client',
  GITHUB_CLIENT_SECRET: 'shh-secret',
  COOKIE_KEY: btoa('k'.repeat(32)),
  ALLOWED_ORIGINS: `${VIEWER}, http://127.0.0.1:4174`,
}
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1_800_000_000_000)
})
afterEach(() => vi.useRealTimers())

/** GitHub, answering each call from `answers` in turn, and recording what the Worker sent. */
function github(...answers: Array<{ body?: unknown; status?: number }>) {
  const sent: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> }> = []
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      url: String(url),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    })
    const next = answers.shift() ?? {}
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), {
      status: next.status ?? 200,
    })
  }) as typeof fetch
  return { fetchImpl, sent }
}

function post(path: string, body: unknown = {}, opts: { origin?: string | null; cookie?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const origin = opts.origin === undefined ? VIEWER : opts.origin
  if (origin !== null) headers['origin'] = origin
  if (opts.cookie !== undefined) headers['cookie'] = `other=1; ${opts.cookie}`
  return new Request(`${VIEWER}/__auth${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
}

const TOKENS = {
  access_token: 'ghu_access',
  expires_in: 28800,
  refresh_token: 'ghr_refresh',
  refresh_token_expires_in: 15897600,
  token_type: 'bearer',
  scope: '',
}
const CODE = { code: 'abc123', codeVerifier: 'v'.repeat(64), redirectUri: `${VIEWER}/?pr=a/b/1` }

/** The cookie the response sets, as `name=value`, and its attributes. */
function cookieOf(res: Response): { pair: string; attributes: string } {
  const header = res.headers.get('set-cookie') ?? ''
  const [pair = '', ...attributes] = header.split('; ')
  return { pair, attributes: attributes.join('; ') }
}

/** Signs in and returns the session cookie. */
async function signIn(tokens: Record<string, unknown> = TOKENS): Promise<string> {
  const res = await handleAuth(post('/token', CODE), env, github({ body: tokens }).fetchImpl)
  expect(res.status).toBe(200)
  return cookieOf(res).pair
}

it('trades a code and its PKCE verifier, keeps the tokens in the cookie, and answers the access token alone', async () => {
  const gh = github({ body: TOKENS })
  const res = await handleAuth(post('/token', CODE), env, gh.fetchImpl)
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(await res.json()).toEqual({ accessToken: 'ghu_access', expiresIn: 28800 })
  expect(gh.sent.map(s => s.body)).toEqual([
    {
      client_id: 'Iv1.client',
      client_secret: 'shh-secret',
      code: 'abc123',
      code_verifier: 'v'.repeat(64),
      redirect_uri: `${VIEWER}/?pr=a/b/1`,
    },
  ])
  const { pair, attributes } = cookieOf(res)
  expect(pair.startsWith(`${COOKIE}=`)).toBe(true)
  expect(attributes).toBe('Max-Age=604800; Path=/; Secure; HttpOnly; SameSite=Strict')
  // Sealed: neither token reads in the cookie.
  expect(pair).not.toMatch(/ghu_|ghr_/)
})

it('answers the access token from the cookie without calling GitHub or writing the cookie', async () => {
  const cookie = await signIn()
  // A second over the renewal margin, which is the page's: a tab not yet asking still holds this token.
  vi.setSystemTime(Date.now() + 28800 * 1000 - 61_000)
  const gh = github()
  const res = await handleAuth(post('/session', {}, { cookie }), env, gh.fetchImpl)
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ accessToken: 'ghu_access', expiresIn: 61 })
  expect(res.headers.get('set-cookie')).toBeNull()
  expect(gh.sent).toEqual([])
})

it('renews a token with a minute left, keeping the sign-in deadline', async () => {
  const cookie = await signIn()
  vi.setSystemTime(Date.now() + 28800 * 1000 - 60_000)
  const gh = github({ body: { ...TOKENS, access_token: 'ghu_new', refresh_token: 'ghr_new' } })
  const res = await handleAuth(post('/session', {}, { cookie }), env, gh.fetchImpl)
  expect(await res.json()).toEqual({ accessToken: 'ghu_new', expiresIn: 28800 })
  expect(gh.sent[0]!.body).toMatchObject({
    grant_type: 'refresh_token',
    refresh_token: 'ghr_refresh',
    client_secret: 'shh-secret',
  })
  const renewed = cookieOf(res)
  expect(renewed.attributes).toContain(`Max-Age=${604800 - 28800 + 60}`)

  // The new cookie holds the new pair.
  vi.setSystemTime(Date.now() + 28800 * 1000 - 60_000)
  const again = github({ body: TOKENS })
  await handleAuth(post('/session', {}, { cookie: renewed.pair }), env, again.fetchImpl)
  expect(again.sent[0]!.body).toMatchObject({ refresh_token: 'ghr_new' })
})

it('ends the session seven days after sign-in, however recently it was renewed', async () => {
  const cookie = await signIn()
  vi.setSystemTime(Date.now() + 7 * DAY)
  const gh = github()
  const res = await handleAuth(post('/session', {}, { cookie }), env, gh.fetchImpl)
  expect(res.status).toBe(401)
  expect(cookieOf(res)).toEqual({
    pair: `${COOKIE}=`,
    attributes: 'Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
  })
  expect(gh.sent).toEqual([])
})

it.each([
  ['no cookie', undefined],
  ['an empty cookie', `${COOKIE}=`],
  ['a cookie that is not base64', `${COOKIE}=%%%`],
  ['a cookie too short to hold its IV', `${COOKIE}=AAAA`],
])('answers 401 to %s', async (_name, cookie) => {
  const res = await handleAuth(post('/session', {}, cookie === undefined ? {} : { cookie }), env)
  expect(res.status).toBe(401)
  expect(await res.json()).toEqual({ error: 'signed_out' })
})

it('refuses a tampered cookie, and one sealed with another key, so a new key signs everyone out', async () => {
  const cookie = await signIn()
  const value = cookie.slice(COOKIE.length + 1)
  const flipped = `${COOKIE}=${value.slice(0, 20)}${value[20] === 'A' ? 'B' : 'A'}${value.slice(21)}`
  expect((await handleAuth(post('/session', {}, { cookie: flipped }), env)).status).toBe(401)
  const rotated = { ...env, COOKIE_KEY: btoa('n'.repeat(32)) }
  expect((await handleAuth(post('/session', {}, { cookie }), rotated)).status).toBe(401)
})

it('signs out when GitHub refuses the refresh token, and keeps the cookie when GitHub is down', async () => {
  const cookie = await signIn()
  vi.setSystemTime(Date.now() + 28800 * 1000)
  const down = await handleAuth(post('/session', {}, { cookie }), env, github({ status: 503 }).fetchImpl)
  expect(down.status).toBe(503)
  expect(down.headers.get('set-cookie')).toBeNull()
  const spent = github({ body: { error: 'bad_refresh_token', error_description: 'spent' } })
  const res = await handleAuth(post('/session', {}, { cookie }), env, spent.fetchImpl)
  expect(res.status).toBe(401)
  expect(cookieOf(res).attributes).toContain('Max-Age=0')
})

it('keeps a token GitHub gave no lifetime as one that does not expire, with nothing to renew it', async () => {
  const cookie = await signIn({ access_token: 'ghu_forever', expires_in: -1 })
  vi.setSystemTime(Date.now() + 6 * DAY)
  const res = await handleAuth(post('/session', {}, { cookie }), env, github().fetchImpl)
  expect(await res.json()).toEqual({ accessToken: 'ghu_forever', expiresIn: null })
})

it('signs out at renewal when GitHub gave no refresh token', async () => {
  const cookie = await signIn({ access_token: 'ghu_access', expires_in: 60 })
  const gh = github()
  expect((await handleAuth(post('/session', {}, { cookie }), env, gh.fetchImpl)).status).toBe(401)
  expect(gh.sent).toEqual([])
})

it("revokes the cookie's token with the client credentials and drops the cookie", async () => {
  const cookie = await signIn()
  const gh = github({ status: 204 })
  const res = await handleAuth(post('/revoke', {}, { cookie }), env, gh.fetchImpl)
  expect(res.status).toBe(204)
  expect(cookieOf(res).attributes).toContain('Max-Age=0')
  expect(gh.sent).toHaveLength(1)
  expect(gh.sent[0]!.url).toBe('https://api.github.com/applications/Iv1.client/token')
  expect(gh.sent[0]!.method).toBe('DELETE')
  expect(gh.sent[0]!.headers.get('authorization')).toBe(`Basic ${btoa('Iv1.client:shh-secret')}`)
  expect(gh.sent[0]!.body).toEqual({ access_token: 'ghu_access' })
})

it('renews an expired token before revoking it, so its refresh token ends too', async () => {
  const cookie = await signIn()
  vi.setSystemTime(Date.now() + 28800 * 1000)
  const gh = github({ body: { ...TOKENS, access_token: 'ghu_new' } }, { status: 204 })
  expect((await handleAuth(post('/revoke', {}, { cookie }), env, gh.fetchImpl)).status).toBe(204)
  expect(gh.sent[1]!.body).toEqual({ access_token: 'ghu_new' })
})

it('drops the cookie at sign-out even when GitHub does not revoke, and with no session', async () => {
  const cookie = await signIn()
  const failed = await handleAuth(post('/revoke', {}, { cookie }), env, github({ status: 422 }).fetchImpl)
  expect(failed.status).toBe(503)
  expect(await failed.json()).toEqual({ error: 'not_revoked' })
  expect(cookieOf(failed).attributes).toContain('Max-Age=0')
  const gh = github()
  const none = await handleAuth(post('/revoke'), env, gh.fetchImpl)
  expect(none.status).toBe(204)
  expect(cookieOf(none).attributes).toContain('Max-Age=0')
  expect(gh.sent).toEqual([])
})

it.each([
  [
    'another origin',
    post('/token', { ...CODE, redirectUri: 'https://evil.test/' }, { origin: 'https://evil.test' }),
    403,
  ],
  ['no origin', post('/session', {}, { origin: null }), 403],
  ['a redirect to another origin', post('/token', { ...CODE, redirectUri: 'https://evil.test/' }), 400],
  ['a redirect that is not a URL', post('/token', { ...CODE, redirectUri: 'nowhere' }), 400],
  ['a missing verifier', post('/token', { code: 'a', redirectUri: `${VIEWER}/` }), 400],
  ['a field with odd characters', post('/token', { ...CODE, code: 'a b' }), 400],
  ['an unknown path', post('/refresh', { refreshToken: 'ghr_refresh' }), 404],
  ['a body too large', post('/token', { ...CODE, pad: 'x'.repeat(5000) }), 400],
  ['a body that is not a JSON object', post('/session', ['x']), 400],
  [
    'a form body',
    new Request(`${VIEWER}/__auth/token`, {
      method: 'POST',
      headers: { origin: VIEWER, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'code=a',
    }),
    415,
  ],
  ['a GET', new Request(`${VIEWER}/__auth/session`, { headers: { origin: VIEWER } }), 404],
])('refuses %s without calling GitHub', async (_name, request, status) => {
  const gh = github({ body: TOKENS })
  const res = await handleAuth(request, env, gh.fetchImpl)
  expect(res.status).toBe(status)
  expect(res.headers.get('set-cookie')).toBeNull()
  expect(gh.sent).toEqual([])
})

it.each([
  [
    "GitHub's error code, but never its description",
    { body: { error: 'bad_verification_code', error_description: 'expired' } },
    400,
    'bad_verification_code',
  ],
  ['an error code with odd characters', { body: { error: 'bad code <x>' } }, 400, 'github_error'],
  ['no access token', { body: { token_type: 'bearer' } }, 400, 'github_error'],
  ['a 404, an unknown client ID', { status: 404, body: { error: 'Not Found' } }, 400, 'unknown_client'],
  ['an outage', { status: 503 }, 503, 'github_unavailable_503'],
  ['an answer that is not JSON', { body: undefined }, 503, 'github_unavailable_200'],
])('passes on %s, and sets no cookie', async (_name, githubAnswer, status, error) => {
  const res = await handleAuth(post('/token', CODE), env, github(githubAnswer).fetchImpl)
  expect(res.status).toBe(status)
  expect(await res.json()).toEqual({ error })
  expect(res.headers.get('set-cookie')).toBeNull()
})

it('counts sign-ins, malformed ones too, and the calls that reach GitHub against the limit of the caller address', async () => {
  const cookie = await signIn()
  const keys: string[] = []
  const limited: AuthEnv = {
    ...env,
    LIMITER: { limit: ({ key }) => (keys.push(key), Promise.resolve({ success: false })) },
  }
  const withIp = (request: Request) => (request.headers.set('cf-connecting-ip', '203.0.113.7'), request)
  const gh = github()
  expect((await handleAuth(withIp(post('/session', {}, { cookie })), limited, gh.fetchImpl)).status).toBe(200)
  expect(keys).toEqual([])

  const token = await handleAuth(withIp(post('/token', CODE)), limited, gh.fetchImpl)
  expect(token.status).toBe(429)
  expect(await token.json()).toEqual({ error: 'rate_limited' })
  expect((await handleAuth(withIp(post('/token', {})), limited, gh.fetchImpl)).status).toBe(429)
  vi.setSystemTime(Date.now() + 28800 * 1000)
  expect((await handleAuth(withIp(post('/session', {}, { cookie })), limited, gh.fetchImpl)).status).toBe(429)
  expect((await handleAuth(withIp(post('/revoke', {}, { cookie })), limited, gh.fetchImpl)).status).toBe(503)
  expect(keys).toEqual(Array(4).fill('203.0.113.7'))
  expect(gh.sent).toEqual([])
})

it('refuses a declared length over the limit, and stops reading an undeclared one past it', async () => {
  const huge = new Request(`${VIEWER}/__auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: VIEWER, 'content-length': '999999' },
    body: '{}',
  })
  expect((await handleAuth(huge, env)).status).toBe(400)
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('x'.repeat(1024)))
    },
  })
  const endless = new Request(`${VIEWER}/__auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: VIEWER },
    body: stream,
    duplex: 'half',
  } as RequestInit)
  expect((await handleAuth(endless, env)).status).toBe(400)
  const empty = new Request(`${VIEWER}/__auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: VIEWER },
  })
  expect((await handleAuth(empty, env)).status).toBe(400)
})

it('refuses to run with a cookie key that is not 32 bytes', async () => {
  await expect(handleAuth(post('/session'), { ...env, COOKIE_KEY: btoa('short') })).rejects.toThrow(
    'COOKIE_KEY must be 32 bytes'
  )
})
