import { existsSync } from 'node:fs'
import { availableParallelism, userInfo } from 'node:os'
import { defineConfig, firefox, webkit, type BrowserType } from '@playwright/test'

const viewport = { width: 1440, height: 900 }

/** CI's image has every browser. Elsewhere the specs of a browser that is not installed are left out. */
const has = (browser: BrowserType) => !!process.env['CI'] || existsSync(browser.executablePath())

/** Each browser scrolls to an address, and makes up for a change above the window, in its own way. */
const PLACE = ['place.spec.ts', 'place-walk.spec.ts']

/** Root's Firefox starts only with a home folder that is root's, and the one of CI's container is not. */
const env = { ...process.env, HOME: userInfo().homedir }

export default defineConfig({
  testDir: './browser',
  fullyParallel: true,
  // Quarter of logical cores (minimum 2): each worker runs a multi-threaded Chromium, so local
  // runs stay fast without saturating every core. `--workers` overrides (CI passes `--workers=4`).
  workers: Math.max(2, Math.floor(availableParallelism() / 4)),
  // The retry records a trace of the failure. A test that needs it still fails the run.
  retries: process.env['CI'] ? 1 : 0,
  failOnFlakyTests: !!process.env['CI'],
  forbidOnly: true,
  use: {
    browserName: 'chromium',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', testIgnore: 'viewer/**', use: { viewport } },
    { name: 'tablet', testIgnore: 'viewer/**', use: { viewport: { width: 1100, height: 800 } } },
    // A phone, under the 600px breakpoint, where the chat is full screen.
    { name: 'mobile', testIgnore: 'viewer/**', use: { viewport: { width: 390, height: 844 } } },
    ...(has(webkit)
      ? [{ name: 'webkit', testMatch: PLACE, use: { browserName: 'webkit' as const, viewport } }]
      : []),
    ...(has(firefox)
      ? [
          {
            name: 'firefox',
            testMatch: PLACE,
            use: { browserName: 'firefox' as const, viewport, launchOptions: { env } },
          },
          // With no help from the browser, so that the page's own hold is what keeps a place.
          {
            name: 'no-anchoring',
            testMatch: 'place.spec.ts',
            use: {
              browserName: 'firefox' as const,
              viewport,
              launchOptions: { env, firefoxUserPrefs: { 'layout.css.scroll-anchoring.enabled': false } },
            },
          },
        ]
      : []),
    // The static viewer's production build, made once per run (browser/viewer/build.setup.ts).
    { name: 'viewer-build', testMatch: 'viewer/build.setup.ts' },
    {
      name: 'viewer',
      testMatch: 'viewer/**/*.spec.ts',
      dependencies: ['viewer-build'],
      use: { viewport },
    },
  ],
})
