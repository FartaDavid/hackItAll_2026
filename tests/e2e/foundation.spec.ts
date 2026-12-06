import { expect, test } from '@playwright/test'
import type { BrowserContext, CDPSession, Page } from '@playwright/test'
import { localOrigin } from '../../packages/shared/src/index.js'

const mock = process.env.ORIGIN_E2E_MODE === 'mock'
const wallet = process.env.WALLET_ORIGIN ?? localOrigin('wallet')
const democracy = process.env.DEMOCRACY_ORIGIN ?? localOrigin('democracy')
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Chromium can stand in for the phone or laptop's fingerprint, face or screen-lock sensor.
// `verifies` says whether the sensor really checks the user. A key that only proves presence cannot create a wallet.
async function addSensor(
  context: BrowserContext, page: Page,
  { verifies = true, transport = 'internal' as 'internal' | 'cable' } = {},
): Promise<CDPSession & { authenticatorId: string }> {
  const session = await context.newCDPSession(page)
  await session.send('WebAuthn.enable')
  const { authenticatorId } = await session.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport, hasResidentKey: true, hasUserVerification: verifies,
    isUserVerified: verifies, automaticPresenceSimulation: true,
  } })
  return Object.assign(session, { authenticatorId })
}

// What iCloud Keychain or Google Password Manager does: the passkey made on one device appears on another.
async function syncPasskeys(from: CDPSession & { authenticatorId: string }, to: CDPSession & { authenticatorId: string }) {
  const { credentials } = await from.send('WebAuthn.getCredentials', { authenticatorId: from.authenticatorId })
  for (const credential of credentials) await to.send('WebAuthn.addCredential', { authenticatorId: to.authenticatorId, credential })
}

const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const iphoneSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const devicesIn = (page: Page) => page.getByRole('list', { name: 'Devices in this wallet' }).getByRole('listitem')

test(`wallet runs in ${mock ? 'mock' : 'live'} mode`, async ({ page, context }) => {
  await page.goto(wallet)
  await expect(page.getByText('ORIGIN Wallet', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => window.isSecureContext)).toBe(true)
  await expect(page.getByRole('heading', { name: 'Vote with your fingerprint or face' })).toBeVisible()
  // The Authority and its Human Pass are gone from the product.
  await expect(page.getByText(/authority|human pass|enroll/i)).toHaveCount(0)

  if (mock) {
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(page.getByText('Ready to vote')).toBeVisible()
    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page.getByRole('button', { name: 'Create on this device' })).toBeVisible()
    expect(await context.cookies()).toHaveLength(0)
  } else {
    expect((await context.cookies()).map(cookie => cookie.name)).toEqual(['origin-wallet'])
    const statuses = await page.evaluate(async () => {
      const spoofed = await fetch('/api/v1/wallet/session', { headers: { 'X-Origin-App': 'democracy' } })
      const removed = await fetch('/api/v1/authority/session')
      const enrollments = await fetch('/api/v1/wallet/enrollments')
      return [spoofed.status, removed.status, enrollments.status]
    })
    expect(statuses).toEqual([200, 404, 404])
  }
})

test(`democracy runs in ${mock ? 'mock' : 'live'} mode`, async ({ page, context }) => {
  await page.goto(democracy)
  await expect(page.getByText('ORIGIN Democracy', { exact: true }).first()).toBeVisible()

  if (mock) {
    await expect(page.getByRole('heading', { name: /Should autonomous artificial intelligence systems/ })).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(0)

    // Democracy -> Wallet -> Democracy callback
    await page.getByRole('radio', { name: 'No' }).check()
    await page.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(wallet)}/verify`))
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Confirm your vote' })).toBeVisible()
    await page.getByRole('button', { name: 'Approve with biometrics' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(democracy)}/verify/callback`))
    await expect(page.getByRole('heading', { name: 'Your vote was counted' })).toBeVisible()
    await page.getByRole('button', { name: 'Return to live poll' }).click()

    await page.getByRole('link', { name: 'Operator' }).click()
    await page.getByLabel('Operator or admin username').fill('demo-operator')
    await page.getByLabel('Password', { exact: true }).fill('origin-demo-2080')
    await page.getByRole('button', { name: 'Sign in to Operator console' }).click()
    await expect(page.getByRole('heading', { name: 'Round controls' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run credential checks' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Reset demo' }).click()
    await page.getByRole('button', { name: 'Confirm round reset' }).click()
    await expect(page.getByText('Demo reset complete')).toBeVisible()
    expect(await context.cookies()).toHaveLength(0)
  } else {
    await expect(page.getByRole('heading', { name: /Should autonomous artificial intelligence systems/ })).toBeVisible()
    expect((await context.cookies()).map(cookie => cookie.name)).toEqual(['origin-democracy'])
    await expect(page.getByRole('tab')).toHaveCount(0)
    const statuses = await page.evaluate(async () => {
      const spoofed = await fetch('/api/v1/democracy/session', { headers: { 'X-Origin-App': 'wallet' } })
      const removed = await fetch('/api/v1/authority/session')
      const unprotected = await fetch('/api/v1/democracy/votes/unprotected', { method: 'POST' })
      return [spoofed.status, removed.status, unprotected.status]
    })
    expect(statuses[1]).toBe(404)
    expect(statuses[2]).not.toBe(201)
  }
})

test.describe('live: biometric wallet with a real browser', () => {
  test.skip(mock, 'needs the live backend')

  test('creates a wallet on this device and votes with it', async ({ page, context }) => {
    await addSensor(context, page)
    await page.goto(wallet)
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(page.getByText('Ready to vote')).toBeVisible()
    // The link to the other site uses the address this stack was given, not a fixed localhost port.
    await expect(page.getByRole('link', { name: 'Vote on ORIGIN Democracy' })).toHaveAttribute('href', democracy)

    // Vote: Democracy -> Wallet consent -> Democracy callback
    await page.goto(democracy)
    await page.getByRole('radio', { name: 'Yes' }).check()
    await page.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(wallet)}/verify`))
    await expect(page.getByText('Exact choice you are authorizing')).toBeVisible()
    await page.getByRole('button', { name: 'Approve with biometrics' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(democracy)}/verify/callback`))
    await expect(page.getByRole('heading', { name: 'Your vote was counted' })).toBeVisible()

    // The tally moved, and the vote button is now off: the person cannot vote twice from this browser.
    await page.getByRole('button', { name: 'Return to live poll' }).click()
    await expect(page.getByRole('progressbar', { name: 'Yes votes' })).toHaveAttribute('aria-valuenow', '100')
    await expect(page.getByText('You already voted')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Already voted' })).toBeDisabled()
    await expect(page.getByRole('radio', { name: 'No' })).toBeDisabled()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Already voted' })).toBeDisabled()

    // On a shared computer the next person can start over. Their own wallet still decides whether they may vote.
    await page.getByRole('button', { name: 'Someone else wants to vote on this computer' }).click()
    await page.getByRole('radio', { name: 'No' }).check()
    await expect(page.getByRole('button', { name: 'Vote with ORIGIN Wallet' })).toBeEnabled()
    await page.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await expect(page.getByRole('heading', { name: 'You already voted' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve with biometrics' })).toHaveCount(0)
  })

  test('a wallet that already voted is stopped before the fingerprint, even from a fresh browser session', async ({ page, context }) => {
    await addSensor(context, page)
    await page.goto(wallet)
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await page.goto(democracy)
    await page.getByRole('radio', { name: 'Yes' }).check()
    await page.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await page.getByRole('button', { name: 'Approve with biometrics' }).click()
    await expect(page.getByRole('heading', { name: 'Your vote was counted' })).toBeVisible()

    // Forget everything Democracy knows about this browser. The wallet is the remaining guard.
    await context.clearCookies({ domain: new URL(democracy).hostname })
    await page.evaluate(() => window.localStorage.clear())
    await page.goto(democracy)
    await page.getByRole('radio', { name: 'No' }).check()
    await expect(page.getByRole('button', { name: 'Vote with ORIGIN Wallet' })).toBeEnabled()
    await page.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(wallet)}/verify`))
    await expect(page.getByRole('heading', { name: 'You already voted' })).toBeVisible()
    await expect(page.getByText(/already voted\s+Yes/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve with biometrics' })).toHaveCount(0)
  })

  test('creating a wallet again signs the person in instead of making a second wallet', async ({ page, context }) => {
    await addSensor(context, page)
    await page.goto(wallet)
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await page.getByRole('button', { name: 'Log out' }).click()

    // Same browser: it remembers the wallet, so Sign in leads, and Create still lands in the same wallet.
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(page.getByText('signed you in instead of creating a second one')).toBeVisible()

    // A browser that remembers nothing (another computer on the same account) is still recognized by the authenticator.
    await page.getByRole('button', { name: 'Log out' }).click()
    await page.evaluate(() => window.localStorage.clear())
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Returning wallet' })).toBeVisible()
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(page.getByText('signed you in instead of creating a second one')).toBeVisible()
  })

  test('one wallet on a Mac and a phone: the phone joins through a link, and the two share one vote', async ({ page, context, browser }) => {
    const macUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
    const phoneUserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
    // The Mac makes the wallet with its own fingerprint sensor.
    const mac = await browser.newContext({ userAgent: macUserAgent })
    const macPage = await mac.newPage()
    await addSensor(mac, macPage)
    await macPage.goto(wallet)
    await macPage.getByRole('button', { name: 'Create on this device' }).click()
    await expect(macPage.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(devicesIn(macPage)).toHaveCount(1)

    // It asks for a fingerprint, then shows a link and a QR code.
    await macPage.getByRole('button', { name: 'Add a device' }).click()
    await expect(macPage.getByRole('img', { name: 'QR code that adds a device to this wallet' })).toBeVisible()
    const link = (await macPage.getByText(new RegExp(`^${escape(wallet)}/link#code=`)).textContent())!.trim()

    // The phone is a different browser with a different sensor. It opens the link and adds itself.
    const phone = await browser.newContext({ userAgent: phoneUserAgent, viewport: { width: 390, height: 844 } })
    const phonePage = await phone.newPage()
    await addSensor(phone, phonePage)
    await phonePage.goto(link)
    await expect(phonePage.getByRole('heading', { name: 'Add this device to your wallet' })).toBeVisible()
    expect(phonePage.url()).not.toContain('code=')
    await phonePage.getByRole('button', { name: 'Add this device' }).click()
    await expect(phonePage.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(devicesIn(phonePage)).toHaveCount(2)
    await expect(phonePage.getByTestId('device-count')).toHaveText('2')

    // The Mac notices on its own.
    await expect(macPage.getByText('Device added')).toBeVisible({ timeout: 15_000 })
    await expect(devicesIn(macPage)).toHaveCount(2)

    // The link was single-use: a third device is told so before it can do anything.
    const third = await browser.newContext()
    const thirdPage = await third.newPage()
    await addSensor(third, thirdPage)
    await thirdPage.goto(link)
    await expect(thirdPage.getByRole('heading', { name: 'This link no longer works' })).toBeVisible()

    // The phone votes. The Mac, which is the same wallet, cannot vote again.
    await phonePage.goto(democracy)
    await phonePage.getByRole('radio', { name: 'Yes' }).check()
    await phonePage.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await phonePage.getByRole('button', { name: 'Approve with biometrics' }).click()
    await expect(phonePage.getByRole('heading', { name: 'Your vote was counted' })).toBeVisible()

    await macPage.goto(democracy)
    await macPage.getByRole('radio', { name: 'No' }).check()
    await macPage.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await expect(macPage.getByRole('heading', { name: 'You already voted' })).toBeVisible()
    await expect(macPage.getByRole('button', { name: 'Approve with biometrics' })).toHaveCount(0)

    // Either device signs in on its own later.
    await mac.clearCookies()
    await macPage.goto(wallet)
    await macPage.getByRole('button', { name: 'Sign in' }).click()
    await expect(macPage.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await Promise.all([mac.close(), phone.close(), third.close()])
  })

  test('a Mac and an iPhone that share a synced passkey show as two devices of one wallet', async ({ browser }) => {
    // The Mac makes the wallet. Its passkey provider syncs the passkey to the iPhone.
    const mac = await browser.newContext({ userAgent: macSafari })
    const macPage = await mac.newPage()
    const macSensor = await addSensor(mac, macPage)
    await macPage.goto(wallet)
    await macPage.getByRole('button', { name: 'Create on this device' }).click()
    await expect(macPage.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(macPage.getByTestId('device-count')).toHaveText('1')
    await expect(devicesIn(macPage).first()).toContainText('This device')

    await macPage.getByRole('button', { name: 'Add a device' }).click()
    const link = (await macPage.getByText(new RegExp(`^${escape(wallet)}/link#code=`)).textContent())!.trim()

    const phone = await browser.newContext({ userAgent: iphoneSafari, viewport: { width: 390, height: 844 } })
    const phonePage = await phone.newPage()
    const phoneSensor = await addSensor(phone, phonePage)
    await syncPasskeys(macSensor, phoneSensor)

    // The iPhone sees whose wallet it is joining, then taps the one button. The browser refuses a second passkey
    // because the synced one is there, so the page confirms with it instead.
    await phonePage.goto(link)
    await expect(phonePage.getByText('Check that this is your wallet')).toBeVisible()
    await expect(phonePage.getByText('Mac · Safari')).toBeVisible()
    await phonePage.getByRole('button', { name: 'Add this device' }).click()
    await expect(phonePage.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await expect(phonePage.getByTestId('device-count')).toHaveText('2')
    await expect(devicesIn(phonePage)).toHaveCount(2)
    await expect(devicesIn(phonePage).filter({ hasText: 'iPhone · Safari' })).toContainText('This device')
    await expect(phonePage.getByText('share one passkey')).toBeVisible()

    // The Mac updates by itself and names the device that joined.
    await expect(macPage.getByText('iPhone · Safari is part of this wallet')).toBeVisible({ timeout: 15_000 })
    await expect(macPage.getByTestId('device-count')).toHaveText('2')
    await expect(devicesIn(macPage)).toHaveCount(2)
    await Promise.all([mac.close(), phone.close()])
  })

  test('cancelling a link closes it at once', async ({ page, context, browser }) => {
    await addSensor(context, page)
    await page.goto(wallet)
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await page.getByRole('button', { name: 'Add a device' }).click()
    const link = (await page.getByText(new RegExp(`^${escape(wallet)}/link#code=`)).textContent())!.trim()
    await page.getByRole('button', { name: 'Cancel link' }).click()
    await expect(page.getByRole('button', { name: 'Add a device' })).toBeVisible()
    const other = await browser.newContext()
    const otherPage = await other.newPage()
    await otherPage.goto(link)
    await expect(otherPage.getByRole('heading', { name: 'This link no longer works' })).toBeVisible()
    await other.close()
  })

  test('a person who arrives from a vote without a wallet makes one and lands back on the vote', async ({ page, context }) => {
    await addSensor(context, page)
    await page.goto(democracy)
    await page.getByRole('radio', { name: 'Abstain' }).check()
    await page.getByRole('button', { name: 'Vote with ORIGIN Wallet' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(wallet)}/verify`))
    await page.getByRole('button', { name: 'Create a wallet' }).click()
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page).toHaveURL(new RegExp(`^${escape(wallet)}/verify`))
    await expect(page.getByText('Exact choice you are authorizing')).toBeVisible()
    await page.getByRole('button', { name: 'Approve with biometrics' }).click()
    await expect(page.getByRole('heading', { name: 'Your vote was counted' })).toBeVisible()
  })

  test('signs a returning wallet in with the same sensor', async ({ page, context }) => {
    await addSensor(context, page)
    await page.goto(wallet)
    await page.getByRole('button', { name: 'Create on this device' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page.getByRole('button', { name: 'Create on this device' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
  })

  test('creates a wallet with a phone when this device has no sensor', async ({ page, context }) => {
    await addSensor(context, page, { transport: 'cable' })
    await page.goto(wallet)
    await page.getByRole('button', { name: 'Use my phone' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toBeVisible()
  })

  test('tells Linux users that the laptop fingerprint reader is not available', async ({ page, context }) => {
    await addSensor(context, page)
    await page.goto(wallet)
    await expect(page.getByText("This computer's fingerprint reader is not available to the browser")).toBeVisible()
    await expect(page.getByRole('button', { name: 'Use my phone' })).toBeEnabled()
  })

  test.describe('on a Mac', () => {
    test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' })
    test('does not show the Linux note', async ({ page, context }) => {
      await addSensor(context, page)
      await page.goto(wallet)
      await expect(page.getByRole('button', { name: 'Create on this device' })).toBeEnabled()
      await expect(page.getByText("This computer's fingerprint reader is not available to the browser")).toHaveCount(0)
    })
  })

  test.describe('on Android', () => {
    test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' })
    test('does not show the Linux note', async ({ page, context }) => {
      await addSensor(context, page)
      await page.goto(wallet)
      await expect(page.getByRole('button', { name: 'Create on this device' })).toBeEnabled()
      await expect(page.getByText("This computer's fingerprint reader is not available to the browser")).toHaveCount(0)
    })
  })

  test('does not create a wallet when the authenticator cannot verify the user', async ({ page, context }) => {
    await addSensor(context, page, { verifies: false })
    await page.goto(wallet)
    await expect(page.getByText('No fingerprint, face or screen lock found on this device')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create on this device' })).toBeDisabled()
    // Even the phone path cannot produce a wallet from a key that only proves presence.
    await page.getByRole('button', { name: 'Use my phone' }).click()
    await expect(page.getByRole('heading', { name: 'Biometric wallet' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Create on this device' })).toBeVisible()
  })
})
