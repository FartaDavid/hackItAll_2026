import { expect, test } from '@playwright/test'
import { appNames, localApps, localOrigin } from '../../packages/shared/src/index.js'

const mock = process.env.ORIGIN_E2E_MODE === 'mock'
const fixture = { authority: 'enrollment', wallet: 'Wallet status', democracy: 'poll' }

for (const app of appNames) {
  test(`${app} runs in ${mock ? 'mock' : 'live'} mode`, async ({ page, context }) => {
    await page.goto(localOrigin(app))
    await expect(page.getByRole('heading', { name: localApps[app].title })).toBeVisible()
    if (app === 'wallet') expect(await page.evaluate(() => window.isSecureContext)).toBe(true)
    await page.getByRole('button', { name: 'Open session' }).click()
    await expect(page.getByText('Session active (anonymous)')).toBeVisible()
    if (mock) {
      await page.getByRole('button', { name: `Show ${fixture[app]} fixture` }).click()
      await expect(page.getByText(/1 pending enrollment|Enrollment status: pending|protected: 1 accepted/)).toBeVisible()
      expect(await context.cookies()).toHaveLength(0)
    } else {
      expect((await context.cookies()).map(cookie => cookie.name)).toEqual([`origin-${app}`])
      const otherApp = app === 'authority' ? 'wallet' : 'authority'
      const statuses = await page.evaluate(async ({ app, otherApp }) => {
        const spoofed = await fetch(`/api/v1/${app}/session`, { headers: { 'X-Origin-App': otherApp } })
        const wrongScope = await fetch(`/api/v1/${otherApp}/session`)
        return [spoofed.status, wrongScope.status]
      }, { app, otherApp })
      expect(statuses).toEqual([200, 404])
    }
    await page.getByRole('button', { name: 'Close session' }).click()
    await expect(page.getByText('Session closed')).toBeVisible()
    expect(await context.cookies()).toHaveLength(0)
  })
}
