import { defineConfig } from 'vitest/config'

// Vitest 4 no longer reads vitest.workspace.ts: without `projects` the root run
// ignored the per-package configs (client jsdom setup with jest-dom matchers).
export default defineConfig({
  test: {
    projects: [
      './packages/shared/vitest.config.ts',
      './packages/server/vitest.config.ts',
      './packages/client/vitest.config.ts',
    ],
  },
})
