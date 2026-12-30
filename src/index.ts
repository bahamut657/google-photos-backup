// Entry point: downloads the photos of the library, oldest to newest, starting from the photo in .lastdone.
// With --delete-after-download, the verified downloads are then moved to the Google Photos trash.

import { exiftool } from 'exiftool-vendored'
import { launchBrowser } from './browser.ts'
import { clickPreviousArrow, getLatestPhoto, leaveSequence, visitItem } from './viewer.ts'
import { runDeletionPhase } from './trash.ts'
import { report } from './events.ts'
import { isSessionValid, sessionInvalidExitCode, sessionInvalidMessage } from './session.ts'
import { getProgress, saveProgress } from './progress.ts'
import { cleanUrl as clean, loadRegistry, parseArgs, photoIdFromLink, upsertPending } from './deletion.ts'
import { deletionLogFile, pendingDeletionFile, timeoutValue } from './config.ts'
import type { VisitedItem } from './types.ts'

// --headless=false runs in headful mode, --delete-after-download enables deletion (any order)
const { headless, deleteAfterDownload } = parseArgs(process.argv.slice(2))

const main = async (): Promise<void> => {
  const startLink = await getProgress()
  console.log('Starting from:', new URL(startLink).href)

  if (deleteAfterDownload) {
    // fail before opening the browser if the registry is corrupt (it is never overwritten)
    const pending = await loadRegistry(pendingDeletionFile)
    console.log(`Delete after download enabled: ${pending.length} item(s) already pending deletion`)
  }

  const sequences = { found: 0, photos: 0, incomplete: [] as string[] }

  // with --delete-after-download, every verified download is recorded as pending deletion; a sequence is one
  // entry, written only when all its photos have been visited
  let visited = 0
  const recordItem = async (item: VisitedItem): Promise<void> => {
    report({ type: 'visited', count: ++visited })
    if (item.sequence) {
      sequences.found++
      sequences.photos += item.entry.sequence.photos.length
      if (!item.entry.sequence.complete) sequences.incomplete.push(item.entry.url)
    }
    if (deleteAfterDownload && item.entry) await upsertPending(pendingDeletionFile, item.entry)
  }

  report({ type: 'phase', phase: 'download' })

  const browser = await launchBrowser({ headless, acceptDownloads: true })

  try {
    const page = await browser.newPage()

    await page.goto('https://photos.google.com')
    if (!isSessionValid(page.url())) {
      console.error(sessionInvalidMessage)
      process.exitCode = sessionInvalidExitCode
      return
    }

    const latestPhoto = await getLatestPhoto(page)
    console.log('Latest Photo:', latestPhoto)
    console.log('-------------------------------------')

    await page.goto(clean(startLink))

    // an unreadable id is '' in `item.ids` (see visitItem), so it must be '' here too: like `[null].includes(null)` in the JS version
    const latestId = photoIdFromLink(latestPhoto) ?? ''

    /*
      We download the first (Oldest) photo and overwrite it if it already exists. Otherwise running first time, it will skip the first photo.
    */
    let item = await visitItem(page, true)
    await recordItem(item)

    while (true) {
      const currentUrl = page.url()

      // the latest tile can be a sequence: any of its photos counts
      if (clean(currentUrl) === clean(latestPhoto) || item.ids.includes(latestId)) {
        console.log('-------------------------------------')
        console.log('Reached the latest photo, exiting...')
        break
      }

      if (item.sequence) {
        await leaveSequence(page, item)
      } else {
        await clickPreviousArrow(page)

        // we wait until new photo is loaded
        await page.waitForURL(
          url => {
            return url.host === 'photos.google.com' && url.href !== currentUrl
          },
          {
            timeout: timeoutValue
          }
        )
      }

      const openedWith = page.url()
      item = await visitItem(page)
      await recordItem(item)
      await saveProgress(openedWith)
    }

    console.log(
      `Sequences: ${sequences.found} found, ${sequences.photos} photo(s) downloaded, ${sequences.incomplete.length} incomplete`
    )
    for (const url of sequences.incomplete) console.log('Incomplete sequence:', url)

    // only reached after "Reached the latest photo": any error or timeout above ends the run without deleting
    let deletion = null
    if (deleteAfterDownload) {
      report({ type: 'phase', phase: 'deletion' })
      deletion = await runDeletionPhase(page, { pendingDeletionFile, deletionLogFile })
    }
    report({ type: 'summary', summary: { sequences, deletion } })
  } finally {
    await browser.close().catch(() => {})
    await exiftool.end()
  }
}

void main()
