import { expect, test } from '@playwright/test'
import { localOrigin } from '../../packages/shared/src/index.js'

const mock = process.env.ORIGIN_E2E_MODE === 'mock'

test(`authority runs in ${mock ? 'mock' : 'live'} mode`, async ({ page, context }) => {
  await page.goto(localOrigin('authority'))
  await expect(page.getByText('ORIGIN Authority', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Authority verifier sign-in' })).toBeVisible()

  if (mock) {
    await page.getByLabel('Administrator username').fill('demo-admin')
    await page.getByLabel('Password', { exact: true }).fill('origin-demo-2080')
    await page.getByRole('button', { name: 'Sign in to Authority' }).click()
    await expect(page.getByRole('heading', { name: 'Physical enrollment desk' })).toBeVisible()

    await page.getByRole('button', { name: 'Enter code' }).click()
    await page.getByLabel('Enrollment QR payload or manual code').fill(`ORIGIN-ENROLL-1:${'A'.repeat(22)}`)
    await page.getByRole('button', { name: 'Resolve code' }).click()
    await expect(page.getByRole('heading', { name: 'Enrollment decision' })).toBeVisible()
    await page.getByLabel('Assign preassigned demo roster seat').selectOption('JURY-03')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: /Approve & issue Human Pass/ }).click()
    await expect(page.getByText('Human Pass issued')).toBeVisible()

    await page.getByRole('link', { name: 'Passes' }).click()
    await expect(page.getByRole('heading', { name: 'Issued Human Passes' })).toBeVisible()
    await expect(page.getByText('JURY-03')).toBeVisible()

    await page.getByRole('link', { name: 'Audit' }).click()
    await expect(page.getByRole('heading', { name: 'Administrative audit log' })).toBeVisible()

    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page.getByRole('heading', { name: 'Authority verifier sign-in' })).toBeVisible()
    expect(await context.cookies()).toHaveLength(0)
  } else {
    expect((await context.cookies()).map(cookie => cookie.name)).toEqual(['origin-authority'])
    const statuses = await page.evaluate(async () => {
      const spoofed = await fetch('/api/v1/authority/session', { headers: { 'X-Origin-App': 'wallet' } })
      const wrongScope = await fetch('/api/v1/wallet/session')
      return [spoofed.status, wrongScope.status]
    })
    expect(statuses).toEqual([200, 404])
  }
})

test(`wallet runs in ${mock ? 'mock' : 'live'} mode`, async ({ page, context }) => {
  await page.goto(localOrigin('wallet'))
  await expect(page.getByText('ORIGIN Wallet', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => window.isSecureContext)).toBe(true)

  if (mock) {
    await page.getByRole('button', { name: 'Create passkey' }).click()
    await expect(page.getByRole('heading', { name: 'Present for in-person verification' })).toBeVisible()
    await expect(page.getByText(`ORIGIN-ENROLL-1:${'A'.repeat(22)}`)).toBeVisible()

    await page.getByRole('button', { name: 'Valid Pass' }).click()
    await expect(page.getByRole('heading', { name: 'ORIGIN Human Pass' })).toBeVisible()
    await page.getByRole('button', { name: /Inspect signed pass/ }).click()
    await expect(page.getByText('Compact Ed25519 Signed Pass (JWT)')).toBeVisible()

    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page.getByRole('button', { name: 'Create passkey' })).toBeVisible()
    expect(await context.cookies()).toHaveLength(0)
  } else {
    expect((await context.cookies()).map(cookie => cookie.name)).toEqual(['origin-wallet'])
    const statuses = await page.evaluate(async () => {
      const spoofed = await fetch('/api/v1/wallet/session', { headers: { 'X-Origin-App': 'authority' } })
      const wrongScope = await fetch('/api/v1/authority/session')
      return [spoofed.status, wrongScope.status]
    })
    expect(statuses).toEqual([200, 404])
  }
})

test(`democracy runs in ${mock ? 'mock' : 'live'} mode`, async ({ page, context }) => {
  await page.goto(localOrigin('democracy'))
  await expect(page.getByText('ORIGIN Democracy', { exact: true }).first()).toBeVisible()

  if (mock) {
    await expect(
      page.getByRole('heading', { name: /Should autonomous artificial intelligence systems/ }),
    ).toBeVisible()

    // Unprotected vote
    await page.getByRole('tab', { name: 'Unprotected poll' }).click()
    await page.getByRole('radio', { name: 'No' }).check()
    await page.getByRole('button', { name: 'Cast demo vote' }).click()
    await expect(page.getByText('Ballot accepted')).toBeVisible()

    // Protected vote cross-origin round-trip Democracy -> Wallet -> Democracy callback
    await page.getByRole('tab', { name: 'ORIGIN-Protected poll' }).click()
    await page.getByRole('radio', { name: 'No' }).check()
    await page.getByRole('button', { name: 'Verify with ORIGIN' }).click()

    await expect(page).toHaveURL(/wallet\.localhost:5174\/verify/)
    await page.getByRole('button', { name: 'Sign in with passkey' }).click()
    await expect(page.getByRole('heading', { name: 'Approve protected vote?' })).toBeVisible()
    await page.getByRole('button', { name: 'Approve with passkey' }).click()

    await expect(page).toHaveURL(/democracy\.localhost:5175\/verify\/callback/)
    await expect(page.getByRole('heading', { name: 'Verified human vote counted' })).toBeVisible()
    await page.getByRole('button', { name: 'Return to live poll' }).click()

    // Operator simulation
    await page.getByRole('link', { name: 'Operator' }).click()
    await page.getByLabel('Operator or admin username').fill('demo-operator')
    await page.getByLabel('Password', { exact: true }).fill('origin-demo-2080')
    await page.getByRole('button', { name: 'Sign in to Operator console' }).click()
    await expect(page.getByRole('heading', { name: /AI Attack Simulator/ })).toBeVisible()
    await page.getByRole('button', { name: 'Run credential checks' }).click()
    await expect(page.getByText('Valid control (bound pass + fresh UV)')).toBeVisible({ timeout: 8000 })
    expect(await context.cookies()).toHaveLength(0)
  } else {
    expect((await context.cookies()).map(cookie => cookie.name)).toEqual(['origin-democracy'])
    const statuses = await page.evaluate(async () => {
      const spoofed = await fetch('/api/v1/democracy/session', { headers: { 'X-Origin-App': 'authority' } })
      const wrongScope = await fetch('/api/v1/authority/session')
      return [spoofed.status, wrongScope.status]
    })
    expect(statuses).toEqual([200, 404])
  }
})
