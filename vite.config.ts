import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { writeFileSync } from 'fs'
import { resolve } from 'path'

// One id per `vite build` process, baked into the entry chunk via `define` below AND written to
// dist/version.json by the plugin below. An already-open tab's JS carries whatever id was baked
// in when IT was built; src/lib/update-check.js polls /version.json fresh (no-store) and compares
// against that baked-in value to tell a stale tab a new build has shipped (update-notification
// banner, owner ask 2026-12-08). Deliberately a build-time constant, not a git sha lookup here --
// no extra child_process/complexity, and uniqueness per build is all this needs.
const BUILD_ID = String(Date.now())

// Writes dist/version.json after the bundle is on disk -- a separate static file (never baked
// into any JS chunk) is the whole point: an OLD tab's already-loaded JS can't self-report a NEW
// build exists, so it has to ask the server for something fresh instead.
function versionFilePlugin() {
  return {
    name: 'meridian-version-file',
    writeBundle(options: any) {
      const dir = options.dir || resolve(process.cwd(), 'dist')
      writeFileSync(resolve(dir, 'version.json'), JSON.stringify({ buildId: BUILD_ID }))
    },
  }
}

export default defineConfig({
  base: '/',
  define: {
    __MERIDIAN_BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [react(), versionFilePlugin()],
  server: {
    port: 5173,
    strictPort: false, // fall back to next available if 5173 is taken
    // Same root cause the test config's own exclude list already documents (2026-08-31):
    // .claude/worktrees/** holds dozens of leftover per-agent git worktrees, each a full repo
    // checkout. Vite's dev server watches every file under the project root by default with no
    // exclusion for them, which exhausts the sandbox's inotify watch limit (ENOSPC) and crashes
    // `npm run dev` outright -- found 2026-12-12 trying to verify a shell.js change in a browser.
    watch: { ignored: ['**/.claude/worktrees/**'] },
  },
  build: {
    rollupOptions: {
      output: {
        // xlsx (SheetJS, ~424 KB / ~142 KB gzip) is statically imported by App.js AND
        // dynamically imported elsewhere (calendar.js). Rollup's automatic chunking normally
        // keeps that split out of the entry chunk, but the split is an emergent side effect
        // of the exact set of dynamic-import boundaries elsewhere in the app — adding an
        // unrelated lazy panel (issue #124) flipped the heuristic and silently inlined all
        // ~142 KB gzip of xlsx into the entry, blowing well past the 850 KB gzip budget with
        // no change to xlsx itself. Pin it to its own chunk explicitly so the entry-chunk
        // budget doesn't depend on Rollup's automatic grouping being lucky.
        manualChunks(id) {
          if (id.includes('node_modules/xlsx')) return 'xlsx';
          if (id.includes('node_modules/html2canvas')) return 'html2canvas';
        },
      },
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['./src/test-setup/kb-preload.js', './src/test-setup/timeoff-overlay-inline.js'],
    globals: true,
    // 2026-12-15 INCIDENT: this sandbox's shell carries the REAL VITE_SUPABASE_URL / anon key /
    // service-role key, and ~85 test files import supabase.js or scripts that read them while
    // assuming "no live Supabase in this sandbox". Several agent sessions running the full suite
    // concurrently fired thousands of live REST calls per 5 minutes (edge-log user-agent
    // 'HappyDOM') at the production project, which timed out (HTTP 522) and put the live app into
    // 'Can't reach the server'. CI has no such keys, so a test that passes in CI passes with them
    // blank. Blank them for every test worker unless a developer deliberately opts in with
    // MERIDIAN_LIVE_TESTS=1. A test that needs env still sets it itself via vi.stubEnv (which
    // runs after this and wins).
    env: process.env.MERIDIAN_LIVE_TESTS === '1' ? {} : {
      VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '',
      SUPABASE_URL: '', SUPABASE_ANON_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '',
    },
    // .claude/worktrees/** holds per-agent git worktrees (each a full checkout, left in place
    // after the agent finishes so its branch stays inspectable) -- vitest's default exclude list
    // doesn't know about them, so every `npx vitest run` in the main checkout was ALSO discovering
    // and re-running every test file inside every leftover worktree, several dozen full copies of
    // the suite stacked on top of the real one (found 2026-08-31 diagnosing why a routine full-
    // suite run was taking 10x longer than expected and surfacing "ratchet" failures that turned
    // out to be stale worktree snapshots, not the current tree). Vitest's `exclude` OVERRIDES its
    // own defaults rather than extending them, so this list carries vitest's real defaults
    // (https://vitest.dev/config/#exclude) plus this repo's own additions.
    exclude: [
      '**/node_modules/**', '**/dist/**', '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*',
      '**/.claude/worktrees/**',
      // archive/ holds retired code kept only for a possible restore (archive/qsrsoft-login-pulls/,
      // retired 2026-12-17 -- see its README.md). Its tests describe scripts that are no longer
      // wired to anything; restoring the folder means moving its tests back too.
      '**/archive/**',
      // e2e/*.spec.js files use @playwright/test's own test()/expect(), not vitest's — they run
      // via `npm run test:e2e` (playwright.config.js), never through vitest. Without this,
      // vitest's default *.spec.js glob picks them up and fails trying to run them as unit tests.
      '**/e2e/**',
    ],
  },
})
