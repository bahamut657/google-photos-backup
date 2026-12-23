// Helpers for the opt-in --delete-after-download switch.
// File-system only, no Playwright: safe to import from tests.
// Every file path is passed in as a parameter.

import fsP from 'node:fs/promises'
import path from 'node:path'
import type {
  Options,
  RawThumbnail,
  RegistryEntry,
  SequenceEntry,
  SequenceInfo,
  Photo,
  Strip,
  VerifyResult
} from './types.ts'

// Helpers for the unknown values of a catch clause and of JSON files
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))
export const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined

/*
  Parses the command-line arguments (process.argv.slice(2)).
  Flags can appear in any order; unknown arguments are ignored.
*/
export const parseArgs = (argv: string[]): Options => ({
  headless: !argv.includes('--headless=false'),
  deleteAfterDownload: argv.includes('--delete-after-download')
})

/*
  Checks that a downloaded file was saved correctly: it exists, it is not empty
  and its size equals the size of the temporary file the browser downloaded.
  Returns { ok: true } or { ok: false, reason } (reason is meant for warnings).
*/
export const verifyDownload = async (finalPath: string, tempSize: number): Promise<VerifyResult> => {
  let stat
  try {
    stat = await fsP.stat(finalPath)
  } catch (error) {
    return { ok: false, reason: `file not found (${errorCode(error) ?? errorMessage(error)})` }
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
export const truncatePath = (pathString: string, maxLength: number = MAX_PATH_LENGTH): string => {
  if (pathString.length <= maxLength) return pathString
  const ext = path.extname(pathString)
  return pathString.slice(0, maxLength - ext.length) + ext
}

/*
  Destination used when moving a download to its regular path fails:
  <dir>/<name>_<random><ext>, truncated when too long.
*/
export const buildFallbackPath = (dir: string, fileName: string, random: number): string => {
  const { name, ext } = path.parse(fileName)
  return truncatePath(`${dir}/${name}_${random}${ext}`)
}

/*
  Writes a file atomically: write to a temporary file, then rename it over the
  target, so a crash can never leave a half-written file.
*/
const writeFileAtomic = async (file: string, content: string): Promise<void> => {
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
export const loadRegistry = async (file: string): Promise<RegistryEntry[]> => {
  let content: string
  try {
    content = await fsP.readFile(file, 'utf-8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
  let entries: unknown
  try {
    entries = JSON.parse(content)
  } catch (error) {
    throw new Error(`Cannot parse ${file} (${errorMessage(error)}). Fix or remove it before running again.`, {
      cause: error
    })
  }
  if (!Array.isArray(entries)) {
    throw new Error(`Cannot parse ${file} (not a JSON array). Fix or remove it before running again.`)
  }
  return entries as RegistryEntry[]
}

const saveRegistry = (file: string, entries: RegistryEntry[]): Promise<void> =>
  writeFileAtomic(file, JSON.stringify(entries, null, 2) + '\n')

// The photo ids a registry entry refers to: its own url and, for a sequence, every photo.
export const entryIds = (entry: RegistryEntry): string[] =>
  [entry.url, ...(entry.sequence?.photos ?? []).map(photo => photo.url)]
    .map(photoIdFromLink)
    .filter((id): id is string => id !== null)

/*
  Adds an item to the registry, replacing any existing entry with the same url or that shares a photo id with it,
  so that a photo is in at most one entry.
*/
export const upsertPending = async (file: string, entry: RegistryEntry): Promise<void> => {
  const ids = new Set(entryIds(entry))
  const entries = (await loadRegistry(file)).filter(e => e.url !== entry.url && !entryIds(e).some(id => ids.has(id)))
  entries.push({ downloadedAt: new Date().toISOString(), ...entry })
  await saveRegistry(file, entries)
}

/*
  Removes the item with the given url from the registry.
*/
export const removePending = async (file: string, url: string): Promise<void> => {
  const entries = await loadRegistry(file)
  await saveRegistry(
    file,
    entries.filter(e => e.url !== url)
  )
}

/*
  Appends a trashed item to the deletion log (JSON Lines, append-only, never rewritten),
  adding the deletion timestamp.
*/
export const appendDeletionLog = async (file: string, entry: Record<string, unknown>): Promise<void> => {
  const line = JSON.stringify({ ...entry, deletedAt: new Date().toISOString() })
  await fsP.appendFile(file, line + '\n', 'utf-8')
}

/*
  Splits registry entries, in their order, into the ones that pass the local re-check
  (toSelect) and the ones that do not (skipped). check(entry) resolves to true or false.
*/
export const splitByRecheck = async <T>(
  entries: T[],
  check: (entry: T) => boolean | Promise<boolean>
): Promise<{ toSelect: T[]; skipped: T[] }> => {
  const toSelect: T[] = []
  const skipped: T[] = []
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
export const photoIdFromLink = (link: unknown): string | null => {
  if (typeof link !== 'string') return null
  const match = /\/photo\/([^/?#\s]+)/.exec(link)
  return match?.[1] ?? null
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
export const compareSelection = (
  selectedIds: (string | null | undefined)[],
  registryIds: (string | null)[]
): { result: 'match' | 'mismatch'; toDeselect: string[]; toSelect: string[] } => {
  const registry = new Set(registryIds)
  const selected = new Set<string>()
  let unreadable = 0
  for (const id of selectedIds) {
    if (id === null || id === undefined) unreadable++
    else selected.add(id)
  }
  const toDeselect = [...selected].filter(id => !registry.has(id))
  const toSelect = [...registry].filter((id): id is string => id !== null && !selected.has(id))
  const match = unreadable === 0 && !registry.has(null) && toDeselect.length === 0 && toSelect.length === 0
  return { result: match ? 'match' : 'mismatch', toDeselect, toSelect }
}

/*
  Checks that a grid tile link carries the same photo id as a registry url, before the tile is selected.
  Returns the id. Throws when either link has no photo id, or when the ids differ.
*/
export const assertTileMatches = (tileLink: string | null, registryUrl: string): string => {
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
export const isTrashed = async (file: string, url: string): Promise<boolean> => {
  let content: string
  try {
    content = await fsP.readFile(file, 'utf-8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
  return content.split('\n').some(line => {
    try {
      return (JSON.parse(line) as { url?: unknown }).url === url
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
export const parseSelectionCount = (text: string | null | undefined): number | null => {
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
export const isPhotoId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id)

/*
  Throws when the start photo of the run (its clean url, as in .lastdone) is already in the deletion log:
  the run would start from a photo that is in the trash. Used by getProgress.
*/
export const assertStartNotTrashed = async (logFile: string, startUrl: string): Promise<void> => {
  if (await isTrashed(logFile, startUrl)) {
    throw new Error(
      'The start photo in .lastdone was moved to the Google Photos trash by a previous run (see ' +
        logFile +
        '). ' +
        'Please set .lastdone to the oldest photo still in the library.'
    )
  }
}

/*
  Returns the wanted ids that appear in the markup of the given tiles, as a whole token: an id is never matched
  inside a longer string (a substring of another id would otherwise count as trashed). A photo link in an href
  counts too.
*/
export const idsInMarkup = (markups: string[], wantedIds: Iterable<string>): Set<string> => {
  const found = new Set<string>()
  for (const html of markups) {
    const tokens = new Set(html.match(/[A-Za-z0-9_-]+/g) ?? [])
    for (const match of html.matchAll(/\/photo\/([^/?#\s"'<>]+)/g)) tokens.add(match[1] as string)
    for (const id of wantedIds) if (tokens.has(id)) found.add(id)
  }
  return found
}

/*
  True when the page text shows the menu that the trash key opens for a photo of a burst or group
  ("Tutte le N foto" / "Solo foto corrente", or the English labels). That menu is not the confirmation dialog.
*/
export const isGroupMenuText = (text: string | null | undefined): boolean =>
  /solo foto corrente|tutte le \d+ foto|only (?:this|the current) photo|all \d+ photos/i.test(text ?? '')

/*
  True when a grid tile stands for a sequence. The label ("... - 10 foto in sequenza") is the reliable sign.
  The class is only a second sign for labels that are not known (e.g. the English one), but Google Photos puts the
  same class on videos and animations too ("Video - Verticale - ...", "Animazione - ..."): those are never sequences,
  and a false mark would keep them out of the trash for good.
*/
export const isSequenceTile = (hasSequenceClass: boolean, label: string | null | undefined): boolean => {
  const text = label ?? ''
  if (/\d+\s+(foto in sequenza|photos in (a )?sequence)/i.test(text)) return true
  return hasSequenceClass && !/^(video|animazione|animation)\b/i.test(text)
}

// removes the account index from a Google Photos url (/u/0/)
export const cleanUrl = (link: string): string => link.replace(/\/u\/\d+\//, '/')

/*
  Checks the start photo text read from .lastdone and returns it. Throws when the file is empty or when the
  start photo was already moved to the trash by a previous run (it is in the deletion log). Used by getProgress.
*/
export const checkStartPhoto = async (logFile: string, lastDoneText: string): Promise<string> => {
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
export const buildSequenceEntry = ({
  url,
  total,
  photos
}: {
  url: string
  total: number | null
  photos: Photo[]
}): SequenceEntry => {
  const byId = new Map<string, Photo>()
  for (const photo of photos) {
    const id = photoIdFromLink(photo.url)
    if (id) byId.set(id, { url: photo.url, localPath: photo.localPath, size: photo.size })
  }
  const count = total !== null && Number.isInteger(total) && total > 0 ? total : null
  return { url, sequence: { complete: count === byId.size, total: count, photos: [...byId.values()] } }
}

// The ids, among those shown for a sequence, that have no verified photo in its entry.
export const missingSequenceIds = (entry: { sequence: Pick<SequenceInfo, 'photos'> }, shownIds: string[]): string[] => {
  const verified = new Set(entry.sequence.photos.map(photo => photoIdFromLink(photo.url)))
  return [...new Set(shownIds)].filter(id => !verified.has(id))
}

/*
  Re-checks the local copy of every photo of a sequence entry. ok only when the entry is complete and every file
  still exists with its recorded size. failures lists { url, localPath, reason } for the files that do not.
*/
export const recheckSequence = async (
  entry: SequenceEntry
): Promise<{ ok: boolean; failures: { url: string; localPath: string; reason: string }[] }> => {
  const failures: { url: string; localPath: string; reason: string }[] = []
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
export const parseGroupCount = (text: string | null | undefined): number | null => {
  const counts = new Set(
    [...(text ?? '').matchAll(/(?:tutte le|all)\s+(\d+)\s+(?:foto|photos)/gi)].map(match => Number(match[1]))
  )
  return counts.size === 1 ? ([...counts][0] ?? null) : null
}

/*
  Decides whether a sequence can be trashed: the ids shown by Google Photos must equal the ids of the verified
  photos of a complete entry, and the number offered by the menu must equal their count.
  shownIds holds null for a photo whose id could not be read. Returns { ok: true } or { ok: false, reason, added },
  where added lists the shown ids that have no verified photo.
*/
export const checkSequenceTrash = (
  entry: SequenceEntry,
  shownIds: (string | null)[],
  menuCount: number | null
): { ok: true } | { ok: false; reason: string; added: string[] } => {
  const verified = entry.sequence.photos.map(photo => photoIdFromLink(photo.url))
  const comparison = compareSelection(shownIds, verified)
  const added = comparison.toDeselect
  const refuse = (reason: string): { ok: false; reason: string; added: string[] } => ({ ok: false, reason, added })
  if (entry.sequence.complete !== true || verified.length === 0) return refuse('the sequence entry is not complete')
  if (comparison.result !== 'match') return refuse('the photos shown are not the verified ones')
  if (menuCount === null) return refuse('the number of photos could not be read from the menu')
  if (menuCount !== verified.length)
    return refuse(`the menu offers ${menuCount} photos, ${verified.length} are verified`)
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
export const applySequenceMarks = (
  singles: RegistryEntry[],
  sequences: RegistryEntry[],
  gridIds: string[],
  markedIds: string[]
): { toSelect: RegistryEntry[]; marked: RegistryEntry[]; unreliable: boolean } => {
  const inGrid = new Set(gridIds)
  const isMarked = new Set(markedIds)
  const toSelect: RegistryEntry[] = []
  const marked: RegistryEntry[] = []
  for (const entry of singles) {
    const id = photoIdFromLink(entry.url)
    ;(id !== null && isMarked.has(id) ? marked : toSelect).push(entry)
  }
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
export const parseThumbnails = (elements: RawThumbnail[]): Strip | null => {
  const thumbnails: { index: number; total: number; id: string | null; isCover: boolean }[] = []
  for (const { label, jslog } of elements) {
    const position = /\((\d+)\s*\/\s*(\d+)/.exec(label ?? '')
    if (!position) continue
    const id = /(?:^|;)\s*8:([A-Za-z0-9_-]{20,})/.exec(jslog ?? '')?.[1] ?? null
    thumbnails.push({
      index: Number(position[1]),
      total: Number(position[2]),
      id,
      isCover: coverLabel.test(label ?? '')
    })
  }
  if (thumbnails.length === 0) return null
  const totals = new Set(thumbnails.map(t => t.total))
  const ids = thumbnails
    .sort((a, b) => a.index - b.index)
    .map(t => t.id)
    .filter((id): id is string => id !== null)
  const cover = thumbnails.find(t => t.isCover)?.id ?? null
  return { total: totals.size === 1 ? (thumbnails[0]?.total ?? null) : null, ids: [...new Set(ids)], cover }
}

// True when the strip of a sequence was read in full: all its N ids.
const readInFull = (strip: Pick<Strip, 'total' | 'ids'>): boolean =>
  strip.total !== null && strip.ids.length === strip.total

/*
  Whether a strip belongs to the photo on screen. A strip read in full without that id is left over from another
  item. A strip read only in part may miss just that id, so it counts: the item is a sequence, not a single photo.
*/
export const isStripOf = <T extends Pick<Strip, 'total' | 'ids'>>(strip: T | null, id: string | null): strip is T =>
  strip !== null && ((id !== null && strip.ids.includes(id)) || !readInFull(strip))

/*
  The entry to record when Google Photos shows more in a complete sequence than was verified: added are the shown
  ids with no verified photo, total the number now shown. The entry is incomplete even when the total has not
  changed (a photo added and another removed), and keeps its verified photos. Null when nothing was added.
*/
export const grownSequenceEntry = (
  entry: SequenceEntry,
  added: string[],
  total: number | null
): SequenceEntry | null => {
  if (added.length === 0 && !(total !== null && total > entry.sequence.photos.length)) return null
  return { url: entry.url, sequence: { complete: false, total, photos: entry.sequence.photos } }
}

/*
  What an attempt to complete a sequence starts from. strip is what the viewer shows ({ total, ids }), lost the
  urls of the photos whose local file is no longer good. Returns:
  - kept: the verified photos. A photo that is not shown is dropped only when the strip was read in full
  - missing: the shown ids with no verified photo, to download
*/
export const planCompletion = (
  entry: SequenceEntry,
  strip: Pick<Strip, 'total' | 'ids'>,
  lost: string[]
): { kept: Photo[]; missing: string[] } => {
  const gone = new Set(lost)
  const shown = new Set<string | null>(strip.ids)
  const kept = entry.sequence.photos.filter(
    photo => !gone.has(photo.url) && (!readInFull(strip) || shown.has(photoIdFromLink(photo.url)))
  )
  return { kept, missing: missingSequenceIds({ sequence: { photos: kept } }, strip.ids) }
}

// The entry after the attempt. A strip read only in part never gives a complete entry.
export const completedSequenceEntry = (
  url: string,
  strip: Pick<Strip, 'total' | 'ids'>,
  photos: Photo[]
): SequenceEntry => {
  const entry = buildSequenceEntry({ url, total: strip.total, photos })
  if (!readInFull(strip)) entry.sequence.complete = false
  return entry
}

// True when the error carries the given flag (e.g. tileNotFound, afterConfirm), set with Object.assign by the code that throws it.
export const errorFlag = (error: unknown, flag: string): boolean =>
  typeof error === 'object' && error !== null && (error as Record<string, unknown>)[flag] === true

// True for a registry entry that stands for a sequence.
export const isSequenceEntry = (entry: RegistryEntry): entry is SequenceEntry => entry.sequence !== undefined
