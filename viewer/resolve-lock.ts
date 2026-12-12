// One tab of this browser at a time resolves a canvas's attention points: the one that holds a Web
// Lock named for the pull request and the canvas's commit. It holds the lock while the page is open,
// so two tabs never share the canvas comment's revisions. Tabs on another origin, or the local app,
// do not see the lock (viewer/README.md, Limits).

export interface ResolveLocks {
  /** Whether this tab resolves the canvas: it holds the lock, or takes it now when it is free. */
  holds(canvasSha: string): Promise<boolean>
  /** Takes the lock from the tab that holds it, which then stops resolving. */
  takeOver(canvasSha: string): Promise<boolean>
}

/**
 * The locks for one pull request, `name` saying which. With no Web Locks (an insecure context),
 * every tab resolves. `onLost` hears of a lock another tab took over.
 */
export function resolveLocks(
  locks: LockManager | undefined,
  name: string,
  onLost: (canvasSha: string) => void
): ResolveLocks {
  const held = new Map<string, Promise<boolean>>()
  const request = (canvasSha: string, options: LockOptions): Promise<boolean> => {
    if (locks === undefined) return Promise.resolve(true)
    const granted = new Promise<boolean>(resolve => {
      locks
        // Held until the page closes, or another tab steals it.
        .request(`pr-review-viewer:resolve:${name}@${canvasSha}`, options, lock => {
          resolve(lock !== null)
          return lock === null ? undefined : new Promise<never>(() => {})
        })
        .catch(() => {
          held.set(canvasSha, Promise.resolve(false))
          onLost(canvasSha)
        })
    })
    held.set(canvasSha, granted)
    return granted
  }
  return {
    holds: canvasSha => held.get(canvasSha) ?? request(canvasSha, { ifAvailable: true }),
    takeOver: canvasSha => request(canvasSha, { steal: true }),
  }
}
