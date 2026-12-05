import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [
      { find: '@origin/shared', replacement: fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url)) },
      { find: '@origin/api-client/mock', replacement: fileURLToPath(new URL('./packages/api-client/src/mock.ts', import.meta.url)) },
      { find: /^@origin\/api-client$/, replacement: fileURLToPath(new URL('./packages/api-client/src/index.ts', import.meta.url)) },
    ],
  },
  test: { include: ['tests/**/*.test.ts'] },
})
