import { resolveLocks } from './resolve-lock.js'

/** Web Locks for tabs of one browser: `ifAvailable` and `steal` only, as resolve-lock asks. */
function fakeLocks() {
  const holders = new Map<string, (err: Error) => void>()
  const requested: string[] = []
  const locks = {
    request(name: string, options: LockOptions, callback: (lock: Lock | null) => unknown) {
      requested.push(name)
      if (options.ifAvailable === true && holders.has(name)) {
        callback(null)
        return Promise.resolve()
      }
      holders.get(name)?.(new DOMException('stolen', 'AbortError'))
      return new Promise((_resolve, reject) => {
        holders.set(name, reject)
        callback({ name, mode: 'exclusive' })
      })
    },
  } as unknown as LockManager
  return { locks, requested }
}

it('lets one tab resolve a canvas, and another take it over', async () => {
  const { locks, requested } = fakeLocks()
  const lost: string[] = []
  const first = resolveLocks(locks, 'acme/widgets#42', sha => lost.push(`first ${sha}`))
  const second = resolveLocks(locks, 'acme/widgets#42', sha => lost.push(`second ${sha}`))
  expect(await first.holds('abc')).toBe(true)
  expect(await second.holds('abc')).toBe(false)
  // Another canvas is a lock of its own.
  expect(await second.holds('def')).toBe(true)
  expect(requested[0]).toBe('pr-review-viewer:resolve:acme/widgets#42@abc')

  expect(await second.takeOver('abc')).toBe(true)
  await Promise.resolve()
  expect(lost).toEqual(['first abc'])
  expect(await first.holds('abc')).toBe(false)
  expect(await second.holds('abc')).toBe(true)
})

it('lets every tab resolve where the browser has no Web Locks', async () => {
  const locks = resolveLocks(undefined, 'acme/widgets#42', () => {})
  expect(await locks.holds('abc')).toBe(true)
  expect(await locks.takeOver('abc')).toBe(true)
})
