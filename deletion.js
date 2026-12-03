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
