import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import { appNameSchema, appNames, localApps } from './packages/shared/src/index.js'

const mock = process.env.ORIGIN_E2E_MODE === 'mock'
const selected = process.env.ORIGIN_E2E_APP ? appNameSchema.parse(process.env.ORIGIN_E2E_APP) : undefined
const apps = selected ? [selected] : appNames
const temp = mock ? undefined : mkdtempSync(join(tmpdir(), 'origin-e2e-'))
if (temp) process.on('exit', () => rmSync(temp, { recursive: true, force: true }))

export default defineConfig({
  testDir: './tests/e2e',
  grep: selected ? new RegExp(`${selected} runs in`) : undefined,
  use: {
    browserName: 'chromium',
    channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
  },
  webServer: [
    ...(temp ? [{
      command: 'npm run setup:local && npm run dev:server',
      port: 4000,
      env: { NODE_ENV: 'development', PORT: '4000', DATABASE_PATH: join(temp, 'origin.sqlite') },
      timeout: 30_000,
    }] : []),
    ...apps.map(app => ({
      command: `npm run dev:${app}`,
      port: localApps[app].port,
      env: { VITE_API_MODE: mock ? 'mock' : 'live', PORT: '4000' },
      timeout: 30_000,
    })),
  ],
})
