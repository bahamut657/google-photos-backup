// Moving items to the Google Photos trash: one at a time, as a grid selection, whole sequences, and the deletion phase.

import { createHash } from 'node:crypto'
import type { Page } from 'playwright'
import {
  appendDeletionLog,
  checkSequenceTrash,
  cleanUrl as clean,
  completedSequenceEntry,
  errorFlag,
  errorMessage,
  grownSequenceEntry,
  idsInMarkup,
  isGroupMenuText,
  loadRegistry,
  parseGroupCount,
  photoIdFromLink,
  planCompletion,
  recheckSequence,
  removePending,
  splitByRecheck,
  isSequenceEntry,
  upsertPending,
  verifyDownload
} from './deletion.ts'
import { sleep, timeoutValue, trashDialogTimeout } from './config.ts'
import {
  buildSelection,
  gridSettleMs,
  maxScrollSteps,
  moveMouseToGrid,
  scrollChunk,
  scrollGrid,
  scrollToTop,
  selectionCount,
  tileSelector
} from './grid.ts'
import { downloadSequencePhotos, waitForStrip } from './viewer.ts'
import type { Block, DeletionPaths, RegistryEntry, SequenceEntry } from './types.ts'
import type { DeletionCounts } from './events.ts'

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

/*
  Moves the item at the given (cleaned) Google Photos URL to the trash.
  Resolves only when the trash is confirmed (dialog closed and viewer moved away from the item);
  throws on any failure or timeout.
*/
export const moveToTrash = async (page: Page, url: string): Promise<void> => {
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
  } catch {
    const text = await page.evaluate(() => document.body.innerText || '').catch(() => '')
    if (isGroupMenuText(text)) {
      await page.keyboard.press('Escape')
      throw Object.assign(
        new Error(
          'the photo belongs to a burst or group: the trash key opens a group menu, not the confirmation, so it cannot be trashed one at a time'
        ),
        { inSequence: true }
      )
    }
    throw new Error('the trash confirmation dialog did not open')
  }

  const confirmButton = dialog.getByRole('button', { name: trashButtonLabel })
  try {
    await confirmButton.waitFor({ state: 'visible', timeout: 5000 })
  } catch {
    const text = (
      await dialog
        .first()
        .innerText()
        .catch(() => '')
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
    await page.keyboard.press('Escape')
    throw new Error(`unexpected dialog instead of the trash confirmation, closed without confirming: "${text}"`)
  }
  await confirmButton.click({ timeout: trashDialogTimeout })

  await confirmButton.waitFor({ state: 'hidden', timeout: timeoutValue })
  await page.waitForURL(current => clean(current.href) !== url, { timeout: timeoutValue })
}

/*
  Presses the trash shortcut once with the selection present and confirms the dialog.
  Throws without confirming when the dialog is not the trash confirmation. A throw with
  error.afterConfirm set means the confirm click was made, so the outcome must be checked per item.
*/
const trashSelection = async (page: Page): Promise<void> => {
  await page.keyboard.press(trashShortcut)
  const dialog = page.getByRole('dialog')
  try {
    await dialog.first().waitFor({ state: 'visible', timeout: trashDialogTimeout })
  } catch {
    const text = await page.evaluate(() => document.body.innerText || '').catch(() => '')
    if (isGroupMenuText(text)) {
      await page.keyboard.press('Escape')
      throw new Error(
        'the selection includes a photo of a burst or group: the trash key opens a group menu, not the confirmation'
      )
    }
    throw new Error('the trash confirmation dialog did not open')
  }

  const confirmButton = dialog.getByRole('button', { name: trashButtonLabel })
  try {
    await confirmButton.waitFor({ state: 'visible', timeout: 5000 })
  } catch {
    const text = (
      await dialog
        .first()
        .innerText()
        .catch(() => '')
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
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
      const bar = await page.evaluate(() =>
        (document.body.innerText || '')
          .split('\n')
          .filter(l => /selezion|selected/i.test(l))
          .slice(0, 3)
      )
      throw new Error(`the selection was not cleared after the trash (top bar: ${JSON.stringify(bar)})`)
    }
  } catch (error) {
    throw Object.assign(new Error(`no confirmation of the block trash: ${errorMessage(error)}`), { afterConfirm: true })
  }
}

// The photo ids of some links, without the links that have none.
const idsOf = (links: string[]): string[] => links.map(photoIdFromLink).filter((id): id is string => id !== null)

// Ids of the items in the Google Photos trash, read from the tiles of the trash page while scrolling in chunks.
// The id is taken from the tile markup (the trash tiles do not expose it as a /photo/ link). A page with
// no tiles throws: an empty trash and a page that did not load look the same here, so the outcome is unknown.
export const readTrashedIds = async (page: Page, wantedIds: string[]): Promise<Set<string>> => {
  await page.goto('https://photos.google.com/trash')
  try {
    await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout })
  } catch {
    throw new Error('the trash page shows no tiles (empty or not loaded)')
  }
  // the ids are looked for in the tile markup, so the id format does not matter: only the registry ids are counted.
  // the end is detected on the visible tiles (a hash of their markup), not on the ids found so far
  const ids = new Set<string>()
  await moveMouseToGrid(page)
  await scrollToTop(page)
  let previous: string | null = null
  let unchanged = 0
  for (let step = 0; step < maxScrollSteps && unchanged < 3; step++) {
    const markup = await page.evaluate(
      (selector: string) => [...document.querySelectorAll(selector)].map(tile => tile.outerHTML),
      tileSelector
    )
    for (const id of idsInMarkup(markup, wantedIds)) ids.add(id)
    const key = createHash('sha1').update(markup.join('')).digest('hex')
    unchanged = key === previous ? unchanged + 1 : 0
    previous = key
    if (unchanged >= 3) {
      // the trash tiles have no photo link, so the end is confirmed here by the markup after a pause and one more scroll
      await sleep(gridSettleMs)
      await scrollGrid(page, scrollChunk)
      const again = await page.evaluate(
        (selector: string) => [...document.querySelectorAll(selector)].map(tile => tile.outerHTML),
        tileSelector
      )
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
const trashBlock = async (
  page: Page,
  singles: RegistryEntry[],
  sequences: RegistryEntry[]
): Promise<{ confirmed: Set<string>; marked: RegistryEntry[] }> => {
  const block: Block = { toSelect: [...singles], sequences, marked: [] }
  const outcome = (confirmed: string[]): { confirmed: Set<string>; marked: RegistryEntry[] } => ({
    confirmed: new Set(confirmed),
    marked: block.marked
  })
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
    console.warn(`WARNING: block trash failed: ${errorMessage(error)}`)
    if (!errorFlag(error, 'afterConfirm')) return outcome([])
    // the outcome is unclear: an item counts as trashed only if its id is in the trash page
    let inTrash: Set<string>
    try {
      inTrash = await readTrashedIds(
        page,
        toSelect.map(entry => photoIdFromLink(entry.url)).filter((id): id is string => id !== null)
      )
    } catch (readError) {
      // not known which items are in the trash: nothing is counted as trashed, all go to the per-item path
      console.warn(
        `WARNING: trash page could not be read (${errorMessage(readError)}), items are trashed one at a time`
      )
      return outcome([])
    }
    return outcome(toSelect.filter(entry => inTrash.has(photoIdFromLink(entry.url) ?? '')).map(entry => entry.url))
  }
}

// One attempt to download the photos of an incomplete sequence entry that have no verified local copy.
const completeSequence = async (page: Page, entry: SequenceEntry, pendingDeletionFile: string): Promise<boolean> => {
  await page.keyboard.up('Shift')
  await page.goto(entry.url)
  const strip = await waitForStrip(page, photoIdFromLink(entry.url))
  if (!strip) throw new Error('the sequence is not shown by its page')
  const { failures } = await recheckSequence(entry)
  // a photo whose file is gone is downloaded again
  const { kept, missing } = planCompletion(
    entry,
    strip,
    failures.map(failure => failure.url)
  )
  console.log(`Completing the sequence ${entry.url}: ${missing.length} photo(s) to download`)
  const photos = [...kept, ...(await downloadSequencePhotos(page, strip, missing))]
  const updated = completedSequenceEntry(entry.url, strip, photos)
  await upsertPending(pendingDeletionFile, updated)
  return updated.sequence.complete
}

const completeSequences = async (page: Page, pendingDeletionFile: string): Promise<void> => {
  for (const entry of await loadRegistry(pendingDeletionFile)) {
    if (!isSequenceEntry(entry) || entry.sequence.complete) continue
    try {
      if (await completeSequence(page, entry, pendingDeletionFile)) continue
      console.warn(`WARNING: the sequence ${entry.url} is still incomplete: it stays on Google Photos`)
    } catch (error) {
      console.warn(
        `WARNING: the sequence ${entry.url} could not be completed, it stays on Google Photos: ${errorMessage(error)}`
      )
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

const trashSequence = async (page: Page, entry: SequenceEntry, pendingDeletionFile: string): Promise<void> => {
  const ids = entry.sequence.photos.map(photo => photoIdFromLink(photo.url))
  await page.keyboard.up('Shift')
  await page.goto(entry.url)
  const strip = await waitForStrip(page, photoIdFromLink(entry.url))
  if (!strip) throw new Error('the sequence is not shown by its page')
  // an unreadable thumbnail counts as a photo with an unknown id
  const shownIds: (string | null)[] = [
    ...strip.ids,
    ...Array<null>(Math.max(0, (strip.total ?? 0) - strip.ids.length)).fill(null)
  ]

  await page.keyboard.press(trashShortcut)
  const item = page.getByRole('menuitem', { name: groupMenuItem })
  try {
    await item.first().waitFor({ state: 'visible', timeout: trashDialogTimeout })
  } catch {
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
    await page.waitForURL(current => !ids.includes(photoIdFromLink(current.href)), { timeout: sequenceTrashTimeout })
  } catch (error) {
    // a dialog is never expected here, and never confirmed
    if (
      await page
        .getByRole('dialog')
        .first()
        .isVisible()
        .catch(() => false)
    )
      await page.keyboard.press('Escape')
    throw new Error(`no confirmation of the sequence trash: ${errorMessage(error)}`, { cause: error })
  }
}

/*
  Moves every item in the pending-deletion registry (from this run and earlier ones) to the trash.
  Incomplete sequences are completed first, with one attempt. Each item is trashed only if its local copy (every
  copy, for a sequence) still exists with the recorded size. The single items are trashed as one grid selection
  when it matches the registry by id; items not confirmed that way are trashed one at a time. Complete sequences
  are then trashed one at a time. Trashed items are logged and removed from the registry; the others stay pending.
*/
export const runDeletionPhase = async (
  page: Page,
  { pendingDeletionFile, deletionLogFile }: DeletionPaths
): Promise<DeletionCounts> => {
  console.log('-------------------------------------')
  await completeSequences(page, pendingDeletionFile)

  const entries = await loadRegistry(pendingDeletionFile)
  console.log(`Moving ${entries.length} item(s) to the Google Photos trash...`)

  const { toSelect: verified, skipped: notVerified } = await splitByRecheck(entries, async entry => {
    if (isSequenceEntry(entry)) {
      const check = await recheckSequence(entry)
      if (!entry.sequence.complete)
        console.warn(`WARNING: not moving the sequence ${entry.url} to trash: it is incomplete`)
      for (const failure of check.failures)
        console.warn(
          `WARNING: not moving the sequence ${entry.url} to trash, local copy ${failure.localPath}: ${failure.reason}`
        )
      return check.ok
    }
    const check = await verifyDownload(entry.localPath ?? '', entry.size ?? 0)
    if (!check.ok)
      console.warn(`WARNING: not moving ${entry.url} to trash, local copy ${entry.localPath}: ${check.reason}`)
    return check.ok
  })
  const singles = verified.filter(entry => !isSequenceEntry(entry))
  let trashed = 0
  let trashedSequences = 0
  let skipped = notVerified.length
  let failed = 0

  // log first: a crash in between leaves the item logged and still pending, never trashed and unlogged
  const recordTrashed = async (entry: RegistryEntry): Promise<void> => {
    const photos = isSequenceEntry(entry)
      ? entry.sequence.photos.map(photo => ({ ...photo, sequence: entry.url }))
      : [{ url: entry.url, localPath: entry.localPath, size: entry.size }]
    for (const photo of photos) await appendDeletionLog(deletionLogFile, photo)
    await removePending(pendingDeletionFile, entry.url)
    for (const photo of photos) console.log('Moved to trash:', photo.url, `(${photo.localPath})`)
    trashed += photos.length
    if (isSequenceEntry(entry)) trashedSequences++
  }

  const { confirmed, marked } = await trashBlock(page, singles, entries.filter(isSequenceEntry))
  for (const entry of singles) {
    if (marked.includes(entry)) {
      console.warn(
        `WARNING: not moving ${entry.url} to trash: it is the cover of a sequence. To download the whole sequence, set .lastdone to an older photo and run again`
      )
      skipped++
      continue
    }
    if (!confirmed.has(entry.url)) {
      try {
        await moveToTrash(page, entry.url)
      } catch (error) {
        const inTrash = await readTrashedIds(page, idsOf([entry.url])).then(
          ids => ids.size > 0,
          () => false
        )
        if (!inTrash) {
          if (errorFlag(error, 'inSequence')) {
            console.warn(
              `WARNING: not moving ${entry.url} to trash: ${errorMessage(error)}. The sequence must be downloaded again to become deletable: set .lastdone to an older photo and run again`
            )
          } else {
            console.warn(
              `WARNING: could not move ${entry.url} to trash, will retry on the next run: ${errorMessage(error)}`
            )
          }
          failed++
          continue
        }
        console.log(`${entry.url} is already in the trash: logged and removed from the registry`)
      }
    }
    await recordTrashed(entry)
  }

  for (const entry of verified.filter(isSequenceEntry)) {
    try {
      await trashSequence(page, entry, pendingDeletionFile)
    } catch (error) {
      // unclear outcome, or trashed by an earlier run: it counts as trashed only if every photo is in the trash
      const ids = entry.sequence.photos.map(photo => photoIdFromLink(photo.url))
      const inTrash = await readTrashedIds(page, idsOf(entry.sequence.photos.map(photo => photo.url))).then(
        found => ids.every(id => id !== null && found.has(id)),
        () => false
      )
      if (!inTrash) {
        console.warn(
          `WARNING: could not move the sequence ${entry.url} to trash, will retry on the next run: ${errorMessage(error)}`
        )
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
    console.log(
      `${skipped + failed} item(s) remain in ${pendingDeletionFile} and will be retried on the next run with --delete-after-download`
    )
  }
  if (trashed > 0) {
    console.log('Before the next run, set .lastdone to the oldest photo still in the library')
  }
  return { trashed, skipped, failed }
}
