// Pure helpers to determine the year/month of a downloaded media file.
// No I/O and no Playwright: safe to import from tests.

import path from 'node:path'

export interface YearMonth {
  year: number
  month: number
}

// Dates commonly written by cameras/software as "empty" defaults
const DEFAULT_EXIF_DATES: { year: number; month: number; day: number }[] = [
  { year: 1970, month: 1, day: 1 }, // Unix epoch
  { year: 1904, month: 1, day: 1 } // QuickTime epoch
]

const isAfterNow = (year: number, month: number, now: Date): boolean => {
  const nowYear = now.getFullYear()
  const nowMonth = now.getMonth() + 1
  return year > nowYear || (year === nowYear && month > nowMonth)
}

/*
  Returns true if an EXIF date value (ExifDateTime / ExifDate from exiftool-vendored)
  can be used to place the file. Raw strings (e.g. "0000:00:00 00:00:00"), zero or
  missing year/month, default epoch dates and future dates are rejected.
*/
export const isValidExifDate = (
  value: unknown,
  now: Date = new Date()
): value is { year: number; month: number; day?: number } => {
  if (value === null || typeof value !== 'object') return false
  const { year, month, day } = value as { year?: unknown; month?: unknown; day?: unknown }
  if (typeof year !== 'number' || typeof month !== 'number') return false
  if (!Number.isInteger(year) || !Number.isInteger(month)) return false
  if (year <= 0 || month < 1 || month > 12) return false
  if (DEFAULT_EXIF_DATES.some(d => d.year === year && d.month === month && d.day === day)) return false
  if (isAfterNow(year, month, now)) return false
  return true
}

const MIN_FILENAME_YEAR = 1990

// Existing calendar date, not older than MIN_FILENAME_YEAR and not in a future month
const isPlausibleDate = (year: number, month: number, day: number, now: Date): boolean => {
  const date = new Date(Date.UTC(year, month - 1, day))
  const exists = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return exists && year >= MIN_FILENAME_YEAR && !isAfterNow(year, month, now)
}

// Base name made only of a Unix timestamp in seconds (10 digits) or milliseconds (13 digits)
const dateFromTimestamp = (baseName: string, now: Date): YearMonth | null => {
  if (!/^(\d{10}|\d{13})$/.test(baseName)) return null
  const n = Number(baseName)
  const date = new Date(baseName.length === 10 ? n * 1000 : n)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + 1
  return isPlausibleDate(year, month, date.getUTCDate(), now) ? { year, month } : null
}

// YYYYMMDD or YYYY<sep>MM<sep>DD with the same separator (-, _ or .), not surrounded by other digits
const DATE_IN_NAME_REGEX = /(?<!\d)(\d{4})([-_.]?)(\d{2})\2(\d{2})(?!\d)/g

// First plausible date found in the name, scanning from left to right
const dateFromPattern = (baseName: string, now: Date): YearMonth | null => {
  for (const match of baseName.matchAll(DATE_IN_NAME_REGEX)) {
    const year = Number(match[1])
    const month = Number(match[3])
    const day = Number(match[4])
    if (isPlausibleDate(year, month, day, now)) return { year, month }
  }
  return null
}

/*
  Deduces { year, month } from the name of a downloaded file, or returns null
  if the name does not contain a recognizable date.
*/
export const dateFromFilename = (fileName: unknown, now: Date = new Date()): YearMonth | null => {
  if (typeof fileName !== 'string' || fileName === '') return null
  const baseName = path.parse(fileName).name

  return dateFromTimestamp(baseName, now) ?? dateFromPattern(baseName, now)
}
