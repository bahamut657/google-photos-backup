// Download of the photo open in the viewer: where it is saved (year/month), moving it, verifying it.

import fsP from 'node:fs/promises'
import fs from 'node:fs'
import { exiftool, type Tags } from 'exiftool-vendored'
import type { Page } from 'playwright'
import { dateFromFilename, isValidExifDate } from './mediaDate.ts'
import { buildFallbackPath, cleanUrl as clean, errorMessage, verifyDownload } from './deletion.ts'
import { moveFile } from './moveFile.ts'
import { downloadPath, timeoutValue } from './config.ts'
import type { Photo, ResolvedDate } from './types.ts'

/*
  Resolves the year/month of a media file using, in order:
  EXIF DateTimeOriginal -> EXIF CreateDate -> file name -> Google Photos page (HTML) -> 1970/1
*/
export const getMonthAndYear = async (metadata: Tags, page: Page, fileName: string): Promise<ResolvedDate> => {
  for (const tag of ['DateTimeOriginal', 'CreateDate'] as const) {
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

  const regex =
    /aria-label="(Photo|Video) - (Landscape|Portrait|Square) - ([A-Za-z]{3} \d{1,2}, \d{4}, \d{1,2}:\d{2}:\d{2}\u202F[APM]{2})"/
  const match = regex.exec(html)

  if (match) {
    const dateString = (match[3] ?? '').replace(/\u202F/g, ' ') // Remove U+202F character
    const date = new Date(dateString)
    if (date.toString() !== 'Invalid Date') {
      return { year: date.getFullYear(), month: date.getMonth() + 1, dateType: 'HTML' }
    }
  }

  return { year: 1970, month: 1, dateType: 'default' }
}

/*
  Downloads the photo/video currently open in the viewer and moves it to download/<year>/<month>/.
  Returns { url, localPath, size } when the saved file is verified (exists, size > 0, same size as
  the temporary file the browser downloaded), or null when the download was skipped or not verified.
*/
export const downloadPhoto = async (page: Page, overwrite = false): Promise<Photo | null> => {
  const url = clean(page.url())
  const downloadPromise = page.waitForEvent('download', {
    timeout: timeoutValue
  })

  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyD')

  let download: Awaited<typeof downloadPromise>
  try {
    download = await downloadPromise
  } catch {
    console.log('There was an error while downloading the photo, Skipping...', page.url())
    return null
  }

  const temp = await download.path()
  if (!temp) {
    console.log('There was an error while downloading the photo, Skipping...', page.url())
    return null
  }
  const fileName = download.suggestedFilename()
  const { size: tempSize } = await fsP.stat(temp)

  const metadata = await exiftool.read(temp)

  const date = await getMonthAndYear(metadata, page, fileName)
  const year = date.year
  const month = date.month
  let localPath: string
  try {
    localPath = validatePath(`${downloadPath}/${year}/${month}/${fileName}`)

    await moveFile(temp, localPath, { overwrite })
    console.log('Download Complete:', `${year}/${month}/${fileName} (${date.dateType})`)
  } catch {
    // fallback: randomized name in the same folder, truncated if too long (e.g. ENAMETOOLONG)
    const randomNumber = Math.floor(Math.random() * 1000000)
    localPath = buildFallbackPath(`${downloadPath}/${year}/${month}`, fileName, randomNumber)
    try {
      await moveFile(temp, localPath)
      console.log('Download Complete:', `${localPath} (${date.dateType})`)
    } catch (fallbackError) {
      console.warn(`WARNING: could not save ${url} (${localPath}): ${errorMessage(fallbackError)}`)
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
export function validatePath(pathString: string): string {
  let newPath = pathString
  let counter = 1

  while (fs.existsSync(newPath)) {
    const extensionIndex = newPath.lastIndexOf('.')
    const newPathWithoutExt = extensionIndex === -1 ? newPath : newPath.slice(0, extensionIndex)
    const extension = extensionIndex === -1 ? '' : newPath.slice(extensionIndex)
    newPath = `${newPathWithoutExt}_${counter}${extension}`
    counter++
  }

  return newPath
}
