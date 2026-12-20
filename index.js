import { chromium } from 'playwright-extra'
import stealth from 'puppeteer-extra-plugin-stealth'
import path from 'path'
import { createHash } from 'node:crypto'
import { moveFile } from 'move-file'
import fsP from 'node:fs/promises'
import fs from 'node:fs'
import { exiftool } from 'exiftool-vendored'
import ua from 'user-agents'
import { dateFromFilename, isValidExifDate } from './mediaDate.js'
import { parseArgs, verifyDownload, buildFallbackPath, loadRegistry, upsertPending, removePending, appendDeletionLog, splitByRecheck, photoIdFromLink, compareSelection, assertTileMatches, parseSelectionCount, isPhotoId, idsInMarkup, isGroupMenuText, checkStartPhoto, parseThumbnails, isStripOf, grownSequenceEntry, planCompletion, completedSequenceEntry, recheckSequence, checkSequenceTrash, parseGroupCount, applySequenceMarks, cleanUrl as clean } from './deletion.js'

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

const getProgress = async () => checkStartPhoto(deletionLogFile, await fsP.readFile('.lastdone', 'utf-8'))

const saveProgress = async (currentUrl) => {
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

  const sequences = { found: 0, photos: 0, incomplete: [] }

  // with --delete-after-download, every verified download is recorded as pending deletion; a sequence is one
  // entry, written only when all its photos have been visited
  const recordItem = async (item) => {
    if (item.sequence) {
      sequences.found++
      sequences.photos += item.entry.sequence.photos.length
      if (!item.entry.sequence.complete) sequences.incomplete.push(item.entry.url)
    }
    if (deleteAfterDownload && item.entry) await upsertPending(pendingDeletionFile, item.entry)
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

  try {
    const page = await browser.newPage()

    await page.goto('https://photos.google.com')

    const latestPhoto = await getLatestPhoto(page)
    console.log('Latest Photo:', latestPhoto)
    console.log('-------------------------------------')

    await page.goto(clean(startLink))

    const latestId = photoIdFromLink(latestPhoto)

    /*
      We download the first (Oldest) photo and overwrite it if it already exists. Otherwise running first time, it will skip the first photo.
    */
    let item = await visitItem(page, true)
    await recordItem(item)

    while (true) {
      const currentUrl = await page.url()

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
        await page.waitForURL((url) => {
          return url.host === 'photos.google.com' && url.href !== currentUrl
        },
          {
            timeout: timeoutValue,
          })
      }

      const openedWith = page.url()
      item = await visitItem(page)
      await recordItem(item)
      await saveProgress(openedWith)
    }

    console.log(`Sequences: ${sequences.found} found, ${sequences.photos} photo(s) downloaded, ${sequences.incomplete.length} incomplete`)
    for (const url of sequences.incomplete) console.log('Incomplete sequence:', url)

    // only reached after "Reached the latest photo": any error or timeout above ends the run without deleting
    if (deleteAfterDownload) {
      await runDeletionPhase(page)
    }


  } finally {
    await browser.close().catch(() => {})
    await exiftool.end()
  }
})()

/*
  Sequences of similar photos (bursts and "similar photos" stacks). The viewer shows a strip of thumbnails, each a
  button whose label carries "(i/N" and whose jslog attribute carries the photo id. Hidden views stay in the DOM,
  so only the thumbnails on screen count.
*/
const thumbnailSelector = '[role="button"][jslog][aria-label*="/"]'
const previousArrowSelector = '.SxgK2b.OQEhnd'
// The strip appears a moment after the photo (0.4-0.8 s measured), while Shift+D can finish in less than 0.2 s:
// an item is taken as a single photo only when this long has passed since it was opened.
const stripSettleMs = 1500
// how long to wait for the arrow to leave a sequence before trying the next way: the arrow of the cover changes the
// URL at once, on any other photo it does nothing
const leaveTimeout = 15000
const photoUrl = (id) => `https://photos.google.com/photo/${id}`

// The strip of the sequence of the photo with the given id, or null when the photo on screen has none.
const readStrip = async (page, currentId) => {
  const elements = await page.evaluate((selector) => [...document.querySelectorAll(selector)]
    .filter(el => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden')
    .map(el => ({ label: el.getAttribute('aria-label'), jslog: el.getAttribute('jslog') })), thumbnailSelector)
  const strip = parseThumbnails(elements)
  return isStripOf(strip, currentId) ? strip : null
}

// Opens a photo by its URL and waits for the strip of its sequence, so the viewer is ready for Shift+D.
const openSequencePhoto = async (page, id) => {
  // downloadPhoto leaves Shift pressed
  await page.keyboard.up('Shift')
  await page.goto(photoUrl(id))
  const deadline = Date.now() + trashDialogTimeout
  while (!(await readStrip(page, id))) {
    if (Date.now() > deadline) throw new Error(`photo ${id} did not open with its sequence (at ${page.url()})`)
    await sleep(250)
  }
}

/*
  Downloads the photos of a sequence listed in ids, opening each one. opened is the verified download (or null)
  of a photo already downloaded, not in ids: it is logged in its position. Returns the verified downloads.
*/
const downloadSequencePhotos = async (page, strip, ids, opened) => {
  const photos = []
  for (const [index, id] of strip.ids.entries()) {
    const wanted = ids.includes(id)
    if (!wanted && opened === undefined) continue
    console.log(`Sequence: photo ${index + 1} of ${strip.total ?? '?'}`)
    if (!wanted) {
      if (opened) photos.push(opened)
      continue
    }
    try {
      await openSequencePhoto(page, id)
      const result = await downloadPhoto(page)
      // the file is attributed to this photo only if the viewer is still on it
      if (photoIdFromLink(page.url()) !== id) throw new Error(`the viewer moved to ${page.url()}`)
      if (result) photos.push(result)
      else console.warn(`WARNING: photo ${index + 1} of the sequence was not downloaded: ${photoUrl(id)}`)
    } catch (error) {
      console.warn(`WARNING: photo ${index + 1} of the sequence was not downloaded: ${photoUrl(id)} (${error.message})`)
    }
  }
  return photos
}

/*
  Downloads the item open in the viewer: a single photo, or every photo of its sequence. Returns:
  - sequence: whether it is a sequence
  - ids: the photo ids of the item
  - exits: for a sequence, the URLs to leave it from, best first (see leaveSequence)
  - entry: what to record as pending deletion (null for a single item that was not downloaded)
*/
const visitItem = async (page, overwrite = false) => {
  const openedAt = Date.now()
  const url = clean(page.url())
  const openedId = photoIdFromLink(url)
  // the current photo first: its download counts towards the time the strip needs to appear
  const first = await downloadPhoto(page, overwrite)
  let strip = await readStrip(page, openedId)
  while ((!strip || strip.ids.length !== strip.total) && Date.now() - openedAt < stripSettleMs) {
    await sleep(100)
    strip = await readStrip(page, openedId)
  }
  if (!strip) return { sequence: false, ids: [openedId], entry: first }

  const total = strip.total
  const readInFull = total !== null && strip.ids.length === total
  if (!readInFull) {
    console.warn(`WARNING: the sequence at ${strip.cover ? photoUrl(strip.cover) : url} could not be read in full (${strip.ids.length} of ${total ?? 'an unknown number of'} photos)`)
  }
  const cover = strip.cover ?? await findCover(page, openedId)
  // a cover found by clicking is reachable, so it is downloaded even though the strip does not give its id
  const reachable = cover && !strip.ids.includes(cover) ? { total, ids: [cover, ...strip.ids] } : strip
  const others = reachable.ids.filter(id => id !== openedId)
  const photos = await downloadSequencePhotos(page, reachable, others, first)
  // the opened photo may be the one whose id cannot be read from the strip
  if (first && !reachable.ids.includes(openedId)) photos.push(first)

  const ids = [...new Set([openedId, ...strip.ids, ...(cover ? [cover] : [])])]
  const exits = [...new Set([...(cover ? [photoUrl(cover)] : []), url])]
  return { sequence: true, ids, exits, entry: completedSequenceEntry(url, strip, photos) }
}

// The cover id when the strip does not give it: click the first thumbnail and read the URL. Null if that fails.
const findCover = async (page, openedId) => {
  try {
    await page.keyboard.up('Shift')
    await page.goto(photoUrl(openedId))
    // the cover is the labelled thumbnail, which is not always the first one
    const coverSelector = ['copertina', 'principale', 'cover'].map(word => `${thumbnailSelector}[aria-label*="${word}" i]:visible`).join(', ')
    await page.locator(coverSelector).first().click({ timeout: trashDialogTimeout })
    await sleep(1500)
    return photoIdFromLink(page.url())
  } catch (error) {
    console.warn(`WARNING: the cover of the sequence could not be found: ${error.message}`)
    return null
  }
}

/*
  Moves from a sequence to the next item of the gallery. The arrows work only on the cover, so each exit is opened
  and its arrow tried until the viewer leaves the sequence. Throws when none does.
*/
const leaveSequence = async (page, item) => {
  for (const exit of item.exits) {
    try {
      await page.keyboard.up('Shift')
      await page.goto(exit)
      await page.waitForSelector(previousArrowSelector, { state: 'attached', timeout: trashDialogTimeout })
      await sleep(1000)
      await clickPreviousArrow(page)
      await page.waitForURL((url) => url.host === 'photos.google.com' && !item.ids.includes(photoIdFromLink(url.href)),
        { timeout: leaveTimeout, waitUntil: 'commit' })
      return
    } catch (error) {
      console.warn(`WARNING: could not leave the sequence from ${exit}: ${error.message}`)
    }
  }
  throw new Error(`could not move past the sequence at ${item.exits[0]}: set .lastdone to a photo newer than it`)
}

/*
  We click on the left side of arrow in the html. This will take us to the previous photo.
  Note: I have tried both left arrow press and clicking directly the left side of arrow using playwright click method.
  However, both of them are not working. So, I have injected the click method in the html.
*/
const clickPreviousArrow = (page) => page.evaluate(() => document.getElementsByClassName('SxgK2b OQEhnd')[0].click())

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
  Grid selection (the Google Photos grid, not the viewer). Each tile is a div.rtIMgb holding a link
  to ./photo/<id> and a checkbox (role=checkbox, aria-checked="true" when selected) in its top-left corner.
  The grid is virtualized: only tiles near the viewport are in the DOM, so it is scrolled in small chunks.
*/
const tileSelector = 'div.rtIMgb'
// A tile that stands for a sequence is marked by this class, and by its label ("... - 10 foto in sequenza").
// The English label is not verified. Either sign is enough: a wrong mark only leaves an item pending.
const sequenceTileClass = 'e37Orb'
const sequenceTileLabel = /\d+\s+(foto in sequenza|photos in (a )?sequence)/i
const tileCheckboxSelector = '[role="checkbox"]'
const scrollChunk = 400
// safety cap only: passes normally end when the grid stops changing (see findTile and scanGrid)
const maxScrollSteps = 5000
// Before a scan decides that the grid has ended (the visible tiles did not change for three chunks), it waits this
// long, scrolls once more and reads again: a grid that is still loading is not the end of the grid.
const gridSettleMs = 3000
const gridEnded = async (page, visible) => {
  await sleep(gridSettleMs)
  await scrollGrid(page, scrollChunk)
  return (await readVisibleTiles(page)).map(t => t.id).join(',') === visible
}
const maxCorrections = 2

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
    const text = await page.evaluate(() => document.body.innerText || '').catch(() => '')
    if (isGroupMenuText(text)) {
      await page.keyboard.press('Escape')
      const error = new Error('the photo belongs to a burst or group: the trash key opens a group menu, not the confirmation, so it cannot be trashed one at a time')
      error.inSequence = true
      throw error
    }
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

// The photo grid, not the viewer: the deletion phase runs right after the last download, on the viewer page.
const openGrid = async (page) => {
  await page.goto('https://photos.google.com/')
  await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout })
}

// Scrolls the grid to its top (the newest photos). Stops when the visible tiles stop changing.
const scrollToTop = async (page) => {
  await moveMouseToGrid(page)
  let previous = null
  let unchanged = 0
  for (let step = 0; step < maxScrollSteps && unchanged < 2; step++) {
    const visible = (await readVisibleTiles(page)).map(t => t.id).join(',')
    unchanged = visible === previous ? unchanged + 1 : 0
    previous = visible
    await page.mouse.wheel(0, -4000)
    await sleep(200)
  }
}

// Moves the grid tile of the given photo id into the viewport. If it is not already on screen, the grid
// is scrolled to the top and then down in chunks, until the tile is in view or the end of the grid is reached.
// Returns its locator, or null when the tile is not in the grid.
const findTile = async (page, id) => {
  // the id goes into a CSS selector: a malformed id is reported as such, not as a missing tile
  if (!isPhotoId(id)) throw new Error(`invalid photo id: ${id}`)
  const tile = page.locator(`${tileSelector}:has(a[href$="/photo/${id}"])`).first()
  // no tiles at all means this is not the grid: do not scroll for minutes
  if (await page.locator(tileSelector).count() === 0) return null
  if (await tile.count() > 0 && await isInViewport(page, tile)) return tile
  await scrollToTop(page)
  let previous = null
  let unchanged = 0
  let step = 0
  for (; step < maxScrollSteps && unchanged < 3; step++) {
    if (await tile.count() > 0 && await isInViewport(page, tile)) return tile
    const visible = (await readVisibleTiles(page)).map(t => t.id).join(',')
    unchanged = visible === previous ? unchanged + 1 : 0
    previous = visible
    if (unchanged >= 3) {
      if (await gridEnded(page, visible)) break
      unchanged = 0
      previous = null
    }
    await scrollGrid(page, scrollChunk)
  }
  console.warn(`WARNING: tile ${id} not found: stopped after ${step} scroll step(s) (${unchanged >= 3 ? 'the visible tiles stopped changing' : 'scroll limit reached'})`)
  return null
}

const moveMouseToGrid = async (page) => {
  const size = page.viewportSize()
  await page.mouse.move(size.width / 2, size.height / 2)
}

const scrollGrid = async (page, deltaY) => {
  await page.mouse.wheel(0, deltaY)
  await sleep(400)
}

const isInViewport = async (page, locator) => {
  const box = await locator.boundingBox()
  if (!box) return false
  const size = page.viewportSize()
  return box.y >= 0 && box.y + box.height <= size.height
}

// Reads the tiles currently rendered: { id, state, marked } with state 'selected', 'unselected' or 'unknown'
// (no checkbox). id is null when the tile link has no photo id. marked is true for a sequence tile.
const readVisibleTiles = (page) => page.evaluate(({ selector, markClass, label }) => [...document.querySelectorAll(selector)].map(tile => {
  const link = tile.querySelector('a[href*="/photo/"]')
  const match = link ? /\/photo\/([^/?#\s]+)/.exec(link.getAttribute('href')) : null
  const checkbox = tile.querySelector('[role="checkbox"]')
  let state = 'unknown'
  if (checkbox) state = checkbox.getAttribute('aria-checked') === 'true' ? 'selected' : 'unselected'
  const marked = tile.classList.contains(markClass) || new RegExp(label, 'i').test(link?.getAttribute('aria-label') ?? '')
  return { id: match ? match[1] : null, state, marked }
}), { selector: tileSelector, markClass: sequenceTileClass, label: sequenceTileLabel.source })

// Walks the whole grid from the top, in chunks, and calls visit(tiles) for each chunk. It stops at the end
// of the grid (the visible tiles stop changing for several chunks). Throws if the grid cannot be read to its
// end within the scan limit: a partial read must never be taken as the whole selection.
const scanGrid = async (page, visit) => {
  await moveMouseToGrid(page)
  await scrollToTop(page)
  let previous = null
  let unchanged = 0
  for (let step = 0; ; step++) {
    if (step >= maxScrollSteps) throw new Error('the grid could not be read to its end (scan limit reached)')
    const tiles = await readVisibleTiles(page)
    visit(tiles)
    const visible = tiles.map(t => t.id).join(',')
    unchanged = visible === previous ? unchanged + 1 : 0
    previous = visible
    if (unchanged >= 3) {
      if (await gridEnded(page, visible)) return
      unchanged = 0
      previous = null
    }
    await scrollGrid(page, scrollChunk)
  }
}

// Reads the whole grid: the ids of all the selected tiles, of all the tiles and of the tiles marked as a
// sequence. A tile whose id or selected state cannot be read is reported as a single null entry in selected,
// so the comparison fails instead of ignoring it.
const readGrid = async (page) => {
  const selected = new Set()
  const gridIds = new Set()
  const markedIds = new Set()
  let unreadable = false
  await scanGrid(page, tiles => {
    for (const tile of tiles) {
      if (tile.id !== null) {
        gridIds.add(tile.id)
        if (tile.marked) markedIds.add(tile.id)
      }
      if (tile.state === 'unselected') continue
      if (tile.state === 'unknown' || tile.id === null) unreadable = true
      else selected.add(tile.id)
    }
  })
  return { selected: unreadable ? [...selected, null] : [...selected], gridIds: [...gridIds], markedIds: [...markedIds] }
}

// A registry tile that is not in the grid. Flagged, because no per-tile selection can then reach a match.
const tileNotFound = (id) => {
  const error = new Error(`tile ${id} not found in the grid`)
  error.tileNotFound = true
  return error
}

// Clicks the checkbox of the tile with the given id, which toggles its selection.
const toggleTile = async (page, id) => {
  const tile = await findTile(page, id)
  if (!tile) throw tileNotFound(id)
  await tile.locator(tileCheckboxSelector).click()
}

// Number of selected items shown in the top bar ("1 elemento selezionato", "N elementi selezionati", "N selected"):
// 0 when the bar mentions no selection (the normal empty state), null when it mentions one without a count.
// The count includes tiles off screen, so 0 means the whole grid has no selection.
// Only the text of the top bar counts: a selection word elsewhere on the page must not change the result.
const topBarText = (page) => page.evaluate(() => {
  const parts = []
  for (const el of document.querySelectorAll('body *')) {
    if (el.children.length) continue
    const text = (el.textContent || '').trim()
    if (!text) continue
    const box = el.getBoundingClientRect()
    if (box.height > 0 && box.top >= 0 && box.bottom <= 80) parts.push(text)
  }
  return parts.join(' ')
})
const selectionCount = async (page) => parseSelectionCount(await topBarText(page))

// Escape deselects every tile in the grid. When the top bar shows a selection, the whole grid is read
// to check it is gone, since tiles off screen could still be selected.
const clearSelection = async (page) => {
  await page.keyboard.press('Escape')
  await sleep(1000)
  if (await selectionCount(page) === 0) return
  if ((await readGrid(page)).selected.length > 0) throw new Error('the selection could not be cleared')
}

// Selects the registry range: a click on the first tile, then a Shift+click on the last one.
const selectRange = async (page, firstId, lastId) => {
  const first = await findTile(page, firstId)
  if (!first) throw tileNotFound(firstId)
  await first.locator(tileCheckboxSelector).click()
  // a range of one item is the first tile alone: a Shift+click on the same tile would deselect it
  if (lastId === firstId) return
  const last = await findTile(page, lastId)
  if (!last) throw tileNotFound(lastId)
  await last.locator(tileCheckboxSelector).click({ modifiers: ['Shift'] })
}

// The marks of the grid cannot be trusted: no block trash of any kind.
const unreliableMarks = () => {
  const error = new Error('a sequence of the registry is in the grid without its sequence mark: the marks cannot be trusted')
  error.unreliableMarks = true
  return error
}

/*
  Reads the grid and applies the sequence marks to the block: the single items whose tile is marked are moved
  from block.toSelect to block.marked. Returns the ids of the selected tiles.
*/
const readMarkedSelection = async (page, block) => {
  const grid = await readGrid(page)
  const result = applySequenceMarks(block.toSelect, block.sequences, grid.gridIds, grid.markedIds)
  block.toSelect = result.toSelect
  block.marked.push(...result.marked)
  if (result.unreliable) throw unreliableMarks()
  return grid.selected
}

const blockIds = (block) => block.toSelect.map(entry => photoIdFromLink(entry.url))

// Per-tile strategy: clear the selection, then select each registry tile after checking its link id.
// Each click is checked on its own tile (aria-checked), since the selection is only these tiles.
const selectTilesIndividually = async (page, block) => {
  await clearSelection(page)
  for (const entry of block.toSelect) {
    const id = photoIdFromLink(entry.url)
    const tile = await findTile(page, id)
    if (!tile) throw new Error(`registry tile ${id} not found in the grid`)
    assertTileMatches(await tile.locator('a[href*="/photo/"]').first().getAttribute('href'), entry.url)
    const element = await tile.elementHandle()
    if (!element) throw new Error(`tile ${id} disappeared before the click`)
    const checkbox = tile.locator(tileCheckboxSelector)
    await checkbox.click()
    // the grid reuses tile elements while scrolling: the element clicked must still show this photo
    assertTileMatches(await element.evaluate(el => el.querySelector('a[href*="/photo/"]')?.getAttribute('href') ?? null), entry.url)
    // the grid updates the checkbox state a moment after the click: wait for it instead of reading it once
    await checkbox.evaluate(el => new Promise(resolve => {
      const done = () => el.getAttribute('aria-checked') === 'true'
      if (done()) return resolve(true)
      const timer = setInterval(() => { if (done()) { clearInterval(timer); resolve(true) } }, 100)
      setTimeout(() => { clearInterval(timer); resolve(done()) }, 3000)
    })).then(selected => { if (!selected) throw new Error(`tile ${id} was not selected`) })
  }
  // the whole selection must equal the registry by id before any trash action (as for the range)
  let selectedIds = await readMarkedSelection(page, block)
  let comparison = compareSelection(selectedIds, blockIds(block))
  if (comparison.toDeselect.length > 0 && comparison.toSelect.length === 0) {
    // tiles just found to be sequences: take them out of the selection and read it again
    for (const id of comparison.toDeselect) await toggleTile(page, id)
    selectedIds = await readMarkedSelection(page, block)
    comparison = compareSelection(selectedIds, blockIds(block))
  }
  if (comparison.result !== 'match') throw new Error(`the selection does not match the registry (to deselect: ${comparison.toDeselect.length}, to select: ${comparison.toSelect.length})`)
}

// Builds the selection of the block: range first, corrected by id, then per tile. The items found to be
// sequences leave block.toSelect. Returns true only when the selected ids equal the ids left in the block.
const buildSelection = async (page, block) => {
  try {
    await openGrid(page)
  } catch (error) {
    console.warn(`WARNING: could not open the photo grid, items are trashed one at a time: ${error.message}`)
    return false
  }
  try {
    // tiles selected before this block are not in the registry: clear them first
    await clearSelection(page)
    const ids = blockIds(block)
    await selectRange(page, ids[0], ids[ids.length - 1])
    for (let pass = 0; pass <= maxCorrections; pass++) {
      // the whole selection is compared with the registry, not only the tiles between the two ends
      const selectedIds = await readMarkedSelection(page, block)
      const comparison = compareSelection(selectedIds, blockIds(block))
      if (comparison.result === 'match') return true
      // an unreadable tile cannot be checked by id: the whole block goes to the per-item fallback
      if (selectedIds.includes(null)) {
        console.warn('WARNING: a selected tile cannot be read, items are trashed one at a time')
        return false
      }
      if (pass === maxCorrections) break
      for (const id of comparison.toDeselect) await toggleTile(page, id)
      for (const id of comparison.toSelect) await toggleTile(page, id)
    }
    console.warn('WARNING: the range selection does not match the registry, selecting one tile at a time')
  } catch (error) {
    if (error.unreliableMarks) {
      console.warn(`WARNING: ${error.message}, items are trashed one at a time`)
      return false
    }
    if (error.tileNotFound) {
      // the per-tile strategy would need the same tile, so it cannot reach a match: go straight to one at a time
      console.warn(`WARNING: ${error.message}, the selection cannot match the registry, items are trashed one at a time`)
      return false
    }
    console.warn(`WARNING: range selection failed, selecting one tile at a time: ${error.message}`)
  }
  try {
    await selectTilesIndividually(page, block)
    console.log(`Selected ${block.toSelect.length} tile(s) one at a time, checked by id`)
    return true
  } catch (error) {
    console.warn(`WARNING: per-tile selection failed: ${error.message}`)
    return false
  }
}

/*
  Presses the trash shortcut once with the selection present and confirms the dialog.
  Throws without confirming when the dialog is not the trash confirmation. A throw with
  error.afterConfirm set means the confirm click was made, so the outcome must be checked per item.
*/
const trashSelection = async (page) => {
  await page.keyboard.press(trashShortcut)
  const dialog = page.getByRole('dialog')
  try {
    await dialog.first().waitFor({ state: 'visible', timeout: trashDialogTimeout })
  } catch (error) {
    const text = await page.evaluate(() => document.body.innerText || '').catch(() => '')
    if (isGroupMenuText(text)) {
      await page.keyboard.press('Escape')
      throw new Error('the selection includes a photo of a burst or group: the trash key opens a group menu, not the confirmation')
    }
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
  // from the click on, the outcome is unclear: any failure is checked per item (afterConfirm)
  try {
    await confirmButton.click({ timeout: trashDialogTimeout })
    await confirmButton.waitFor({ state: 'hidden', timeout: timeoutValue })
    // Google Photos shows "Spostamento nel cestino in corso..." and keeps the selection in the top bar
    // until the move ends, so the count is read again until it drops to 0 (30 s at most)
    const deadline = Date.now() + 30000
    while ((await selectionCount(page)) !== 0 && Date.now() < deadline) await sleep(1000)
    // the top bar must show no selection (it counts the tiles off screen too)
    if ((await selectionCount(page)) !== 0) {
      const bar = await page.evaluate(() => (document.body.innerText || '').split('\n').filter(l => /selezion|selected/i.test(l)).slice(0, 3))
      throw new Error(`the selection was not cleared after the trash (top bar: ${JSON.stringify(bar)})`)
    }
  } catch (error) {
    const unclear = new Error(`no confirmation of the block trash: ${error.message}`)
    unclear.afterConfirm = true
    throw unclear
  }
}

// Ids of the items in the Google Photos trash, read from the tiles of the trash page while scrolling in chunks.
// The id is taken from the tile markup (the trash tiles do not expose it as a /photo/ link). A page with
// no tiles throws: an empty trash and a page that did not load look the same here, so the outcome is unknown.
const readTrashedIds = async (page, wantedIds) => {
  await page.goto('https://photos.google.com/trash')
  try {
    await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout })
  } catch (error) {
    throw new Error('the trash page shows no tiles (empty or not loaded)')
  }
  // the ids are looked for in the tile markup, so the id format does not matter: only the registry ids are counted.
  // the end is detected on the visible tiles (a hash of their markup), not on the ids found so far
  const ids = new Set()
  await moveMouseToGrid(page)
  await scrollToTop(page)
  let previous = null
  let unchanged = 0
  for (let step = 0; step < maxScrollSteps && unchanged < 3; step++) {
    const markup = await page.evaluate((selector) => [...document.querySelectorAll(selector)].map(tile => tile.outerHTML), tileSelector)
    for (const id of idsInMarkup(markup, wantedIds)) ids.add(id)
    const key = createHash('sha1').update(markup.join('')).digest('hex')
    unchanged = key === previous ? unchanged + 1 : 0
    previous = key
    if (unchanged >= 3) {
      // the trash tiles have no photo link, so the end is confirmed here by the markup after a pause and one more scroll
      await sleep(gridSettleMs)
      await scrollGrid(page, scrollChunk)
      const again = await page.evaluate((selector) => [...document.querySelectorAll(selector)].map(tile => tile.outerHTML), tileSelector)
      if (createHash('sha1').update(again.join('')).digest('hex') === key) break
      unchanged = 0
      previous = null
    }
    await scrollGrid(page, scrollChunk)
  }
  return ids
}

/*
  Trashes the single items in one grid selection. Returns:
  - confirmed: the urls confirmed as trashed (the other items go to the per-item fallback)
  - marked: the items whose tile is a sequence: they must not be trashed at all
*/
const trashBlock = async (page, singles, sequences) => {
  const block = { toSelect: [...singles], sequences, marked: [] }
  const outcome = (confirmed) => ({ confirmed: new Set(confirmed), marked: block.marked })
  if (singles.length === 0) return outcome([])
  // downloadPhoto leaves Shift pressed: release it so it does not alter the selection clicks
  await page.keyboard.up('Shift')
  const selected = await buildSelection(page, block)
  // every item was a sequence: nothing left to select
  if (block.toSelect.length === 0) return outcome([])
  if (!selected) {
    console.warn('WARNING: the selection could not be verified, no block trash; items are trashed one at a time')
    return outcome([])
  }
  const toSelect = block.toSelect
  try {
    await trashSelection(page)
    return outcome(toSelect.map(entry => entry.url))
  } catch (error) {
    console.warn(`WARNING: block trash failed: ${error.message}`)
    if (!error.afterConfirm) return outcome([])
    // the outcome is unclear: an item counts as trashed only if its id is in the trash page
    let inTrash
    try {
      inTrash = await readTrashedIds(page, toSelect.map(entry => photoIdFromLink(entry.url)).filter(Boolean))
    } catch (readError) {
      // not known which items are in the trash: nothing is counted as trashed, all go to the per-item path
      console.warn(`WARNING: trash page could not be read (${readError.message}), items are trashed one at a time`)
      return outcome([])
    }
    return outcome(toSelect.filter(entry => inTrash.has(photoIdFromLink(entry.url))).map(entry => entry.url))
  }
}

// Waits for the strip of the sequence that contains the photo on screen, until all its thumbnails are there.
const waitForStrip = async (page, id) => {
  const deadline = Date.now() + trashDialogTimeout
  let strip = await readStrip(page, id)
  while (!strip || strip.ids.length !== strip.total) {
    if (Date.now() > deadline) break
    await sleep(250)
    strip = await readStrip(page, id)
  }
  return strip
}

// One attempt to download the photos of an incomplete sequence entry that have no verified local copy.
const completeSequence = async (page, entry) => {
  await page.keyboard.up('Shift')
  await page.goto(entry.url)
  const strip = await waitForStrip(page, photoIdFromLink(entry.url))
  if (!strip) throw new Error('the sequence is not shown by its page')
  const { failures } = await recheckSequence(entry)
  // a photo whose file is gone is downloaded again
  const { kept, missing } = planCompletion(entry, strip, failures.map(failure => failure.url))
  console.log(`Completing the sequence ${entry.url}: ${missing.length} photo(s) to download`)
  const photos = [...kept, ...await downloadSequencePhotos(page, strip, missing)]
  const updated = completedSequenceEntry(entry.url, strip, photos)
  await upsertPending(pendingDeletionFile, updated)
  return updated.sequence.complete
}

const completeSequences = async (page) => {
  for (const entry of await loadRegistry(pendingDeletionFile)) {
    if (!entry.sequence || entry.sequence.complete) continue
    try {
      if (await completeSequence(page, entry)) continue
      console.warn(`WARNING: the sequence ${entry.url} is still incomplete: it stays on Google Photos`)
    } catch (error) {
      console.warn(`WARNING: the sequence ${entry.url} could not be completed, it stays on Google Photos: ${error.message}`)
    }
  }
}

/*
  Trashes one complete sequence from the viewer. Choosing "all N photos" in the group menu trashes at once,
  with no further dialog, so every check comes before that click: the ids shown must be the verified ones and N
  must be their number. Throws when the sequence is not confirmed as trashed.
*/
const groupMenuItem = /^\s*(tutte le \d+ foto|all \d+ photos)\s*$/i
const sequenceTrashTimeout = 60000

const trashSequence = async (page, entry) => {
  const ids = entry.sequence.photos.map(photo => photoIdFromLink(photo.url))
  await page.keyboard.up('Shift')
  await page.goto(entry.url)
  const strip = await waitForStrip(page, photoIdFromLink(entry.url))
  if (!strip) throw new Error('the sequence is not shown by its page')
  // an unreadable thumbnail counts as a photo with an unknown id
  const shownIds = [...strip.ids, ...Array(Math.max(0, (strip.total ?? 0) - strip.ids.length)).fill(null)]

  await page.keyboard.press(trashShortcut)
  const item = page.getByRole('menuitem', { name: groupMenuItem })
  try {
    await item.first().waitFor({ state: 'visible', timeout: trashDialogTimeout })
  } catch (error) {
    await page.keyboard.press('Escape')
    throw new Error('the trash key did not open the group menu')
  }
  const verdict = checkSequenceTrash(entry, shownIds, parseGroupCount(await item.first().innerText()))
  if (!verdict.ok) {
    await page.keyboard.press('Escape')
    // the sequence grew: the entry becomes incomplete, so the next attempt downloads the new photos
    const grown = grownSequenceEntry(entry, verdict.added, strip.total)
    if (grown) await upsertPending(pendingDeletionFile, grown)
    throw new Error(verdict.reason)
  }

  // the click trashes at once: any failure from here on leaves the outcome unclear
  try {
    await item.first().click({ timeout: trashDialogTimeout })
    await page.waitForURL((current) => !ids.includes(photoIdFromLink(current.href)), { timeout: sequenceTrashTimeout })
  } catch (error) {
    // a dialog is never expected here, and never confirmed
    if (await page.getByRole('dialog').first().isVisible().catch(() => false)) await page.keyboard.press('Escape')
    throw new Error(`no confirmation of the sequence trash: ${error.message}`)
  }
}

/*
  Moves every item in the pending-deletion registry (from this run and earlier ones) to the trash.
  Incomplete sequences are completed first, with one attempt. Each item is trashed only if its local copy (every
  copy, for a sequence) still exists with the recorded size. The single items are trashed as one grid selection
  when it matches the registry by id; items not confirmed that way are trashed one at a time. Complete sequences
  are then trashed one at a time. Trashed items are logged and removed from the registry; the others stay pending.
*/
const runDeletionPhase = async (page) => {
  console.log('-------------------------------------')
  await completeSequences(page)

  const entries = await loadRegistry(pendingDeletionFile)
  console.log(`Moving ${entries.length} item(s) to the Google Photos trash...`)

  const { toSelect: verified, skipped: notVerified } = await splitByRecheck(entries, async (entry) => {
    if (entry.sequence) {
      const check = await recheckSequence(entry)
      if (!entry.sequence.complete) console.warn(`WARNING: not moving the sequence ${entry.url} to trash: it is incomplete`)
      for (const failure of check.failures) console.warn(`WARNING: not moving the sequence ${entry.url} to trash, local copy ${failure.localPath}: ${failure.reason}`)
      return check.ok
    }
    const check = await verifyDownload(entry.localPath, entry.size)
    if (!check.ok) console.warn(`WARNING: not moving ${entry.url} to trash, local copy ${entry.localPath}: ${check.reason}`)
    return check.ok
  })
  const singles = verified.filter(entry => !entry.sequence)
  let trashed = 0
  let trashedSequences = 0
  let skipped = notVerified.length
  let failed = 0

  // log first: a crash in between leaves the item logged and still pending, never trashed and unlogged
  const recordTrashed = async (entry) => {
    const photos = entry.sequence
      ? entry.sequence.photos.map(photo => ({ ...photo, sequence: entry.url }))
      : [{ url: entry.url, localPath: entry.localPath, size: entry.size }]
    for (const photo of photos) await appendDeletionLog(deletionLogFile, photo)
    await removePending(pendingDeletionFile, entry.url)
    for (const photo of photos) console.log('Moved to trash:', photo.url, `(${photo.localPath})`)
    trashed += photos.length
    if (entry.sequence) trashedSequences++
  }

  const { confirmed, marked } = await trashBlock(page, singles, entries.filter(entry => entry.sequence))
  for (const entry of singles) {
    if (marked.includes(entry)) {
      console.warn(`WARNING: not moving ${entry.url} to trash: it is the cover of a sequence. To download the whole sequence, set .lastdone to an older photo and run again`)
      skipped++
      continue
    }
    if (!confirmed.has(entry.url)) {
      try {
        await moveToTrash(page, entry.url)
      } catch (error) {
        const inTrash = await readTrashedIds(page, [photoIdFromLink(entry.url)]).then(ids => ids.size > 0, () => false)
        if (!inTrash) {
          if (error.inSequence) {
            console.warn(`WARNING: not moving ${entry.url} to trash: ${error.message}. The sequence must be downloaded again to become deletable: set .lastdone to an older photo and run again`)
          } else {
            console.warn(`WARNING: could not move ${entry.url} to trash, will retry on the next run: ${error.message}`)
          }
          failed++
          continue
        }
        console.log(`${entry.url} is already in the trash: logged and removed from the registry`)
      }
    }
    await recordTrashed(entry)
  }

  for (const entry of verified.filter(entry => entry.sequence)) {
    try {
      await trashSequence(page, entry)
    } catch (error) {
      // unclear outcome, or trashed by an earlier run: it counts as trashed only if every photo is in the trash
      const ids = entry.sequence.photos.map(photo => photoIdFromLink(photo.url))
      const inTrash = await readTrashedIds(page, ids).then(found => ids.every(id => found.has(id)), () => false)
      if (!inTrash) {
        console.warn(`WARNING: could not move the sequence ${entry.url} to trash, will retry on the next run: ${error.message}`)
        failed++
        continue
      }
      console.log(`The sequence ${entry.url} is already in the trash: logged and removed from the registry`)
    }
    await recordTrashed(entry)
  }

  const ofSequences = trashedSequences > 0 ? ` (photos, ${trashedSequences} whole sequence(s))` : ''
  console.log(`Deletion summary: ${trashed} moved to trash${ofSequences}, ${skipped} skipped, ${failed} failed`)
  if (skipped + failed > 0) {
    console.log(`${skipped + failed} item(s) remain in ${pendingDeletionFile} and will be retried on the next run with --delete-after-download`)
  }
  if (trashed > 0) {
    console.log('Before the next run, set .lastdone to the oldest photo still in the library')
  }
}

/*
  Returns the URL of the latest photo in the library: the first tile at the top of the photo grid
  (the newest). The grid is read at the top, so the result does not depend on the keyboard focus.
  Throws when no photo can be read from the grid: the run then stops before downloading anything.
*/
const getLatestPhoto = async (page) => {
  // the caller has already opened the grid
  await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout })
  await scrollToTop(page)
  const [first] = await readVisibleTiles(page)
  if (!first || !first.id) throw new Error('the newest photo could not be read from the grid')
  return `https://photos.google.com/photo/${first.id}`
}

