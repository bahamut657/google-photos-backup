// The photo viewer: the strip of a sequence, visiting an item (a photo or a whole sequence), moving to the next one.

import type { Page } from 'playwright'
import {
  cleanUrl as clean,
  completedSequenceEntry,
  errorMessage,
  isStripOf,
  parseThumbnails,
  photoIdFromLink
} from './deletion.ts'
import { sleep, trashDialogTimeout } from './config.ts'
import { downloadPhoto } from './download.ts'
import { readVisibleTiles, scrollToTop, tileSelector } from './grid.ts'
import type { Photo, RawThumbnail, Strip, VisitedItem } from './types.ts'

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
export const photoUrl = (id: string): string => `https://photos.google.com/photo/${id}`

// The strip of the sequence of the photo with the given id, or null when the photo on screen has none.
const readStrip = async (page: Page, currentId: string | null): Promise<Strip | null> => {
  const elements: RawThumbnail[] = await page.evaluate(
    (selector: string) =>
      [...document.querySelectorAll(selector)]
        .filter(el => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden')
        .map(el => ({ label: el.getAttribute('aria-label'), jslog: el.getAttribute('jslog') })),
    thumbnailSelector
  )
  const strip = parseThumbnails(elements)
  return isStripOf(strip, currentId) ? strip : null
}

// Opens a photo by its URL and waits for the strip of its sequence, so the viewer is ready for Shift+D.
const openSequencePhoto = async (page: Page, id: string): Promise<void> => {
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
export const downloadSequencePhotos = async (
  page: Page,
  strip: Pick<Strip, 'total' | 'ids'>,
  ids: string[],
  opened?: Photo | null
): Promise<Photo[]> => {
  const photos: Photo[] = []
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
      console.warn(
        `WARNING: photo ${index + 1} of the sequence was not downloaded: ${photoUrl(id)} (${errorMessage(error)})`
      )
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
export const visitItem = async (page: Page, overwrite = false): Promise<VisitedItem> => {
  const openedAt = Date.now()
  const url = clean(page.url())
  const openedId = photoIdFromLink(url) ?? ''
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
    console.warn(
      `WARNING: the sequence at ${strip.cover ? photoUrl(strip.cover) : url} could not be read in full (${strip.ids.length} of ${total ?? 'an unknown number of'} photos)`
    )
  }
  const cover = strip.cover ?? (await findCover(page, openedId))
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
const findCover = async (page: Page, openedId: string): Promise<string | null> => {
  try {
    await page.keyboard.up('Shift')
    await page.goto(photoUrl(openedId))
    // the cover is the labelled thumbnail, which is not always the first one
    const coverSelector = ['copertina', 'principale', 'cover']
      .map(word => `${thumbnailSelector}[aria-label*="${word}" i]:visible`)
      .join(', ')
    await page.locator(coverSelector).first().click({ timeout: trashDialogTimeout })
    await sleep(1500)
    return photoIdFromLink(page.url())
  } catch (error) {
    console.warn(`WARNING: the cover of the sequence could not be found: ${errorMessage(error)}`)
    return null
  }
}

/*
  Moves from a sequence to the next item of the gallery. The arrows work only on the cover, so each exit is opened
  and its arrow tried until the viewer leaves the sequence. Throws when none does.
*/
export const leaveSequence = async (page: Page, item: Extract<VisitedItem, { sequence: true }>): Promise<void> => {
  for (const exit of item.exits) {
    try {
      await page.keyboard.up('Shift')
      await page.goto(exit)
      await page.waitForSelector(previousArrowSelector, { state: 'attached', timeout: trashDialogTimeout })
      await sleep(1000)
      await clickPreviousArrow(page)
      await page.waitForURL(
        url => url.host === 'photos.google.com' && !item.ids.includes(photoIdFromLink(url.href) ?? ''),
        { timeout: leaveTimeout, waitUntil: 'commit' }
      )
      return
    } catch (error) {
      console.warn(`WARNING: could not leave the sequence from ${exit}: ${errorMessage(error)}`)
    }
  }
  throw new Error(`could not move past the sequence at ${item.exits[0] ?? '?'}: set .lastdone to a photo newer than it`)
}

/*
  We click on the left side of arrow in the html. This will take us to the previous photo.
  Note: I have tried both left arrow press and clicking directly the left side of arrow using playwright click method.
  However, both of them are not working. So, I have injected the click method in the html.
*/
export const clickPreviousArrow = (page: Page): Promise<void> =>
  page.evaluate(() => (document.getElementsByClassName('SxgK2b OQEhnd')[0] as HTMLElement).click())

// Waits for the strip of the sequence that contains the photo on screen, until all its thumbnails are there.
export const waitForStrip = async (page: Page, id: string | null): Promise<Strip | null> => {
  const deadline = Date.now() + trashDialogTimeout
  let strip = await readStrip(page, id)
  while (!strip || strip.ids.length !== strip.total) {
    if (Date.now() > deadline) break
    await sleep(250)
    strip = await readStrip(page, id)
  }
  return strip
}

/*
  Returns the URL of the latest photo in the library: the first tile at the top of the photo grid
  (the newest). The grid is read at the top, so the result does not depend on the keyboard focus.
  Throws when no photo can be read from the grid: the run then stops before downloading anything.
*/
export const getLatestPhoto = async (page: Page): Promise<string> => {
  // the caller has already opened the grid
  await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout })
  await scrollToTop(page)
  const [first] = await readVisibleTiles(page)
  if (!first || !first.id) throw new Error('the newest photo could not be read from the grid')
  return `https://photos.google.com/photo/${first.id}`
}
