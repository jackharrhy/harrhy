import assert from 'node:assert/strict'
import { chromium } from '../.build/node_modules/playwright/index.mjs'

const origin = 'http://127.0.0.1:18263'
const browser = await chromium.launch({ executablePath: process.env.HARRHY_CLANK_LAB_CHROME })
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const errors = []
  const external = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin === origin) await route.continue()
    else {
      external.push(route.request().url())
      await route.abort()
    }
  })
  await page.goto(origin)
  assert.equal(await page.evaluate(() => crossOriginIsolated), true)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const trace = page.getByRole('log', { name: 'Scenario trace' })
  const event = (title, detail) => trace.locator('li').filter({ hasText: title }).filter({ hasText: detail })
  const observed = (title, detail) => event(title, detail).first().waitFor({ state: 'attached', timeout: 25_000 })
  await button('Start lab').click()
  await page.getByRole('status').filter({ hasText: /^Ready$|failed/i }).waitFor({ timeout: 125_000 })
  assert.equal(await page.getByRole('status').textContent(), 'Ready', await trace.innerText())
  assert.equal(await page.getByText('Link up', { exact: true }).count(), 3)
  await observed('Access before revocation', 'Allowed')
  await button('Revoke grant').click()
  await observed('Revocation committed at authority', 'committed: true')
  await observed('Access after commit', 'Allowed')
  await button('Apply revocation').click()
  await observed('Access after enforcement', 'Denied')
  await button('Cut client link').click()
  await observed('ICMP result with client link cut', '100% packet loss')
  await page.getByText('Link cut', { exact: true }).waitFor()
  await button('Reconnect').click()
  await observed('Access after reconnect', 'Denied')
  assert.equal(await page.getByText('Link up', { exact: true }).count(), 3)
  await button('Wait for lease expiry').click()
  await observed('Lease expired', 'reason: "expired"')
  assert.equal(await event('Lease expired', 'Denied').count(), 2)
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  if (process.env.HARRHY_CLANK_LAB_SCREENSHOTS) {
    await page.screenshot({ path: '/tmp/clank-lab-desktop.png' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: '/tmp/clank-lab-mobile.png', fullPage: true })
  }
  console.log(await trace.innerText())
  console.log('Clank Lab smoke passed')
} finally {
  await browser.close()
}
