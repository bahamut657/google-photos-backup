import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { dateFromFilename, isValidExifDate } from '../src/mediaDate.ts'

const NOW = new Date(2024, 5, 15) // June 2024

describe('isValidExifDate', () => {
  it('accepts a valid date', () => {
    assert.equal(isValidExifDate({ year: 2021, month: 6, day: 10 }, NOW), true)
  })

  it('accepts an old (scanned) date', () => {
    assert.equal(isValidExifDate({ year: 1985, month: 6, day: 12 }, NOW), true)
  })

  it('accepts the current month', () => {
    assert.equal(isValidExifDate({ year: 2024, month: 6, day: 30 }, NOW), true)
  })

  it('rejects missing values', () => {
    assert.equal(isValidExifDate(undefined, NOW), false)
    assert.equal(isValidExifDate(null, NOW), false)
  })

  it('rejects raw strings such as a zeroed CreateDate', () => {
    assert.equal(isValidExifDate('0000:00:00 00:00:00', NOW), false)
    assert.equal(isValidExifDate('2021:06:10 12:00:00', NOW), false)
  })

  it('rejects zero or missing year/month', () => {
    assert.equal(isValidExifDate({ year: 0, month: 0, day: 0 }, NOW), false)
    assert.equal(isValidExifDate({ year: 2021, month: 0, day: 1 }, NOW), false)
    assert.equal(isValidExifDate({ year: 0, month: 5, day: 1 }, NOW), false)
    assert.equal(isValidExifDate({ month: 5, day: 1 }, NOW), false)
    assert.equal(isValidExifDate({ year: 2021, day: 1 }, NOW), false)
  })

  it('rejects an out-of-range month', () => {
    assert.equal(isValidExifDate({ year: 2021, month: 13, day: 1 }, NOW), false)
  })

  it('rejects the Unix epoch default 1970-01-01', () => {
    assert.equal(isValidExifDate({ year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0 }, NOW), false)
  })

  it('rejects the QuickTime epoch default 1904-01-01', () => {
    assert.equal(isValidExifDate({ year: 1904, month: 1, day: 1 }, NOW), false)
  })

  it('accepts other days in January 1970', () => {
    assert.equal(isValidExifDate({ year: 1970, month: 1, day: 2 }, NOW), true)
  })

  it('rejects future dates', () => {
    assert.equal(isValidExifDate({ year: 2024, month: 7, day: 1 }, NOW), false)
    assert.equal(isValidExifDate({ year: 2025, month: 1, day: 1 }, NOW), false)
  })
})

describe('dateFromFilename: Unix timestamp', () => {
  it('reads a timestamp in milliseconds', () => {
    assert.deepEqual(dateFromFilename('1681556096000.jpg', NOW), { year: 2023, month: 4 })
  })

  it('reads a timestamp in seconds', () => {
    assert.deepEqual(dateFromFilename('1546300800.jpg', NOW), { year: 2019, month: 1 })
  })

  it('ignores a timestamp with an unrecognized prefix', () => {
    assert.equal(dateFromFilename('FB_1681556096000.jpg', NOW), null)
  })

  it('ignores numeric names of other lengths', () => {
    assert.equal(dateFromFilename('12345678901.jpg', NOW), null)
  })

  it('returns null for names without dates', () => {
    assert.equal(dateFromFilename('photo.jpg', NOW), null)
    assert.equal(dateFromFilename('', NOW), null)
    assert.equal(dateFromFilename(undefined, NOW), null)
  })
})

describe('dateFromFilename: compact YYYYMMDD', () => {
  it('reads an Android photo name', () => {
    assert.deepEqual(dateFromFilename('IMG_20230415_123456.jpg', NOW), { year: 2023, month: 4 })
  })

  it('reads a Pixel photo name', () => {
    assert.deepEqual(dateFromFilename('PXL_20221231_235959123.jpg', NOW), { year: 2022, month: 12 })
  })

  it('reads a WhatsApp video name', () => {
    assert.deepEqual(dateFromFilename('VID-20190704-WA0012.mp4', NOW), { year: 2019, month: 7 })
  })

  it('reads a name starting with the date', () => {
    assert.deepEqual(dateFromFilename('20230415_123456.jpg', NOW), { year: 2023, month: 4 })
  })

  it('ignores eight digits inside a longer sequence', () => {
    assert.equal(dateFromFilename('IMG_120230415999.jpg', NOW), null)
  })
})

describe('dateFromFilename: YYYY<sep>MM<sep>DD', () => {
  it('reads an Android screenshot name', () => {
    assert.deepEqual(dateFromFilename('Screenshot_2023-04-15-12-34-56.png', NOW), { year: 2023, month: 4 })
  })

  it('reads a name with spaces and dots', () => {
    assert.deepEqual(dateFromFilename('2020-02-29 18.30.00.jpg', NOW), { year: 2020, month: 2 })
  })

  it('reads an underscore separator', () => {
    assert.deepEqual(dateFromFilename('photo_2018_05_20.jpg', NOW), { year: 2018, month: 5 })
  })

  it('reads a Signal name', () => {
    assert.deepEqual(dateFromFilename('signal-2023-04-15-123456.jpg', NOW), { year: 2023, month: 4 })
  })

  it('reads a macOS screenshot name', () => {
    assert.deepEqual(dateFromFilename('Screen Shot 2023-04-15 at 10.00.00.png', NOW), { year: 2023, month: 4 })
  })

  it('reads a dot separator', () => {
    assert.deepEqual(dateFromFilename('2019.08.03.jpg', NOW), { year: 2019, month: 8 })
  })

  it('ignores mixed separators', () => {
    assert.equal(dateFromFilename('photo_2018-05_20.jpg', NOW), null)
  })
})

describe('dateFromFilename: plausibility', () => {
  it('rejects a non-existent month', () => {
    assert.equal(dateFromFilename('IMG_20231345_000000.jpg', NOW), null)
  })

  it('rejects a non-existent day', () => {
    assert.equal(dateFromFilename('IMG_20230230_000000.jpg', NOW), null)
  })

  it('accepts February 29 in a leap year', () => {
    assert.deepEqual(dateFromFilename('IMG_20200229_000000.jpg', NOW), { year: 2020, month: 2 })
  })

  it('rejects years before 1990', () => {
    assert.equal(dateFromFilename('scan_19850612.jpg', NOW), null)
  })

  it('accepts 1990', () => {
    assert.deepEqual(dateFromFilename('scan_19900101.jpg', NOW), { year: 1990, month: 1 })
  })

  it('rejects a future date', () => {
    assert.equal(dateFromFilename('IMG_20240701_000000.jpg', NOW), null)
    assert.equal(dateFromFilename('IMG_20300101_000000.jpg', NOW), null)
  })

  it('accepts the current month', () => {
    assert.deepEqual(dateFromFilename('IMG_20240630_000000.jpg', NOW), { year: 2024, month: 6 })
  })

  it('uses the first valid match from the left', () => {
    assert.deepEqual(dateFromFilename('99999999_IMG_20210704.jpg', NOW), { year: 2021, month: 7 })
  })

  it('rejects implausible timestamps', () => {
    assert.equal(dateFromFilename('0000000001.jpg', NOW), null) // 1970
    assert.equal(dateFromFilename('1893456000.jpg', NOW), null) // 2030
  })
})
