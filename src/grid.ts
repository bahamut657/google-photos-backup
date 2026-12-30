// The Google Photos grid (not the viewer): scanning, finding tiles and building the selection of a block of items.

import type { Locator, Page } from 'playwright'
import {
  applySequenceMarks,
  isSequenceTile,
  assertTileMatches,
  compareSelection,
  errorFlag,
  errorMessage,
  isPhotoId,
  parseSelectionCount,
  photoIdFromLink
} from './deletion.ts'
import { sleep, trashDialogTimeout } from './config.ts'
import type { Block, GridTile } from './types.ts'

/*
  Grid selection (the Google Photos grid, not the viewer). Each tile is a div.rtIMgb holding a link
  to ./photo/<id> and a checkbox (role=checkbox, aria-checked="true" when selected) in its top-left corner.
  The grid is virtualized: only tiles near the viewport are in the DOM, so it is scrolled in small chunks.
*/
export const tileSelector = 'div.rtIMgb'
// A tile that stands for a sequence is marked by its label ("... - 10 foto in sequenza") or by this class, which
// videos and animations share (see isSequenceTile). The English label is not verified.
const sequenceTileClass = 'e37Orb'
const tileCheckboxSelector = '[role="checkbox"]'
export const scrollChunk = 400
// safety cap only: passes normally end when the grid stops changing (see findTile and scanGrid)
export const maxScrollSteps = 5000
// Before a scan decides that the grid has ended (the visible tiles did not change for three chunks), it waits this
// long, scrolls once more and reads again: a grid that is still loading is not the end of the grid.
export const gridSettleMs = 3000
const gridEnded = async (page: Page, visible: string): Promise<boolean> => {
  await sleep(gridSettleMs)
  await scrollGrid(page, scrollChunk)
  return (await readVisibleTiles(page)).map(t => t.id).join(',') === visible
}
const maxCorrections = 2
// The photo grid, not the viewer: the deletion phase runs right after the last download, on the viewer page.
export const openGrid = async (page: Page): Promise<void> => {
  await page.goto('https://photos.google.com/')
  await page.waitForSelector(tileSelector, { timeout: trashDialogTimeout })
}

// Scrolls the grid to its top (the newest photos). Stops when the visible tiles stop changing.
export const scrollToTop = async (page: Page): Promise<void> => {
  await moveMouseToGrid(page)
  let previous: string | null = null
  let unchanged = 0
  for (let step = 0; step < maxScrollSteps && unchanged < 2; step++) {
    const visible = (await readVisibleTiles(page)).map(t => t.id).join(',')
    unchanged = visible === previous ? unchanged + 1 : 0
    previous = visible
    await page.mouse.wheel(0, -4000)
    await sleep(200)
  }
}

// How far one step of the search of the oldest photo scrolls: much more than a chunk, since nothing is read on the way
const searchScroll = 3000

// The tiles on screen with their position, lowest and rightmost last: the order of the page is not relied upon.
const readTilePositions = (page: Page): Promise<{ id: string; label: string; top: number; left: number }[]> =>
  page.evaluate(selector => {
    const tiles = []
    for (const tile of document.querySelectorAll(selector)) {
      const link = tile.querySelector('a[href*="/photo/"]')
      const id = /\/photo\/([^/?#\s]+)/.exec(link?.getAttribute('href') ?? '')?.[1]
      const box = tile.getBoundingClientRect()
      if (id && box.height > 0) {
        tiles.push({ id, label: link?.getAttribute('aria-label') ?? '', top: box.top, left: box.left })
      }
    }
    return tiles.sort((a, b) => a.top - b.top || a.left - b.left)
  }, tileSelector)

/*
  Scrolls the grid to its bottom and returns the last tile, the oldest photo of the library. The end is reached when
  the tiles on screen, positions included, stop changing, checked again after a pause as for gridEnded.
  Null when the grid has no tiles, 'too-long' when the step limit is reached first: a photo from the middle of the
  library must never be proposed, since every older one would be skipped without notice.
*/
export const findOldestTile = async (
  page: Page,
  maxSteps: number = maxScrollSteps
): Promise<{ id: string; label: string } | 'too-long' | null> => {
  const fingerprint = async () => {
    const tiles = await readTilePositions(page)
    return { tiles, key: tiles.map(t => `${t.id}@${Math.round(t.top)}`).join(',') }
  }
  await moveMouseToGrid(page)
  let previous = ''
  let unchanged = 0
  for (let step = 0; step < maxSteps; step++) {
    const current = await fingerprint()
    unchanged = current.key === previous ? unchanged + 1 : 0
    previous = current.key
    if (unchanged >= 3) {
      await sleep(gridSettleMs)
      await scrollGrid(page, searchScroll)
      const again = await fingerprint()
      if (again.key === current.key) {
        const last = again.tiles[again.tiles.length - 1]
        return last ? { id: last.id, label: last.label } : null
      }
      unchanged = 0
      previous = again.key
    }
    await scrollGrid(page, searchScroll)
  }
  return 'too-long'
}

// Moves the grid tile of the given photo id into the viewport. If it is not already on screen, the grid
// is scrolled to the top and then down in chunks, until the tile is in view or the end of the grid is reached.
// Returns its locator, or null when the tile is not in the grid.
export const findTile = async (page: Page, id: string | null): Promise<Locator | null> => {
  // the id goes into a CSS selector: a malformed id is reported as such, not as a missing tile
  if (!isPhotoId(id)) throw new Error(`invalid photo id: ${id}`)
  const tile = page.locator(`${tileSelector}:has(a[href$="/photo/${id}"])`).first()
  // no tiles at all means this is not the grid: do not scroll for minutes
  if ((await page.locator(tileSelector).count()) === 0) return null
  if ((await tile.count()) > 0 && (await isInViewport(page, tile))) return tile
  await scrollToTop(page)
  let previous: string | null = null
  let unchanged = 0
  let step = 0
  for (; step < maxScrollSteps && unchanged < 3; step++) {
    if ((await tile.count()) > 0 && (await isInViewport(page, tile))) return tile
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
  console.warn(
    `WARNING: tile ${id} not found: stopped after ${step} scroll step(s) (${unchanged >= 3 ? 'the visible tiles stopped changing' : 'scroll limit reached'})`
  )
  return null
}

export const moveMouseToGrid = async (page: Page): Promise<void> => {
  const size = viewportOf(page)
  await page.mouse.move(size.width / 2, size.height / 2)
}

export const scrollGrid = async (page: Page, deltaY: number): Promise<void> => {
  await page.mouse.wheel(0, deltaY)
  await sleep(400)
}

const isInViewport = async (page: Page, locator: Locator): Promise<boolean> => {
  const box = await locator.boundingBox()
  if (!box) return false
  const size = viewportOf(page)
  return box.y >= 0 && box.y + box.height <= size.height
}

const viewportOf = (page: Page): { width: number; height: number } => {
  const size = page.viewportSize()
  if (!size) throw new Error('the page has no viewport')
  return size
}

// Reads the tiles currently rendered: { id, state, marked } with state 'selected', 'unselected' or 'unknown'
// (no checkbox). id is null when the tile link has no photo id. marked is true for a sequence tile.
export const readVisibleTiles = (page: Page): Promise<GridTile[]> =>
  page
    .evaluate(
      ({ selector, markClass }) =>
        [...document.querySelectorAll(selector)].map(tile => {
          const link = tile.querySelector('a[href*="/photo/"]')
          const match = link ? /\/photo\/([^/?#\s]+)/.exec(link.getAttribute('href') ?? '') : null
          const checkbox = tile.querySelector('[role="checkbox"]')
          let state: GridTile['state'] = 'unknown'
          if (checkbox) state = checkbox.getAttribute('aria-checked') === 'true' ? 'selected' : 'unselected'
          return {
            id: match?.[1] ?? null,
            state,
            hasClass: tile.classList.contains(markClass),
            label: link?.getAttribute('aria-label') ?? ''
          }
        }),
      { selector: tileSelector, markClass: sequenceTileClass }
    )
    .then(tiles =>
      tiles.map(({ id, state, hasClass, label }) => ({ id, state, marked: isSequenceTile(hasClass, label) }))
    )

// Walks the whole grid from the top, in chunks, and calls visit(tiles) for each chunk. It stops at the end
// of the grid (the visible tiles stop changing for several chunks). Throws if the grid cannot be read to its
// end within the scan limit: a partial read must never be taken as the whole selection.
const scanGrid = async (page: Page, visit: (tiles: GridTile[]) => void): Promise<void> => {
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
const readGrid = async (
  page: Page
): Promise<{ selected: (string | null)[]; gridIds: string[]; markedIds: string[] }> => {
  const selected = new Set<string>()
  const gridIds = new Set<string>()
  const markedIds = new Set<string>()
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
  return {
    selected: unreadable ? [...selected, null] : [...selected],
    gridIds: [...gridIds],
    markedIds: [...markedIds]
  }
}

// A registry tile that is not in the grid. Flagged, because no per-tile selection can then reach a match.
const tileNotFound = (id: string | null): Error =>
  Object.assign(new Error(`tile ${id} not found in the grid`), { tileNotFound: true })

// Clicks the checkbox of the tile with the given id, which toggles its selection.
const toggleTile = async (page: Page, id: string): Promise<void> => {
  const tile = await findTile(page, id)
  if (!tile) throw tileNotFound(id)
  await tile.locator(tileCheckboxSelector).click()
}

// Number of selected items shown in the top bar ("1 elemento selezionato", "N elementi selezionati", "N selected"):
// 0 when the bar mentions no selection (the normal empty state), null when it mentions one without a count.
// The count includes tiles off screen, so 0 means the whole grid has no selection.
// Only the text of the top bar counts: a selection word elsewhere on the page must not change the result.
const topBarText = (page: Page): Promise<string> =>
  page.evaluate(() => {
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
export const selectionCount = async (page: Page): Promise<number | null> => parseSelectionCount(await topBarText(page))

// Escape deselects every tile in the grid. When the top bar shows a selection, the whole grid is read
// to check it is gone, since tiles off screen could still be selected.
const clearSelection = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape')
  await sleep(1000)
  if ((await selectionCount(page)) === 0) return
  if ((await readGrid(page)).selected.length > 0) throw new Error('the selection could not be cleared')
}

// Selects the registry range: a click on the first tile, then a Shift+click on the last one.
const selectRange = async (page: Page, firstId: string | null, lastId: string | null): Promise<void> => {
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
const unreliableMarks = (): Error =>
  Object.assign(
    new Error('a sequence of the registry is in the grid without its sequence mark: the marks cannot be trusted'),
    {
      unreliableMarks: true
    }
  )

/*
  Reads the grid and applies the sequence marks to the block: the single items whose tile is marked are moved
  from block.toSelect to block.marked. Returns the ids of the selected tiles.
*/
const readMarkedSelection = async (page: Page, block: Block): Promise<(string | null)[]> => {
  const grid = await readGrid(page)
  const result = applySequenceMarks(block.toSelect, block.sequences, grid.gridIds, grid.markedIds)
  block.toSelect = result.toSelect
  block.marked.push(...result.marked)
  if (result.unreliable) throw unreliableMarks()
  return grid.selected
}

const blockIds = (block: Block): (string | null)[] => block.toSelect.map(entry => photoIdFromLink(entry.url))

// Per-tile strategy: clear the selection, then select each registry tile after checking its link id.
// Each click is checked on its own tile (aria-checked), since the selection is only these tiles.
const selectTilesIndividually = async (page: Page, block: Block): Promise<void> => {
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
    assertTileMatches(
      await element.evaluate(el => el.querySelector('a[href*="/photo/"]')?.getAttribute('href') ?? null),
      entry.url
    )
    // the grid updates the checkbox state a moment after the click: wait for it instead of reading it once
    await checkbox
      .evaluate(
        el =>
          new Promise(resolve => {
            const done = () => el.getAttribute('aria-checked') === 'true'
            if (done()) return resolve(true)
            const timer = setInterval(() => {
              if (done()) {
                clearInterval(timer)
                resolve(true)
              }
            }, 100)
            setTimeout(() => {
              clearInterval(timer)
              resolve(done())
            }, 3000)
          })
      )
      .then(selected => {
        if (!selected) throw new Error(`tile ${id} was not selected`)
      })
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
  if (comparison.result !== 'match')
    throw new Error(
      `the selection does not match the registry (to deselect: ${comparison.toDeselect.length}, to select: ${comparison.toSelect.length})`
    )
}

// Builds the selection of the block: range first, corrected by id, then per tile. The items found to be
// sequences leave block.toSelect. Returns true only when the selected ids equal the ids left in the block.
export const buildSelection = async (page: Page, block: Block): Promise<boolean> => {
  try {
    await openGrid(page)
  } catch (error) {
    console.warn(`WARNING: could not open the photo grid, items are trashed one at a time: ${errorMessage(error)}`)
    return false
  }
  try {
    // tiles selected before this block are not in the registry: clear them first
    await clearSelection(page)
    const ids = blockIds(block)
    await selectRange(page, ids[0] ?? null, ids[ids.length - 1] ?? null)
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
    if (errorFlag(error, 'unreliableMarks')) {
      console.warn(`WARNING: ${errorMessage(error)}, items are trashed one at a time`)
      return false
    }
    if (errorFlag(error, 'tileNotFound')) {
      // the per-tile strategy would need the same tile, so it cannot reach a match: go straight to one at a time
      console.warn(
        `WARNING: ${errorMessage(error)}, the selection cannot match the registry, items are trashed one at a time`
      )
      return false
    }
    console.warn(`WARNING: range selection failed, selecting one tile at a time: ${errorMessage(error)}`)
  }
  try {
    await selectTilesIndividually(page, block)
    console.log(`Selected ${block.toSelect.length} tile(s) one at a time, checked by id`)
    return true
  } catch (error) {
    console.warn(`WARNING: per-tile selection failed: ${errorMessage(error)}`)
    return false
  }
}
