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
  Loads the pending-deletion registry: a JSON array of { url, localPath, size, downloadedAt }.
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

/*
  Adds an item to the registry, replacing any existing entry with the same url.
*/
export const upsertPending = async (file, entry) => {
  const entries = (await loadRegistry(file)).filter(e => e.url !== entry.url)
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
