import { chromium } from 'playwright-extra'
import stealth from 'puppeteer-extra-plugin-stealth'
import path from 'path'
import { moveFile } from 'move-file'
import fsP from 'node:fs/promises'
import fs from 'node:fs'
import { exiftool } from 'exiftool-vendored'
import ua from 'user-agents'
import { dateFromFilename, isValidExifDate } from './mediaDate.js'
import { parseArgs, verifyDownload, buildFallbackPath, loadRegistry, upsertPending, removePending, appendDeletionLog, isTrashed } from './deletion.js'

const userAgent = new ua({
  platform: 'MacIntel', // 'Win32', 'Linux ...'
  deviceCategory: 'desktop', // 'mobile', 'tablet'
});

chromium.use(stealth())

const timeoutValue = 300000
const userDataDir = './session'
const downloadPath = './download'
const pendingDeletionFile = '.pending-deletion.json'
const deletionLogFile = 'deleted.log'

// --headless=false runs in headful mode, --delete-after-download enables deletion (any order)
const { headless, deleteAfterDownload } = parseArgs(process.argv.slice(2))

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const getProgress = async () => {
  try {
    const lastDone = await fsP.readFile('.lastdone', 'utf-8')
    if (lastDone === '') throw new Error('Please add the starting link in .lastdone file')
    if (await isTrashed(deletionLogFile, clean(lastDone.trim()))) {
      throw new Error(
        `The start photo in .lastdone was moved to the Google Photos trash by a previous run (see ${deletionLogFile}). ` +
        'Please set .lastdone to the oldest photo still in the library.'
      )
    }
    return lastDone
  } catch (error) {
    throw new Error(error)
  }
}

const saveProgress = async (page) => {
  const currentUrl = await page.url();
  // Only save if the URL is a valid Google Photos URL 'https://photos.google.com'
  if (currentUrl.startsWith('https://photos.google.com')) {
    await fsP.writeFile('.lastdone', currentUrl, 'utf-8');
  } else {
    console.log('Current URL does not start with https://photos.google.com, not saving progress.');
  }
}
/*
  Resolves the year/month of a media file using, in order:
  EXIF DateTimeOriginal -> EXIF CreateDate -> file name -> Google Photos page (HTML) -> 1970/1
*/
const getMonthAndYear = async (metadata, page, fileName) => {
  for (const tag of ['DateTimeOriginal', 'CreateDate']) {
    const value = metadata[tag]
    if (isValidExifDate(value)) {
      return { year: value.year, month: value.month, dateType: tag }
    }
  }

  const fromFilename = dateFromFilename(fileName)
  if (fromFilename) {
    return { ...fromFilename, dateType: 'Filename' }
  }

  // if neither metadata nor file name provide a date, we try to get the date from the html
  console.log('Metadata not found, trying to get date from html')
  const data = await page.request.get(page.url())
  const html = await data.text()

  const regex = /aria-label="(Photo|Video) - (Landscape|Portrait|Square) - ([A-Za-z]{3} \d{1,2}, \d{4}, \d{1,2}:\d{2}:\d{2} [APM]{2})"/
  const match = regex.exec(html)

  if (match) {
    const dateString = match[3].replace(/\u202F/g, ' ') // Remove U+202F character
    const date = new Date(dateString)
    if (date.toString() !== 'Invalid Date') {
      return { year: date.getFullYear(), month: date.getMonth() + 1, dateType: 'HTML' }
    }
  }

  return { year: 1970, month: 1, dateType: 'default' }
}

(async () => {
  const startLink = await getProgress()
  console.log('Starting from:', new URL(startLink).href)

  if (deleteAfterDownload) {
    // fail before opening the browser if the registry is corrupt (it is never overwritten)
    const pending = await loadRegistry(pendingDeletionFile)
    console.log(`Delete after download enabled: ${pending.length} item(s) already pending deletion`)
  }

  // with --delete-after-download, every verified download is recorded as pending deletion
  const recordPending = async (result) => {
    if (deleteAfterDownload && result) await upsertPending(pendingDeletionFile, result)
  }

  const browser = await chromium.launchPersistentContext(path.resolve(userDataDir), {
    headless,
    channel: 'chromium',
    acceptDownloads: true,
    args: [
      '--disable-features=IsolateOrigins,site-per-process',
      '--disable-blink-features=AutomationControlled', 
      '--no-sandbox',         // May help in some environments
      '--disable-infobars',    // Prevent infobars
      '--disable-extensions',   // Disable extensions
      '--start-maximized',      // Start maximized
      '--window-size=1280,720'  // Set a specific window size
    ],
    userAgent: userAgent.toString(),
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  })

  const page = await browser.newPage()

  await page.goto('https://photos.google.com')

  const latestPhoto = await getLatestPhoto(page)
  console.log('Latest Photo:', latestPhoto)
  console.log('-------------------------------------')

  await page.goto(clean(startLink))

  /*
    We download the first (Oldest) photo and overwrite it if it already exists. Otherwise running first time, it will skip the first photo.
  */
  await recordPending(await downloadPhoto(page, true))

  while (true) {
    const currentUrl = await page.url()

    if (clean(currentUrl) === clean(latestPhoto)) {
      console.log('-------------------------------------')
      console.log('Reached the latest photo, exiting...')
      break
    }

    /*
      We click on the left side of arrow in the html. This will take us to the previous photo.
      Note: I have tried both left arrow press and clicking directly the left side of arrow using playwright click method.
      However, both of them are not working. So, I have injected the click method in the html.
    */
    await page.evaluate(() => document.getElementsByClassName('SxgK2b OQEhnd')[0].click())

    // we wait until new photo is loaded
    await page.waitForURL((url) => {
      return url.host === 'photos.google.com' && url.href !== currentUrl
    },
      {
        timeout: timeoutValue,
      })

    await recordPending(await downloadPhoto(page))
    await saveProgress(page)
  }

  // only reached after "Reached the latest photo": any error or timeout above ends the run without deleting
  if (deleteAfterDownload) {
    await runDeletionPhase(page)
  }

  await browser.close()
  await exiftool.end()
})()

/*
  Downloads the photo/video currently open in the viewer and moves it to download/<year>/<month>/.
  Returns { url, localPath, size } when the saved file is verified (exists, size > 0, same size as
  the temporary file the browser downloaded), or null when the download was skipped or not verified.
*/
const downloadPhoto = async (page, overwrite = false) => {
  const url = clean(page.url())
  const downloadPromise = page.waitForEvent('download', {
    timeout: timeoutValue
  })

  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyD')

  let download
  try {
    download = await downloadPromise
  } catch (error) {
    console.log('There was an error while downloading the photo, Skipping...', page.url())
    return null
  }

  const temp = await download.path()
  const fileName = await download.suggestedFilename()
  const { size: tempSize } = await fsP.stat(temp)

  const metadata = await exiftool.read(temp)

  const date = await getMonthAndYear(metadata, page, fileName)
  const year = date.year
  const month = date.month
  let localPath
  try {
    localPath = validatePath(`${downloadPath}/${year}/${month}/${fileName}`)

    await moveFile(temp, localPath, { overwrite })
    console.log('Download Complete:', `${year}/${month}/${fileName} (${date.dateType})`)
  } catch (error) {
    // fallback: randomized name in the same folder, truncated if too long (e.g. ENAMETOOLONG)
    const randomNumber = Math.floor(Math.random() * 1000000)
    localPath = buildFallbackPath(`${downloadPath}/${year}/${month}`, fileName, randomNumber)
    try {
      await moveFile(temp, localPath)
      console.log('Download Complete:', `${localPath} (${date.dateType})`)
    } catch (fallbackError) {
      console.warn(`WARNING: could not save ${url} (${localPath}): ${fallbackError.message}`)
      return null
    }
  }

  const check = await verifyDownload(localPath, tempSize)
  if (!check.ok) {
    console.warn(`WARNING: download not verified for ${url} (${localPath}): ${check.reason}`)
    return null
  }
  return { url, localPath, size: tempSize }
}

/*
  This function exists to avoid accidental file overwrites. 
  It checks if the path exists and if it does, we append a number- eg: _1 and set that as the new path
  while the new path exists, we increment the number
  when the path doesnt exist, we return the new path string.
*/
function validatePath(pathString) {
  let newPath = pathString;
  let counter = 1;

  while (fs.existsSync(newPath)) {
    const extensionIndex = newPath.lastIndexOf(".");
    const newPathWithoutExt = extensionIndex === -1 ? newPath : newPath.slice(0, extensionIndex);
    const extension = extensionIndex === -1 ? "" : newPath.slice(extensionIndex);
    newPath = `${newPathWithoutExt}_${counter}${extension}`;
    counter++;
  }

  return newPath;
}

/*
  Google Photos UI details used to move an item to the trash. They are not a stable API:
  if Google changes them, trashing fails (items stay pending), it never deletes the wrong item.
  - '#' opens the trash confirmation dialog (role=dialog) in the photo viewer.
  - The confirm button is matched by its exact label (English and Italian UI) and only inside
    that dialog: the viewer toolbar has a trash button with the same label behind the dialog.
  - Any other dialog (e.g. Google's one-time "now you have 30 days to restore items" notice, or a
    permanent deletion prompt) is never confirmed: it is closed with Escape and the attempt fails.
*/
const trashShortcut = '#'
const trashButtonLabel = /^\s*(move to trash|sposta nel cestino)\s*$/i
// how long to wait for the confirmation dialog and its button
const trashDialogTimeout = 30000

/*
  Moves the item at the given (cleaned) Google Photos URL to the trash.
  Resolves only when the trash is confirmed (dialog closed and viewer moved away from the item);
  throws on any failure or timeout.
*/
const moveToTrash = async (page, url) => {
  // downloadPhoto leaves Shift pressed: release it so it does not alter the key press or the click
  await page.keyboard.up('Shift')

  await page.goto(url)
  if (clean(page.url()) !== url) {
    throw new Error(`the item page was redirected to ${page.url()}`)
  }
  // give the viewer time to load before using its keyboard shortcut
  await sleep(2000)

  await page.keyboard.press(trashShortcut)
  const dialog = page.getByRole('dialog')
  try {
    await dialog.first().waitFor({ state: 'visible', timeout: trashDialogTimeout })
  } catch (error) {
    throw new Error('the trash confirmation dialog did not open')
  }

  const confirmButton = dialog.getByRole('button', { name: trashButtonLabel })
  try {
    await confirmButton.waitFor({ state: 'visible', timeout: 5000 })
  } catch (error) {
    const text = (await dialog.first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200)
    await page.keyboard.press('Escape')
    throw new Error(`unexpected dialog instead of the trash confirmation, closed without confirming: "${text}"`)
  }
  await confirmButton.click({ timeout: trashDialogTimeout })

  await confirmButton.waitFor({ state: 'hidden', timeout: timeoutValue })
  await page.waitForURL((current) => clean(current.href) !== url, { timeout: timeoutValue })
}

/*
  Moves every item in the pending-deletion registry (from this run and earlier ones) to the trash.
  Each item is trashed only if its local copy still exists with the recorded size. Trashed items
  are logged and removed from the registry; skipped or failed items stay pending for the next run.
*/
const runDeletionPhase = async (page) => {
  const entries = await loadRegistry(pendingDeletionFile)
  console.log('-------------------------------------')
  console.log(`Moving ${entries.length} item(s) to the Google Photos trash...`)

  let trashed = 0
  let skipped = 0
  let failed = 0
  for (const entry of entries) {
    const check = await verifyDownload(entry.localPath, entry.size)
    if (!check.ok) {
      console.warn(`WARNING: not moving ${entry.url} to trash, local copy ${entry.localPath}: ${check.reason}`)
      skipped++
      continue
    }

    try {
      await moveToTrash(page, entry.url)
    } catch (error) {
      console.warn(`WARNING: could not move ${entry.url} to trash, will retry on the next run: ${error.message}`)
      failed++
      continue
    }

    // log first: a crash in between leaves the item logged and still pending, never trashed and unlogged
    await appendDeletionLog(deletionLogFile, { url: entry.url, localPath: entry.localPath, size: entry.size })
    await removePending(pendingDeletionFile, entry.url)
    console.log('Moved to trash:', entry.url, `(${entry.localPath})`)
    trashed++
  }

  console.log(`Deletion summary: ${trashed} moved to trash, ${skipped} skipped, ${failed} failed`)
  if (skipped + failed > 0) {
    console.log(`${skipped + failed} item(s) remain in ${pendingDeletionFile} and will be retried on the next run with --delete-after-download`)
  }
  if (trashed > 0) {
    console.log('Before the next run, set .lastdone to the oldest photo still in the library')
  }
}

/*
  This function is used to get the latest photo in the library. Once Page is loaded,
  We press right click, It will select the latest photo in the grid. And then
  we get the active element, which is the latest photo.
*/
const getLatestPhoto = async (page) => {
  await page.keyboard.press('ArrowRight')
  await sleep(500)
  return await page.evaluate(() => document.activeElement.toString())
}

// remove /u/0/
const clean = (link) => {
  return link.replace(/\/u\/\d+\//, '/')
}
