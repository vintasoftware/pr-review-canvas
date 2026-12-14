import { createHash } from 'node:crypto'
import { type AuthDeps, base64Url, createAuth, RenewalPendingError } from './auth.js'

const config = { clientId: 'Iv1.client', workerUrl: 'https://auth.example.com/' }
const REDIRECT = 'https://viewer.example.com/'

/** sessionStorage in memory. */
function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  }
}

/** The Worker, answering each path from a queue and recording each body it was sent. */
function setup(
  answers: Record<string, Array<{ status: number; body: unknown }>> = {},
  signOuts?: AuthDeps['signOuts']
) {
  let clock = 1_000_000
  let seed = 0
  const sent: Array<{ url: string; body: unknown }> = []
  const storage = memoryStorage()
  const deps: AuthDeps = {
    storage,
    now: () => clock,
    randomBytes: length => Uint8Array.from({ length }, () => seed++ % 256),
    sha256: async data => Uint8Array.from(createHash('sha256').update(data).digest()).buffer,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      sent.push({ url, body: JSON.parse(String(init?.body)) })
      const next = answers[new URL(url).pathname]?.shift()
      if (next === undefined) throw new Error(`no answer for ${url}`)
      return new Response(JSON.stringify(next.body), { status: next.status })
    }) as typeof fetch,
    ...(signOuts === undefined ? {} : { signOuts }),
  }
  return {
    auth: createAuth(config, deps),
    deps,
    sent,
    storage,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

const TOKENS = {
  accessToken: 'ghu_1',
  expiresIn: 28800,
  refreshToken: 'ghr_1',
  refreshTokenExpiresIn: 15897600,
}

async function signIn(s: ReturnType<typeof setup>) {
  const url = new URL(await s.auth.signInUrl(REDIRECT, '/?pr=acme/widgets/42'))
  const back = new URL(`${REDIRECT}?code=the-code&state=${url.searchParams.get('state')}`)
  return { url, result: await s.auth.completeSignIn(back, REDIRECT) }
}

it('sends the reader to GitHub with a state and an S256 challenge of the verifier', async () => {
  const s = setup({ '/token': [{ status: 200, body: TOKENS }] })
  const { url, result } = await signIn(s)
  expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
  expect(url.searchParams.get('client_id')).toBe('Iv1.client')
  expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')

  const verifier = (s.sent[0]!.body as { codeVerifier: string }).codeVerifier
  const challenge = base64Url(createHash('sha256').update(verifier).digest())
  expect(url.searchParams.get('code_challenge')).toBe(challenge)
  expect(s.sent[0]).toEqual({
    url: 'https://auth.example.com/token',
    body: { code: 'the-code', codeVerifier: verifier, redirectUri: REDIRECT },
  })

  expect(result).toEqual({ status: 'signed-in', returnTo: '/?pr=acme/widgets/42' })
  expect(s.auth.signedIn()).toBe(true)
  expect(await s.auth.token()).toBe('ghu_1')
})

it('keeps the session in the tab storage and forgets it on sign-out', async () => {
  const s = setup({ '/token': [{ status: 200, body: TOKENS }] })
  await signIn(s)
  const again = createAuth(config, s.deps)
  expect(await again.token()).toBe('ghu_1')
  let changes = 0
  again.onChange(() => changes++)
  again.signOut()
  expect(changes).toBe(1)
  expect(await createAuth(config, s.deps).token()).toBeNull()
})

it('revokes the tokens on GitHub at sign-out, and forgets them even when that fails', async () => {
  const s = setup({
    '/token': [{ status: 200, body: TOKENS }],
    '/revoke': [{ status: 502, body: { error: 'not_revoked' } }],
  })
  await signIn(s)
  await s.auth.revoke()
  expect(s.sent.at(-1)).toEqual({ url: 'https://auth.example.com/revoke', body: { accessToken: 'ghu_1' } })
  expect(s.auth.signedIn()).toBe(false)
  expect(await createAuth(config, s.deps).token()).toBeNull()
})

it("signs out the browser's other viewer tabs too, each revoking its own token", async () => {
  // A BroadcastChannel: what one tab tells, every other tab hears.
  const heard: Array<() => void> = []
  const tab = (): AuthDeps['signOuts'] => {
    let mine: (() => void) | null = null
    return {
      tell: () => heard.filter(listener => listener !== mine).forEach(listener => listener()),
      hear: listener => {
        mine = listener
        heard.push(listener)
      },
    }
  }
  const a = setup(
    { '/token': [{ status: 200, body: TOKENS }], '/revoke': [{ status: 200, body: {} }] },
    tab()
  )
  const b = setup(
    {
      '/token': [{ status: 200, body: { ...TOKENS, accessToken: 'ghu_b' } }],
      '/revoke': [{ status: 200, body: {} }],
    },
    tab()
  )
  await signIn(a)
  await signIn(b)
  let aTold = 0
  let bTold = 0
  a.auth.onSignedOutElsewhere(() => aTold++)
  b.auth.onSignedOutElsewhere(() => bTold++)

  await a.auth.revoke()
  await vi.waitFor(() => expect(bTold).toBe(1))
  expect(b.sent.at(-1)).toEqual({ url: 'https://auth.example.com/revoke', body: { accessToken: 'ghu_b' } })
  expect(b.auth.signedIn()).toBe(false)
  expect(aTold).toBe(0)
})

it('keeps the session when a refresh is refused past the rate limit, and retries it', async () => {
  const s = setup({
    '/token': [{ status: 200, body: TOKENS }],
    '/refresh': [
      { status: 429, body: { error: 'rate_limited' } },
      { status: 200, body: { ...TOKENS, accessToken: 'ghu_2' } },
    ],
  })
  await signIn(s)
  s.advance(28800 * 1000 - 30_000)
  expect(await s.auth.token()).toBe('ghu_1')
  expect(s.auth.signedIn()).toBe(true)
  expect(await s.auth.token()).toBe('ghu_2')
})

it('refreshes a token about to expire once, however many callers ask at the same time', async () => {
  const s = setup({
    '/token': [{ status: 200, body: TOKENS }],
    '/refresh': [{ status: 200, body: { ...TOKENS, accessToken: 'ghu_2', refreshToken: 'ghr_2' } }],
  })
  await signIn(s)
  s.advance(28800 * 1000 - 30_000)
  const tokens = await Promise.all([s.auth.token(), s.auth.token(), s.auth.token()])
  expect(tokens).toEqual(['ghu_2', 'ghu_2', 'ghu_2'])
  expect(s.sent.filter(r => r.url.endsWith('/refresh'))).toEqual([
    { url: 'https://auth.example.com/refresh', body: { refreshToken: 'ghr_1' } },
  ])
})

it('signs out when a refresh fails, since a refresh token works once', async () => {
  const s = setup({
    '/token': [{ status: 200, body: TOKENS }],
    '/refresh': [{ status: 400, body: { error: 'bad_refresh_token' } }],
  })
  await signIn(s)
  let lost = 0
  s.auth.onLost(() => lost++)
  s.advance(28800 * 1000)
  expect(await s.auth.token()).toBeNull()
  expect(s.auth.signedIn()).toBe(false)
  // The page says why it reads anonymously now; a sign-out the reader asked for says nothing.
  expect(lost).toBe(1)
  s.auth.signOut()
  expect(lost).toBe(1)
})

it('keeps the session when the sign-in service cannot be reached, and retries the refresh', async () => {
  const refreshes: Array<{ status: number; body: unknown }> = []
  const s = setup({ '/token': [{ status: 200, body: TOKENS }], '/refresh': refreshes })
  await signIn(s)
  let lost = 0
  s.auth.onLost(() => lost++)
  // Inside the refresh margin, the unexpired access token still serves while the Worker is away.
  s.advance(28800 * 1000 - 30_000)
  expect(await s.auth.token()).toBe('ghu_1')
  // Past its expiry, requests fail rather than go out anonymously, and the session waits.
  s.advance(60_000)
  await expect(s.auth.token()).rejects.toThrow(RenewalPendingError)
  expect(s.auth.signedIn()).toBe(true)
  expect(lost).toBe(0)
  refreshes.push({ status: 200, body: { ...TOKENS, accessToken: 'ghu_2', refreshToken: 'ghr_2' } })
  expect(await s.auth.token()).toBe('ghu_2')
  // Every attempt sent the same refresh token: the failed ones never reached the Worker.
  expect(s.sent.filter(r => r.url.endsWith('/refresh')).map(r => r.body)).toEqual([
    { refreshToken: 'ghr_1' },
    { refreshToken: 'ghr_1' },
    { refreshToken: 'ghr_1' },
  ])
})

it('keeps the session when GitHub or the Worker fails on its side, and retries the refresh', async () => {
  const s = setup({
    '/token': [{ status: 200, body: TOKENS }],
    '/refresh': [
      { status: 502, body: { error: 'github_unavailable' } },
      { status: 503, body: 'Service Unavailable' },
      { status: 200, body: { ...TOKENS, accessToken: 'ghu_2', refreshToken: 'ghr_2' } },
    ],
  })
  await signIn(s)
  let lost = 0
  s.auth.onLost(() => lost++)
  s.advance(28800 * 1000)
  await expect(s.auth.token()).rejects.toThrow("GitHub sign-in can't be renewed right now")
  await expect(s.auth.token()).rejects.toThrow(RenewalPendingError)
  expect(s.auth.signedIn()).toBe(true)
  expect(lost).toBe(0)
  expect(await s.auth.token()).toBe('ghu_2')
})

it('ends a session whose refresh token expired, and says the sign-in was lost', async () => {
  const s = setup({ '/token': [{ status: 200, body: TOKENS }] })
  await signIn(s)
  let lost = 0
  s.auth.onLost(() => lost++)
  s.advance(15897600 * 1000)
  expect(await s.auth.token()).toBeNull()
  expect(lost).toBe(1)
  expect(s.sent.filter(r => r.url.endsWith('/refresh'))).toEqual([])
})

it('refuses a redirect whose state this tab did not start, and a sign-in GitHub cancelled', async () => {
  const s = setup()
  await s.auth.signInUrl(REDIRECT, '/')
  const forged = await s.auth.completeSignIn(new URL(`${REDIRECT}?code=c&state=someone-else`), REDIRECT)
  expect(forged).toMatchObject({
    status: 'failed',
    error: expect.stringMatching(/did not start on this tab/),
  })
  expect(s.sent).toEqual([])

  const url = new URL(await s.auth.signInUrl(REDIRECT, '/'))
  const cancelled = await s.auth.completeSignIn(
    new URL(`${REDIRECT}?error=access_denied&state=${url.searchParams.get('state')}`),
    REDIRECT
  )
  expect(cancelled).toMatchObject({ status: 'failed', error: 'GitHub sign-in was cancelled' })
  expect(s.auth.signedIn()).toBe(false)
})

it('drops a sign-in left unfinished too long, and reports what the Worker refused', async () => {
  const s = setup({ '/token': [{ status: 400, body: { error: 'bad_verification_code' } }] })
  const slow = new URL(await s.auth.signInUrl(REDIRECT, '/'))
  s.advance(11 * 60 * 1000)
  expect(
    await s.auth.completeSignIn(
      new URL(`${REDIRECT}?code=c&state=${slow.searchParams.get('state')}`),
      REDIRECT
    )
  ).toMatchObject({ status: 'failed' })

  const { result } = await signIn(s)
  expect(result).toMatchObject({ status: 'failed', error: 'GitHub sign-in failed: bad_verification_code' })
})

it('leaves an ordinary page load alone', async () => {
  const s = setup()
  expect(await s.auth.completeSignIn(new URL(`${REDIRECT}?pr=acme/widgets/42`), REDIRECT)).toEqual({
    status: 'none',
  })
})

it('words a Worker that cannot be reached, answers without an error code, or sends no token', async () => {
  const s = setup({
    '/token': [
      { status: 500, body: 'oops' },
      { status: 200, body: { tokenType: 'bearer' } },
    ],
  })
  expect((await signIn(s)).result).toMatchObject({
    error: 'GitHub sign-in failed: the sign-in service answered 500',
  })
  expect((await signIn(s)).result).toMatchObject({
    error: 'GitHub sign-in failed: the sign-in service sent no token',
  })
  // The queue is empty now, so the fetch itself fails.
  expect((await signIn(s)).result).toMatchObject({
    error: 'GitHub sign-in failed: the sign-in service could not be reached',
  })
})

it('keeps a token GitHub issued without an expiry until sign-out', async () => {
  const s = setup({ '/token': [{ status: 200, body: { accessToken: 'ghu_forever' } }] })
  await signIn(s)
  s.advance(365 * 24 * 60 * 60 * 1000)
  expect(await s.auth.token()).toBe('ghu_forever')
})
