import { globSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const appRoot = path.dirname(fileURLToPath(import.meta.url))

const TEST_PATTERNS = [
  'src/**/*.test.ts',
  'static/js/**/*.test.js',
  'viewer/**/*.test.ts',
  'worker/**/*.test.ts',
]

// Group test files by environment and mocking so non-mocking files reuse one worker and one
// environment without recreating happy-dom or re-importing dependencies on every file.
const nodeTests: string[] = []
const domTests: string[] = []
const isolatedTests: string[] = []
for (const pattern of TEST_PATTERNS) {
  for (const file of globSync(pattern, { cwd: appRoot }).sort()) {
    const source = readFileSync(path.join(appRoot, file), 'utf8')
    if (/\bvi\.(?:mock|resetModules)\s*\(/.test(source)) {
      isolatedTests.push(file)
    } else if (/^\/\/\s*@vitest-environment\s+happy-dom\b/m.test(source.slice(0, 256))) {
      domTests.push(file)
    } else {
      nodeTests.push(file)
    }
  }
}

export default defineConfig({
  resolve: {
    alias: {
      // The browser gets these names from the import map in the page shell (see src/server/html.ts).
      hljs: path.resolve(appRoot, 'node_modules/@highlightjs/cdn-assets/es/highlight.min.js'),
    },
  },
  test: {
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    // At most a third of logical cores (minimum 2), so local runs (and the pre-commit hook) stay
    // fast without saturating the machine. `--maxWorkers` on the command line overrides it.
    maxWorkers: Math.max(2, Math.floor(availableParallelism() / 3)),
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          isolate: false,
          include: nodeTests,
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'happy-dom',
          isolate: false,
          include: domTests,
        },
      },
      {
        extends: true,
        test: {
          name: 'isolated',
          environment: 'node',
          isolate: true,
          include: isolatedTests,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/git/**/*.mjs', 'static/js/**/*.js', 'viewer/**/*.ts', 'worker/**/*.ts'],
      exclude: [
        'src/cli.ts',
        // The viewer's entry and build shims, run by the Playwright specs in browser/viewer/.
        'viewer/main.ts',
        'viewer/node-stub.ts',
        'viewer/zod-config.ts',
        // A one-line forwarder to the Worker, run by Cloudflare Pages.
        'viewer/functions/**',
        'viewer/**/*.d.ts',
        'viewer/**/*.test.ts',
        'worker/**/*.test.ts',
        'src/server/html.ts',
        'static/js/app.js',
        'static/vendor/**',
        'src/**/*.test.ts',
        'static/js/**/*.test.js',
        'static/js/**/*.d.ts',
        'src/**/*.d.ts',
      ],
      reporter: ['text', 'json', 'json-summary'],
      thresholds: {
        lines: 95,
        branches: 95,
        functions: 95,
        statements: 95,
      },
    },
  },
})
