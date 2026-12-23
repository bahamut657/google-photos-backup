// Starts the persistent Chromium context shared by the login (setup.ts) and the download (index.ts).

import path from 'node:path'
import { chromium } from 'playwright-extra'
import stealth from 'puppeteer-extra-plugin-stealth'
import UserAgent from 'user-agents'
import type { BrowserContext } from 'playwright'
import { userDataDir } from './config.ts'

const userAgent = new UserAgent({
  platform: 'MacIntel', // 'Win32', 'Linux ...'
  deviceCategory: 'desktop' // 'mobile', 'tablet'
})

chromium.use(stealth())

export const launchBrowser = ({
  headless,
  acceptDownloads
}: {
  headless: boolean
  acceptDownloads?: boolean
}): Promise<BrowserContext> =>
  chromium.launchPersistentContext(path.resolve(userDataDir), {
    headless,
    channel: 'chromium',
    ...(acceptDownloads === undefined ? {} : { acceptDownloads }),
    args: [
      '--disable-features=IsolateOrigins,site-per-process',
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox', // May help in some environments
      '--disable-infobars', // Prevent infobars
      '--disable-extensions', // Disable extensions
      '--start-maximized', // Start maximized
      '--window-size=1280,720' // Set a specific window size
    ],
    userAgent: userAgent.toString(),
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1
  })
