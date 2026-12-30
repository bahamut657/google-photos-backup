// Entry point of the search of the oldest photo of the library, proposed by the web page as starting point.
// It only reads the grid. The result goes to the server, and to the log.

import { launchBrowser } from './browser.ts'
import { report } from './events.ts'
import type { SearchResult } from './events.ts'
import { findOldestTile, maxScrollSteps, tileSelector } from './grid.ts'
import { isSessionValid, sessionInvalidExitCode, sessionInvalidMessage } from './session.ts'
import { photosUrl, trashDialogTimeout } from './config.ts'

// lowering FIND_MAX_STEPS shows what happens when the bottom of the library is not reached
const maxSteps = Number(process.env.FIND_MAX_STEPS) || maxScrollSteps

const main = async (): Promise<void> => {
  const browser = await launchBrowser({ headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(photosUrl)
    if (!isSessionValid(page.url())) {
      console.error(sessionInvalidMessage)
      process.exitCode = sessionInvalidExitCode
      return
    }
    console.log('Searching the oldest photo of the library...')

    // an empty library has no tiles at all
    const hasTiles = await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout }).then(
      () => true,
      () => false
    )
    const found = hasTiles ? await findOldestTile(page, maxSteps) : null

    let result: SearchResult
    if (found === null) {
      console.log('No photo found: the library is empty.')
      result = { photo: null, reason: 'empty' }
    } else if (found === 'too-long') {
      console.log(`The end of the library was not reached in ${maxSteps} scroll steps: no photo is proposed.`)
      result = { photo: null, reason: 'too-long' }
    } else {
      const url = `${photosUrl}/photo/${found.id}`
      console.log('Oldest photo:', url, `(${found.label})`)
      result = { photo: { id: found.id, url, label: found.label } }
    }
    report({ type: 'search', result })
  } finally {
    await browser.close().catch(() => {})
  }
}

void main()
