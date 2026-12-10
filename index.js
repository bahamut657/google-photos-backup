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
import { parseArgs, verifyDownload, buildFallbackPath, loadRegistry, upsertPending, removePending, appendDeletionLog, splitByRecheck, photoIdFromLink, compareSelection, assertTileMatches, parseSelectionCount, isPhotoId, idsInMarkup, isGroupMenuText, checkStartPhoto, cleanUrl as clean } from './deletion.js'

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

  try {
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


  } finally {
    await browser.close().catch(() => {})
    await exiftool.end()
  }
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
  Grid selection (the Google Photos grid, not the viewer). Each tile is a div.rtIMgb holding a link
  to ./photo/<id> and a checkbox (role=checkbox, aria-checked="true" when selected) in its top-left corner.
  The grid is virtualized: only tiles near the viewport are in the DOM, so it is scrolled in small chunks.
*/
const tileSelector = 'div.rtIMgb'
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
      throw new Error('the photo belongs to a burst or group: the trash key opens a group menu, not the confirmation, so it cannot be trashed one at a time')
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

// Reads the tiles currently rendered: { id, state } with state 'selected', 'unselected' or 'unknown'
// (no checkbox). id is null when the tile link has no photo id.
const readVisibleTiles = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)].map(tile => {
  const link = tile.querySelector('a[href*="/photo/"]')
  const match = link ? /\/photo\/([^/?#\s]+)/.exec(link.getAttribute('href')) : null
  const checkbox = tile.querySelector('[role="checkbox"]')
  let state = 'unknown'
  if (checkbox) state = checkbox.getAttribute('aria-checked') === 'true' ? 'selected' : 'unselected'
  return { id: match ? match[1] : null, state }
}), tileSelector)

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

// Returns the ids of all the selected tiles in the grid. A tile whose id or selected state cannot be read
// is reported as a single null entry, so the comparison fails instead of ignoring it.
const readSelectionIds = async (page) => {
  const ids = new Set()
  let unreadable = false
  await scanGrid(page, tiles => {
    for (const tile of tiles) {
      if (tile.state === 'unselected') continue
      if (tile.state === 'unknown' || tile.id === null) unreadable = true
      else ids.add(tile.id)
    }
  })
  const result = [...ids]
  if (unreadable) result.push(null)
  return result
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
  if ((await readSelectionIds(page)).length > 0) throw new Error('the selection could not be cleared')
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

// Per-tile strategy: clear the selection, then select each registry tile after checking its link id.
// Each click is checked on its own tile (aria-checked), since the selection is only these tiles.
const selectTilesIndividually = async (page, toSelect, registryIds) => {
  await clearSelection(page)
  const selectedIds = []
  for (const entry of toSelect) {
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
    selectedIds.push(id)
  }
  // the whole selection must equal the registry by id before any trash action (as for the range)
  const comparison = compareSelection(await readSelectionIds(page), registryIds)
  if (comparison.result !== 'match') throw new Error(`the selection does not match the registry (to deselect: ${comparison.toDeselect.length}, to select: ${comparison.toSelect.length})`)
  return selectedIds
}

// Builds the selection of the registry items: range first, corrected by id, then per tile.
// Returns true only when the selected ids equal the registry ids.
const buildSelection = async (page, toSelect) => {
  const registryIds = toSelect.map(entry => photoIdFromLink(entry.url))
  try {
    await openGrid(page)
  } catch (error) {
    console.warn(`WARNING: could not open the photo grid, items are trashed one at a time: ${error.message}`)
    return false
  }
  try {
    // tiles selected before this block are not in the registry: clear them first
    await clearSelection(page)
    await selectRange(page, registryIds[0], registryIds[registryIds.length - 1])
    for (let pass = 0; pass <= maxCorrections; pass++) {
      // the whole selection is compared with the registry, not only the tiles between the two ends
      const selectedIds = await readSelectionIds(page)
      const comparison = compareSelection(selectedIds, registryIds)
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
    if (error.tileNotFound) {
      // the per-tile strategy would need the same tile, so it cannot reach a match: go straight to one at a time
      console.warn(`WARNING: ${error.message}, the selection cannot match the registry, items are trashed one at a time`)
      return false
    }
    console.warn(`WARNING: range selection failed, selecting one tile at a time: ${error.message}`)
  }
  try {
    const selected = await selectTilesIndividually(page, toSelect, registryIds)
    console.log(`Selected ${selected.length} tile(s) one at a time, checked by id`)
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
  Trashes the items in one grid selection. Returns the set of urls confirmed as trashed. An empty set
  means nothing is confirmed, so every item goes to the per-item fallback.
*/
const trashBlock = async (page, toSelect) => {
  if (toSelect.length === 0) return new Set()
  // downloadPhoto leaves Shift pressed: release it so it does not alter the selection clicks
  await page.keyboard.up('Shift')
  if (!(await buildSelection(page, toSelect))) {
    console.warn('WARNING: the selection could not be verified, no block trash; items are trashed one at a time')
    return new Set()
  }
  try {
    await trashSelection(page)
    return new Set(toSelect.map(entry => entry.url))
  } catch (error) {
    console.warn(`WARNING: block trash failed: ${error.message}`)
    if (!error.afterConfirm) return new Set()
    // the outcome is unclear: an item counts as trashed only if its id is in the trash page
    let inTrash
    try {
      inTrash = await readTrashedIds(page, toSelect.map(entry => photoIdFromLink(entry.url)).filter(Boolean))
    } catch (readError) {
      // not known which items are in the trash: nothing is counted as trashed, all go to the per-item path
      console.warn(`WARNING: trash page could not be read (${readError.message}), items are trashed one at a time`)
      return new Set()
    }
    return new Set(toSelect.filter(entry => inTrash.has(photoIdFromLink(entry.url))).map(entry => entry.url))
  }
}

/*
  Moves every item in the pending-deletion registry (from this run and earlier ones) to the trash.
  Each item is trashed only if its local copy still exists with the recorded size. The items are trashed
  as one grid selection when it matches the registry by id; items not confirmed that way are trashed one
  at a time. Trashed items are logged and removed from the registry; skipped or failed items stay pending.
*/
const runDeletionPhase = async (page) => {
  const entries = await loadRegistry(pendingDeletionFile)
  console.log('-------------------------------------')
  console.log(`Moving ${entries.length} item(s) to the Google Photos trash...`)

  const { toSelect, skipped: notVerified } = await splitByRecheck(entries, async (entry) => {
    const check = await verifyDownload(entry.localPath, entry.size)
    if (!check.ok) console.warn(`WARNING: not moving ${entry.url} to trash, local copy ${entry.localPath}: ${check.reason}`)
    return check.ok
  })
  let trashed = 0
  const skipped = notVerified.length
  let failed = 0

  const confirmed = await trashBlock(page, toSelect)
  for (const entry of toSelect) {
    if (!confirmed.has(entry.url)) {
      try {
        await moveToTrash(page, entry.url)
      } catch (error) {
        const inTrash = await readTrashedIds(page, [photoIdFromLink(entry.url)]).then(ids => ids.size > 0, () => false)
        if (!inTrash) {
          console.warn(`WARNING: could not move ${entry.url} to trash, will retry on the next run: ${error.message}`)
          failed++
          continue
        }
        console.log(`${entry.url} is already in the trash: logged and removed from the registry`)
      }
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

