import { launchBrowser } from './browser.ts'

void (async () => {
  const browser = await launchBrowser({ headless: false })

  const page = await browser.newPage()
  await page.goto('https://photos.google.com/')

  console.log('Close browser once you are logged inside Google Photos')
})()
