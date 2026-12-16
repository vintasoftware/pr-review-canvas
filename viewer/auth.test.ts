import { createHash } from 'node:crypto'
import { type AuthDeps, base64Url, createAuth, RenewalPendingError } from './auth.js'

const config = { clientId: 'Iv1.client' }
const REDIRECT = 'https://viewer.example.com/'
const HOURS_8 = 8 * 60 * 60 * 1000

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

type Forced = { status: number; body: unknown } | 'unreachable'

/**
 * One browser: its Web Lock, and a model of the auth service whose `cookie` is the browser's
 * session. A renewal spends the refresh token of the cookie the request carried, as GitHub does, so
 * two tabs renewing at once without the lock would sign the second out. `forced` answers the next
 * calls instead.
 */
function browser() {
  let clock = 1_000_000
  let seed = 0
  let held: Promise<unknown> = Promise.resolve()
  const calls: Array<{ path: string; body: unknown }> = []
  const forced: Forced[] = []
  const service = { cookie: null as { token: string; expiresAt: number } | null, issued: 0 }
  const issue = () => {
    service.issued += 1
    service.cookie = { token: `ghu_${service.issued}`, expiresAt: clock + HOURS_8 }
    return service.cookie
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const tokenAnswer = (c: { token: string; expiresAt: number }) =>
    json(200, { accessToken: c.token, expiresIn: (c.expiresAt - clock) / 1000 })
  const deps: AuthDeps = {
    storage: memoryStorage(),
    now: () => clock,
    randomBytes: length => Uint8Array.from({ length }, () => seed++ % 256),
    sha256: async data => Uint8Array.from(createHash('sha256').update(data).digest()).buffer,
    locked: task => {
      const run = held.then(task)
      held = run.catch(() => null)
      return run
    },
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      calls.push({ path, body: JSON.parse(String(init?.body)) })
      const sent = service.cookie
      await new Promise(resolve => setTimeout(resolve, 1))
      const next = forced.shift()
      if (next === 'unreachable') throw new TypeError('fetch failed')
      if (next !== undefined) return json(next.status, next.body)
      if (path === '/__auth/token') return tokenAnswer(issue())
      if (path === '/__auth/revoke') {
        service.cookie = null
        return new Response(null, { status: 204 })
      }
      if (sent === null || sent !== service.cookie) return json(401, { error: 'signed_out' })
      return tokenAnswer(sent.expiresAt - 60 * 1000 > clock ? sent : issue())
    }) as typeof fetch,
  }
  return {
    /** A new page of this browser: a tab, or a reload. */
    page: () => createAuth(config, deps),
    deps,
    calls,
    forced,
    service,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

async function signIn(b: ReturnType<typeof browser>, auth = b.page()) {
  const url = new URL(await auth.signInUrl(REDIRECT, '/?pr=acme/widgets/42'))
  const back = new URL(`${REDIRECT}?code=the-code&state=${url.searchParams.get('state')}`)
  return { auth, url, result: await auth.completeSignIn(back, REDIRECT) }
}

/** Counts the times the page says its sign-in was lost. */
function lostCount(auth: ReturnType<typeof createAuth>) {
  const count = { lost: 0 }
  auth.onLost(() => count.lost++)
  return count
}

it('sends the reader to GitHub with a state and an S256 challenge, and trades the code through the service', async () => {
  const b = browser()
  const { auth, url, result } = await signIn(b)
  expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
  expect(url.searchParams.get('client_id')).toBe('Iv1.client')
  expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')

  const verifier = (b.calls[0]!.body as { codeVerifier: string }).codeVerifier
  expect(url.searchParams.get('code_challenge')).toBe(
    base64Url(createHash('sha256').update(verifier).digest())
  )
  expect(b.calls).toEqual([
    { path: '/__auth/token', body: { code: 'the-code', codeVerifier: verifier, redirectUri: REDIRECT } },
  ])
  expect(result).toEqual({ status: 'signed-in', returnTo: '/?pr=acme/widgets/42' })
  expect(auth.signedIn()).toBe(true)
  expect(await auth.token()).toBe('ghu_1')
  // The pending sign-in is gone, and no token was ever written to storage.
  expect(b.deps.storage!.length).toBe(0)
})

it("picks up the browser's session on a new page, and stays signed out without one", async () => {
  const b = browser()
  const signedOut = b.page()
  expect(await signedOut.restore()).toBeNull()
  expect(signedOut.signedIn()).toBe(false)

  const { auth } = await signIn(b)
  const before = b.calls.length
  expect(await auth.restore()).toBeNull()
  expect(b.calls).toHaveLength(before)

  const tab = b.page()
  let changes = 0
  tab.onChange(() => changes++)
  expect(await tab.restore()).toBeNull()
  expect(changes).toBe(1)
  expect(await tab.token()).toBe('ghu_1')
})

it('says so on load when the service cannot tell, and stays signed out', async () => {
  const b = browser()
  await signIn(b)
  b.forced.push('unreachable')
  const tab = b.page()
  expect(await tab.restore()).toBe(
    'Could not check your GitHub sign-in (the sign-in service could not be reached); reload to try again.'
  )
  expect(tab.signedIn()).toBe(false)
})

it('renews the token once across tabs, under the lock, and each tab reads the renewed one', async () => {
  const b = browser()
  const { auth: first } = await signIn(b)
  const second = b.page()
  await second.restore()
  b.advance(HOURS_8 - 30_000)
  const tokens = await Promise.all([first.token(), second.token(), first.token()])
  expect(tokens).toEqual(['ghu_2', 'ghu_2', 'ghu_2'])
  expect(b.service.issued).toBe(2)
  // One call per tab: the tab's own callers share it.
  expect(b.calls.filter(c => c.path === '/__auth/session')).toHaveLength(3)
})

it('says the sign-in was lost when the service no longer has the session, as after sign-out in another tab', async () => {
  const b = browser()
  const { auth: first } = await signIn(b)
  const second = b.page()
  await second.restore()
  const count = lostCount(second)
  await first.revoke()
  expect(b.calls.at(-1)).toEqual({ path: '/__auth/revoke', body: {} })
  expect(first.signedIn()).toBe(false)
  // The second tab finds out at its next renewal.
  b.advance(HOURS_8)
  expect(await second.token()).toBeNull()
  expect(second.signedIn()).toBe(false)
  expect(count.lost).toBe(1)
  // A sign-out the reader asked for says nothing.
  const own = lostCount(first)
  first.signOut()
  expect(own.lost).toBe(0)
  expect(await b.page().restore()).toBeNull()
})

it('forgets the token at sign-out even when the service fails', async () => {
  const b = browser()
  const { auth } = await signIn(b)
  b.forced.push({ status: 503, body: { error: 'not_revoked' } })
  await auth.revoke()
  expect(auth.signedIn()).toBe(false)
  expect(await auth.token()).toBeNull()
})

it.each<[string, Forced]>([
  ['the service past its rate limit', { status: 429, body: { error: 'rate_limited' } }],
  ['the service out of reach', 'unreachable'],
  ['GitHub down', { status: 503, body: { error: 'github_unavailable_429' } }],
  ['the service failing without JSON', { status: 503, body: 'Service Unavailable' }],
])('keeps the session through %s, and retries the renewal', async (_name, failure) => {
  const b = browser()
  const { auth } = await signIn(b)
  const count = lostCount(auth)
  // Inside the margin, the unexpired token still serves while the renewal fails.
  b.advance(HOURS_8 - 30_000)
  b.forced.push(failure)
  expect(await auth.token()).toBe('ghu_1')
  // Past its expiry, requests fail rather than go out anonymously, and the session waits.
  b.advance(60_000)
  b.forced.push(failure)
  await expect(auth.token()).rejects.toThrow(RenewalPendingError)
  await expect((b.forced.push(failure), auth.token())).rejects.toThrow(
    "GitHub sign-in can't be renewed right now"
  )
  expect(auth.signedIn()).toBe(true)
  expect(count.lost).toBe(0)
  expect(await auth.token()).toBe('ghu_2')
})

it('refuses a redirect whose state this tab did not start, and a sign-in GitHub cancelled', async () => {
  const b = browser()
  const auth = b.page()
  await auth.signInUrl(REDIRECT, '/')
  const forged = await auth.completeSignIn(new URL(`${REDIRECT}?code=c&state=someone-else`), REDIRECT)
  expect(forged).toMatchObject({
    status: 'failed',
    error: expect.stringMatching(/did not start on this tab/),
  })
  expect(b.calls).toEqual([])

  const url = new URL(await auth.signInUrl(REDIRECT, '/'))
  const cancelled = await auth.completeSignIn(
    new URL(`${REDIRECT}?error=access_denied&state=${url.searchParams.get('state')}`),
    REDIRECT
  )
  expect(cancelled).toMatchObject({ status: 'failed', error: 'GitHub sign-in was cancelled' })
  const other = new URL(await auth.signInUrl(REDIRECT, '/'))
  const failed = await auth.completeSignIn(
    new URL(`${REDIRECT}?error=server_error&state=${other.searchParams.get('state')}`),
    REDIRECT
  )
  expect(failed).toMatchObject({ status: 'failed', error: 'GitHub sign-in failed: server_error' })
  expect(auth.signedIn()).toBe(false)
})

it('drops a sign-in left unfinished too long, and reports what the service refused', async () => {
  const b = browser()
  const auth = b.page()
  const slow = new URL(await auth.signInUrl(REDIRECT, '/'))
  b.advance(11 * 60 * 1000)
  expect(
    await auth.completeSignIn(new URL(`${REDIRECT}?code=c&state=${slow.searchParams.get('state')}`), REDIRECT)
  ).toMatchObject({ status: 'failed' })

  b.forced.push({ status: 400, body: { error: 'bad_verification_code' } })
  const { result } = await signIn(b, auth)
  expect(result).toMatchObject({ status: 'failed', error: 'GitHub sign-in failed: bad_verification_code' })
})

it('leaves an ordinary page load alone', async () => {
  const auth = browser().page()
  expect(await auth.completeSignIn(new URL(`${REDIRECT}?pr=acme/widgets/42`), REDIRECT)).toEqual({
    status: 'none',
  })
})

it('words a service that cannot be reached, answers without an error code, or sends no token', async () => {
  const b = browser()
  b.forced.push({ status: 500, body: 'oops' }, { status: 200, body: { tokenType: 'bearer' } }, 'unreachable')
  expect((await signIn(b)).result).toMatchObject({
    error: 'GitHub sign-in failed: the sign-in service answered 500',
  })
  expect((await signIn(b)).result).toMatchObject({
    error: 'GitHub sign-in failed: the sign-in service sent no token',
  })
  expect((await signIn(b)).result).toMatchObject({
    error: 'GitHub sign-in failed: the sign-in service could not be reached',
  })
})

it('keeps a token GitHub issued without an expiry, never asking the service again', async () => {
  const b = browser()
  b.forced.push({ status: 200, body: { accessToken: 'ghu_forever', expiresIn: null } })
  const { auth } = await signIn(b)
  b.advance(365 * 24 * 60 * 60 * 1000)
  expect(await auth.token()).toBe('ghu_forever')
  expect(b.calls).toHaveLength(1)
})
