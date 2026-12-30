// Entry point of the Google login from the web page: a visible browser (on the virtual display) whose images go to
// the server and which receives the clicks, keys and text of the user. It ends by itself once the library shows.
// Errors of the input are not logged: their message could hold what was typed.

import type { CDPSession, Page } from 'playwright'
import { launchBrowser } from './browser.ts'
import { tileSelector } from './grid.ts'
import { loginViewports } from './loginMessages.ts'
import type { LoginEvent, LoginInput } from './loginMessages.ts'
import { isSessionValid } from './session.ts'
import { photosUrl, sleep } from './config.ts'

const signInUrl = `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(photosUrl + '/')}`
// at most this many images a second
const frameIntervalMs = 200
// how long the home of Google Photos must stay up without a photo to be taken as an empty library
const emptyLibraryMs = 10_000

const viewport = process.argv.includes('--narrow') ? loginViewports.narrow : loginViewports.wide

const send = (event: LoginEvent): Promise<void> =>
  new Promise(resolve => {
    if (!process.send) return resolve()
    process.send(event, undefined, undefined, () => resolve())
  })

const main = async (): Promise<void> => {
  const browser = await launchBrowser({ headless: false })
  let done = false
  let active: Page | null = null
  let screencast: CDPSession | null = null

  // shows the page: the latest tab, or the one below when it closes
  const show = async (page: Page): Promise<void> => {
    active = page
    await screencast?.detach().catch(() => {})
    await page.setViewportSize(viewport)
    const session = await browser.newCDPSession(page)
    screencast = session
    session.on('Page.screencastFrame', ({ data, sessionId }) => {
      if (page === active) void send({ type: 'frame', data })
      void sleep(frameIntervalMs)
        .then(() => session.send('Page.screencastFrameAck', { sessionId }))
        .catch(() => {})
    })
    await session.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 70,
      maxWidth: viewport.width,
      maxHeight: viewport.height
    })
  }

  const follow = (page: Page): void => {
    page.on('close', () => {
      const last = browser.pages().at(-1)
      if (!done && page === active && last) void show(last).catch(() => {})
    })
    void show(page).catch(() => {})
  }

  const apply = async (input: LoginInput): Promise<void> => {
    const page = active
    if (!page) return
    if (input.kind === 'click') await page.mouse.click(input.x, input.y)
    else if (input.kind === 'scroll') await page.mouse.wheel(0, input.dy)
    else if (input.kind === 'text') await page.keyboard.type(input.text, { delay: 40 })
    else if (input.kind === 'key') await page.keyboard.press(input.key)
    else await page.goBack()
  }
  // one at a time, in the order they were sent
  let inputs = Promise.resolve()
  process.on('message', message => {
    inputs = inputs.then(() => apply(message as LoginInput)).catch(() => console.log('Login: an input failed'))
  })

  try {
    const first = await browser.newPage()
    browser.on('page', follow)
    follow(first)
    await first.goto(photosUrl)
    // without a session Google shows its presentation page: go straight to the sign-in
    if (!isSessionValid(first.url())) await first.goto(signInUrl)

    let emptySince: number | null = null
    while (!done) {
      await sleep(1000)
      const pages = browser.pages()
      if (pages.length === 0) break
      for (const page of pages) {
        const url = new URL(page.url())
        const home = isSessionValid(url.href) && /^\/(u\/\d+\/)?$/.test(url.pathname)
        if (!home) continue
        const tiles = await page
          .locator(tileSelector)
          .count()
          .catch(() => 0)
        emptySince = tiles > 0 ? null : (emptySince ?? Date.now())
        if (tiles > 0 || Date.now() - emptySince! >= emptyLibraryMs) done = true
      }
      if (!pages.some(page => isSessionValid(page.url()))) emptySince = null
    }
  } finally {
    // closing writes the session to disk: only then is the profile linked
    await browser.close().catch(() => {})
    if (done) await send({ type: 'linked' })
    if (process.connected) process.disconnect()
  }
}

// the server is gone: nobody can use this browser any more
process.on('disconnect', () => setTimeout(() => process.exit(0), 5000).unref())

void main()
