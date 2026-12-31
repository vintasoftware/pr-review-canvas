import { availableParallelism } from 'node:os'
import { defineConfig } from '@playwright/test'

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
    { name: 'desktop', testIgnore: 'viewer/**', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'tablet', testIgnore: 'viewer/**', use: { viewport: { width: 1100, height: 800 } } },
    // A phone, under the 600px breakpoint, where the chat is full screen.
    { name: 'mobile', testIgnore: 'viewer/**', use: { viewport: { width: 390, height: 844 } } },
    // The static viewer's production build, made once per run (browser/viewer/build.setup.ts).
    { name: 'viewer-build', testMatch: 'viewer/build.setup.ts' },
    {
      name: 'viewer',
      testMatch: 'viewer/**/*.spec.ts',
      dependencies: ['viewer-build'],
      use: { viewport: { width: 1440, height: 900 } },
    },
  ],
})
