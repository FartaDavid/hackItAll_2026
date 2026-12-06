import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import { appNameSchema, appNames, localOrigin } from './packages/shared/src/index.js'
import type { AppName } from './packages/shared/src/index.js'

const mock = process.env.ORIGIN_E2E_MODE === 'mock'
const selected = process.env.ORIGIN_E2E_APP ? appNameSchema.parse(process.env.ORIGIN_E2E_APP) : undefined
const apps = selected ? [selected] : appNames
// Set WALLET_ORIGIN and DEMOCRACY_ORIGIN (http://<app>.localhost:<port>) and PORT to run beside a stack that is already up.
const apiPort = process.env.PORT ?? '4000'
const origins = Object.fromEntries(appNames.map(app => [app, process.env[`${app.toUpperCase()}_ORIGIN`] ?? localOrigin(app)])) as Record<AppName, string>
const temp = mock ? undefined : mkdtempSync(join(tmpdir(), 'origin-e2e-'))
if (temp) process.on('exit', () => rmSync(temp, { recursive: true, force: true }))

export default defineConfig({
  testDir: './tests/e2e',
  grep: selected ? new RegExp(`${selected} runs in`) : undefined,
  use: {
    browserName: 'chromium',
    baseURL: origins.wallet,
    channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
  },
  webServer: [
    ...(temp ? [{
      command: 'npm run setup:local && npm run dev:server',
      port: Number(apiPort),
      env: {
        NODE_ENV: 'development', PORT: apiPort, DATABASE_PATH: join(temp, 'origin.sqlite'),
        WALLET_ORIGIN: origins.wallet, DEMOCRACY_ORIGIN: origins.democracy, WEBAUTHN_RP_ID: new URL(origins.wallet).hostname,
        DEMO_ENABLED: 'true',
      },
      timeout: 30_000,
    }] : []),
    ...apps.map(app => ({
      // --bypass-lock lets the test stack run beside a dev stack that is already up.
      command: `npm run dev -w @origin/${app} -- --bypass-lock`,
      port: Number(new URL(origins[app]).port),
      env: { VITE_API_MODE: mock ? 'mock' : 'live', PORT: apiPort, WALLET_ORIGIN: origins.wallet, DEMOCRACY_ORIGIN: origins.democracy },
      timeout: 30_000,
    })),
  ],
})
