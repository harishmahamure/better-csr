import { defineConfig } from 'playwright/test'

const engines = ['chromium', 'firefox', 'webkit']
if (process.env.ENGINE && !engines.includes(process.env.ENGINE)) throw new Error('Unknown ENGINE')

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['junit', { outputFile: 'artifacts/browser-' + (process.env.ENGINE ?? 'all') + '.xml' }],
  ],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  projects: engines
    .filter((name) => !process.env.ENGINE || process.env.ENGINE === name)
    .map((name) => ({
      name,
      use: {
        browserName: name,
        channel: name === 'chromium' ? process.env.CHROME_CHANNEL : undefined,
      },
    })),
})
