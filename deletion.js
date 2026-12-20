// Helpers for the opt-in --delete-after-download switch.
// File-system only, no Playwright: safe to import from tests.
// Every file path is passed in as a parameter.

import fsP from 'node:fs/promises'
import path from 'node:path'

/*
  Parses the command-line arguments (process.argv.slice(2)).
  Flags can appear in any order; unknown arguments are ignored.
*/
export const parseArgs = (argv) => ({
  headless: !argv.includes('--headless=false'),
  deleteAfterDownload: argv.includes('--delete-after-download')
})

/*
  Checks that a downloaded file was saved correctly: it exists, it is not empty
  and its size equals the size of the temporary file the browser downloaded.
  Returns { ok: true } or { ok: false, reason } (reason is meant for warnings).
*/
export const verifyDownload = async (finalPath, tempSize) => {
  let stat
  try {
    stat = await fsP.stat(finalPath)
  } catch (error) {
    return { ok: false, reason: `file not found (${error.code ?? error.message})` }
  }
  if (!stat.isFile()) return { ok: false, reason: 'not a regular file' }
  if (stat.size === 0) return { ok: false, reason: 'file is empty' }
  if (stat.size !== tempSize) return { ok: false, reason: `size ${stat.size} differs from expected ${tempSize}` }
  return { ok: true }
}

export const MAX_PATH_LENGTH = 225

/*
  Truncates the file name (keeping its extension) so the whole path is at most
  maxLength characters, to avoid ENAMETOOLONG errors.
*/
export const truncatePath = (pathString, maxLength = MAX_PATH_LENGTH) => {
  if (pathString.length <= maxLength) return pathString
  const ext = path.extname(pathString)
  return pathString.slice(0, maxLength - ext.length) + ext
}

/*
  Destination used when moving a download to its regular path fails:
  <dir>/<name>_<random><ext>, truncated when too long.
*/
export const buildFallbackPath = (dir, fileName, random) => {
  const { name, ext } = path.parse(fileName)
  return truncatePath(`${dir}/${name}_${random}${ext}`)
}

/*
  Writes a file atomically: write to a temporary file, then rename it over the
  target, so a crash can never leave a half-written file.
*/
const writeFileAtomic = async (file, content) => {
  const tmp = `${file}.${process.pid}.tmp`
  await fsP.writeFile(tmp, content, 'utf-8')
  await fsP.rename(tmp, file)
}

/*
  Loads the pending-deletion registry: a JSON array of single items { url, localPath, size, downloadedAt }
  and sequences { url, sequence: { complete, total, photos: [{ url, localPath, size }] }, downloadedAt }.
  A missing file is an empty registry. A file that cannot be parsed throws, so it is
  never overwritten (it may be the only record of the pending items).
*/
export const loadRegistry = async (file) => {
  let content
  try {
    content = await fsP.readFile(file, 'utf-8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  let entries
  try {
    entries = JSON.parse(content)
  } catch (error) {
    throw new Error(`Cannot parse ${file} (${error.message}). Fix or remove it before running again.`)
  }
  if (!Array.isArray(entries)) {
    throw new Error(`Cannot parse ${file} (not a JSON array). Fix or remove it before running again.`)
  }
  return entries
}

const saveRegistry = (file, entries) => writeFileAtomic(file, JSON.stringify(entries, null, 2) + '\n')

// The photo ids a registry entry refers to: its own url and, for a sequence, every photo.
export const entryIds = (entry) => [entry.url, ...(entry.sequence?.photos ?? []).map(photo => photo.url)]
  .map(photoIdFromLink)
  .filter(Boolean)

/*
  Adds an item to the registry, replacing any existing entry with the same url or that shares a photo id with it,
  so that a photo is in at most one entry.
*/
export const upsertPending = async (file, entry) => {
  const ids = new Set(entryIds(entry))
  const entries = (await loadRegistry(file)).filter(e => e.url !== entry.url && !entryIds(e).some(id => ids.has(id)))
  entries.push({ downloadedAt: new Date().toISOString(), ...entry })
  await saveRegistry(file, entries)
}

/*
  Removes the item with the given url from the registry.
*/
export const removePending = async (file, url) => {
  const entries = await loadRegistry(file)
  await saveRegistry(file, entries.filter(e => e.url !== url))
}

/*
  Appends a trashed item to the deletion log (JSON Lines, append-only, never rewritten),
  adding the deletion timestamp.
*/
export const appendDeletionLog = async (file, entry) => {
  const line = JSON.stringify({ ...entry, deletedAt: new Date().toISOString() })
  await fsP.appendFile(file, line + '\n', 'utf-8')
}

/*
  Splits registry entries, in their order, into the ones that pass the local re-check
  (toSelect) and the ones that do not (skipped). check(entry) resolves to true or false.
*/
export const splitByRecheck = async (entries, check) => {
  const toSelect = []
  const skipped = []
  for (const entry of entries) {
    if (await check(entry)) toSelect.push(entry)
    else skipped.push(entry)
  }
  return { toSelect, skipped }
}

/*
  Returns the Google Photos item id of a photo URL or grid tile link (the part after /photo/),
  or null when the link has no photo id. Query strings, hashes and /u/N/ are ignored.
*/
export const photoIdFromLink = (link) => {
  if (typeof link !== 'string') return null
  const match = /\/photo\/([^/?#\s]+)/.exec(link)
  return match ? match[1] : null
}

/*
  Compares the ids of the selected grid tiles with the ids of the registry items that pass the
  re-check. selectedIds holds null for a tile whose id could not be read.
  Returns { result: 'match' } only when every selected id is readable and the two sets are equal
  (counts alone are never enough). Otherwise { result: 'mismatch' }, with:
  - toDeselect: selected ids that are not in the registry
  - toSelect: registry ids that are not selected
  An empty selection and an empty registry match.
*/
export const compareSelection = (selectedIds, registryIds) => {
  const registry = new Set(registryIds)
  const selected = new Set()
  let unreadable = 0
  for (const id of selectedIds) {
    if (id === null || id === undefined) unreadable++
    else selected.add(id)
  }
  const toDeselect = [...selected].filter(id => !registry.has(id))
  const toSelect = [...registry].filter(id => !selected.has(id))
  const match = unreadable === 0 && toDeselect.length === 0 && toSelect.length === 0
  return { result: match ? 'match' : 'mismatch', toDeselect, toSelect }
}

/*
  Checks that a grid tile link carries the same photo id as a registry url, before the tile is selected.
  Returns the id. Throws when either link has no photo id, or when the ids differ.
*/
export const assertTileMatches = (tileLink, registryUrl) => {
  const registryId = photoIdFromLink(registryUrl)
  if (!registryId) throw new Error(`registry url has no photo id: ${registryUrl}`)
  const tileId = photoIdFromLink(tileLink)
  if (!tileId) throw new Error(`tile link has no photo id: ${tileLink}`)
  if (tileId !== registryId) throw new Error(`tile ${tileId} does not match registry item ${registryId}`)
  return tileId
}

/*
  Returns true if the deletion log contains an entry for the given url.
  A missing log means nothing was trashed. Lines that cannot be parsed (e.g. a line
  cut short by a crash) are ignored.
*/
export const isTrashed = async (file, url) => {
  let content
  try {
    content = await fsP.readFile(file, 'utf-8')
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  return content.split('\n').some(line => {
    try {
      return JSON.parse(line).url === url
    } catch {
      return false
    }
  })
}

/*
  Reads the number of selected items from the text of the Google Photos top bar:
  "1 elemento selezionato", "5 elementi selezionati" or "5 selected".
  Returns 0 when the bar mentions no selection at all: this is the normal empty state (checked live, the bar
  then shows no count). Returns null (unknown) when a selection is mentioned but its number is not recognized:
  the caller must not treat that as an empty selection. Other languages are not verified (see design.md).
*/
export const parseSelectionCount = (text) => {
  const value = text ?? ''
  const match = /(\d+)\s+((?:elemento|elementi)\s+selezionat[oi]|selected)/i.exec(value)
  if (match) return Number(match[1])
  if (/nessun(?:o)?\s+elemento\s+selezionat|no (?:items?|elements?) selected/i.test(value)) return 0
  return /selezionat|selected/i.test(value) ? null : 0
}

/*
  True when the value has the form of a Google Photos item id: letters, digits, '_' and '-' only.
  Used before an id is put into a CSS selector, so a malformed id is reported as such.
*/
export const isPhotoId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id)

/*
  Throws when the start photo of the run (its clean url, as in .lastdone) is already in the deletion log:
  the run would start from a photo that is in the trash. Used by getProgress.
*/
export const assertStartNotTrashed = async (logFile, startUrl) => {
  if (await isTrashed(logFile, startUrl)) {
    throw new Error(
      'The start photo in .lastdone was moved to the Google Photos trash by a previous run (see ' + logFile + '). ' +
      'Please set .lastdone to the oldest photo still in the library.'
    )
  }
}

/*
  Returns the wanted ids that appear in the markup of the given tiles, as a whole token: an id is never matched
  inside a longer string (a substring of another id would otherwise count as trashed). A photo link in an href
  counts too.
*/
export const idsInMarkup = (markups, wantedIds) => {
  const found = new Set()
  for (const html of markups) {
    const tokens = new Set(html.match(/[A-Za-z0-9_-]+/g) || [])
    for (const match of html.matchAll(/\/photo\/([^/?#\s"'<>]+)/g)) tokens.add(match[1])
    for (const id of wantedIds) if (tokens.has(id)) found.add(id)
  }
  return found
}

/*
  True when the page text shows the menu that the trash key opens for a photo of a burst or group
  ("Tutte le N foto" / "Solo foto corrente", or the English labels). That menu is not the confirmation dialog.
*/
export const isGroupMenuText = (text) => /solo foto corrente|tutte le \d+ foto|only (?:this|the current) photo|all \d+ photos/i.test(text ?? '')

// removes the account index from a Google Photos url (/u/0/)
export const cleanUrl = (link) => link.replace(/\/u\/\d+\//, '/')

/*
  Checks the start photo text read from .lastdone and returns it. Throws when the file is empty or when the
  start photo was already moved to the trash by a previous run (it is in the deletion log). Used by getProgress.
*/
export const checkStartPhoto = async (logFile, lastDoneText) => {
  if (lastDoneText === '') throw new Error('Please add the starting link in .lastdone file')
  await assertStartNotTrashed(logFile, cleanUrl(lastDoneText.trim()))
  return lastDoneText
}

/*
  Builds the registry entry of a photo sequence. url is the one the sequence was opened with, total the number
  of photos in the sequence (null when it could not be read), photos the verified downloads
  ({ url, localPath, size }). One record per photo id is kept (the last one). The entry is complete only when
  the number of verified photos equals total.
*/
export const buildSequenceEntry = ({ url, total, photos }) => {
  const byId = new Map()
  for (const photo of photos) {
    const id = photoIdFromLink(photo?.url)
    if (id) byId.set(id, { url: photo.url, localPath: photo.localPath, size: photo.size })
  }
  const count = Number.isInteger(total) && total > 0 ? total : null
  return { url, sequence: { complete: count === byId.size, total: count, photos: [...byId.values()] } }
}

// The ids, among those shown for a sequence, that have no verified photo in its entry.
export const missingSequenceIds = (entry, shownIds) => {
  const verified = new Set(entry.sequence.photos.map(photo => photoIdFromLink(photo.url)))
  return [...new Set(shownIds)].filter(id => !verified.has(id))
}

/*
  Re-checks the local copy of every photo of a sequence entry. ok only when the entry is complete and every file
  still exists with its recorded size. failures lists { url, localPath, reason } for the files that do not.
*/
export const recheckSequence = async (entry) => {
  const failures = []
  for (const { url, localPath, size } of entry.sequence.photos) {
    const check = await verifyDownload(localPath, size)
    if (!check.ok) failures.push({ url, localPath, reason: check.reason })
  }
  const ok = entry.sequence.complete === true && entry.sequence.photos.length > 0 && failures.length === 0
  return { ok, failures }
}

/*
  The number N offered by the group menu ("Tutte le N foto" / "All N photos"), or null when it is not there
  or the text offers different numbers.
*/
export const parseGroupCount = (text) => {
  const counts = new Set([...(text ?? '').matchAll(/(?:tutte le|all)\s+(\d+)\s+(?:foto|photos)/gi)].map(match => Number(match[1])))
  return counts.size === 1 ? [...counts][0] : null
}

/*
  Decides whether a sequence can be trashed: the ids shown by Google Photos must equal the ids of the verified
  photos of a complete entry, and the number offered by the menu must equal their count.
  shownIds holds null for a photo whose id could not be read. Returns { ok: true } or { ok: false, reason, added },
  where added lists the shown ids that have no verified photo.
*/
export const checkSequenceTrash = (entry, shownIds, menuCount) => {
  const verified = entry.sequence.photos.map(photo => photoIdFromLink(photo.url))
  const comparison = compareSelection(shownIds, verified)
  const added = comparison.toDeselect
  const refuse = reason => ({ ok: false, reason, added })
  if (entry.sequence.complete !== true || verified.length === 0) return refuse('the sequence entry is not complete')
  if (comparison.result !== 'match') return refuse('the photos shown are not the verified ones')
  if (menuCount === null) return refuse('the number of photos could not be read from the menu')
  if (menuCount !== verified.length) return refuse(`the menu offers ${menuCount} photos, ${verified.length} are verified`)
  return { ok: true }
}

/*
  Applies the sequence marks read from the grid to the single items that would go into the block trash.
  gridIds are the ids of all the tiles seen in the grid, markedIds those of the tiles marked as a sequence.
  - toSelect: single items whose tile is not marked
  - marked: single items whose tile is marked: they never enter the block and stay pending
  - unreliable: true when a sequence of the registry is in the grid without a mark: the marks cannot be
    trusted and the block trash must not be performed
*/
export const applySequenceMarks = (singles, sequences, gridIds, markedIds) => {
  const inGrid = new Set(gridIds)
  const isMarked = new Set(markedIds)
  const toSelect = []
  const marked = []
  for (const entry of singles) (isMarked.has(photoIdFromLink(entry.url)) ? marked : toSelect).push(entry)
  const unreliable = sequences.some(entry => {
    const tiles = entryIds(entry).filter(id => inGrid.has(id))
    return tiles.length > 0 && !tiles.some(id => isMarked.has(id))
  })
  return { toSelect, marked, unreliable }
}

/*
  Reads the thumbnails of a sequence strip, given as { label, jslog } pairs. The label carries "(i/N ..." in
  every kind of sequence, the jslog attribute carries the photo id ("8:<id>;"). Returns null when no element is a
  thumbnail, else { total, ids, cover }: total is N (null when the labels disagree), ids are the distinct readable
  ids by position, cover is the id of the thumbnail labelled as the cover ("foto di copertina", "Foto principale"),
  which is not always the first one. It is null when no thumbnail is labelled so or its id cannot be read: never
  another photo's.
*/
const coverLabel = /copertina|principale|cover/i
export const parseThumbnails = (elements) => {
  const thumbnails = []
  for (const { label, jslog } of elements) {
    const position = /\((\d+)\s*\/\s*(\d+)/.exec(label ?? '')
    if (!position) continue
    const id = /(?:^|;)\s*8:([A-Za-z0-9_-]{20,})/.exec(jslog ?? '')?.[1] ?? null
    thumbnails.push({ index: Number(position[1]), total: Number(position[2]), id, isCover: coverLabel.test(label) })
  }
  if (thumbnails.length === 0) return null
  const totals = new Set(thumbnails.map(t => t.total))
  const ids = thumbnails.sort((a, b) => a.index - b.index).map(t => t.id).filter(Boolean)
  const cover = thumbnails.find(t => t.isCover)?.id ?? null
  return { total: totals.size === 1 ? thumbnails[0].total : null, ids: [...new Set(ids)], cover }
}

// True when the strip of a sequence was read in full: all its N ids.
const readInFull = (strip) => strip.total !== null && strip.ids.length === strip.total

/*
  Whether a strip belongs to the photo on screen. A strip read in full without that id is left over from another
  item. A strip read only in part may miss just that id, so it counts: the item is a sequence, not a single photo.
*/
export const isStripOf = (strip, id) => strip !== null && (strip.ids.includes(id) || !readInFull(strip))

/*
  The entry to record when Google Photos shows more in a complete sequence than was verified: added are the shown
  ids with no verified photo, total the number now shown. The entry is incomplete even when the total has not
  changed (a photo added and another removed), and keeps its verified photos. Null when nothing was added.
*/
export const grownSequenceEntry = (entry, added, total) => {
  if (added.length === 0 && !(total > entry.sequence.photos.length)) return null
  return { url: entry.url, sequence: { complete: false, total, photos: entry.sequence.photos } }
}

/*
  What an attempt to complete a sequence starts from. strip is what the viewer shows ({ total, ids }), lost the
  urls of the photos whose local file is no longer good. Returns:
  - kept: the verified photos. A photo that is not shown is dropped only when the strip was read in full
  - missing: the shown ids with no verified photo, to download
*/
export const planCompletion = (entry, strip, lost) => {
  const gone = new Set(lost)
  const shown = new Set(strip.ids)
  const kept = entry.sequence.photos.filter(photo =>
    !gone.has(photo.url) && (!readInFull(strip) || shown.has(photoIdFromLink(photo.url))))
  return { kept, missing: missingSequenceIds({ sequence: { photos: kept } }, strip.ids) }
}

// The entry after the attempt. A strip read only in part never gives a complete entry.
export const completedSequenceEntry = (url, strip, photos) => {
  const entry = buildSequenceEntry({ url, total: strip.total, photos })
  if (!readInFull(strip)) entry.sequence.complete = false
  return entry
}
