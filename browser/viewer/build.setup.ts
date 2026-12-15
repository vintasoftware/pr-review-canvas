// Builds the static viewer twice per run, as CI builds it, for the specs in this folder to serve
// under the headers Cloudflare Pages sends: once requiring sign-in, as the viewer does unless told
// otherwise, and once letting readers read anonymously. Both name a test GitHub App; the specs
// answer its sign-in, the auth service at /__auth, and GitHub itself, from inside the browser.
import { fileURLToPath } from 'node:url'
import { test as setup } from '@playwright/test'
import { build } from 'vite'
import { VIEWER_BUILD_DIRS, VIEWER_TEST_ENV } from './fixtures.js'

setup('build the viewer', async () => {
  setup.setTimeout(240_000)
  // Values already in the environment win over viewer/.env.local, so a developer's own app never
  // reaches this build.
  Object.assign(process.env, VIEWER_TEST_ENV)
  for (const [kind, outDir] of Object.entries(VIEWER_BUILD_DIRS)) {
    process.env['VITE_REQUIRE_SIGN_IN'] = kind === 'anonymous' ? 'false' : ''
    await build({
      configFile: fileURLToPath(new URL('../../viewer/vite.config.js', import.meta.url)),
      logLevel: 'warn',
      build: { outDir, emptyOutDir: true },
    })
  }
})
