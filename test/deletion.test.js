import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs, verifyDownload, buildFallbackPath, truncatePath, loadRegistry, upsertPending, removePending, appendDeletionLog, isTrashed } from '../deletion.js'

let tmpDir
before(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deletion-test-')) })
after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }) })

const writeFile = (name, content) => {
  const file = path.join(tmpDir, name)
  fs.writeFileSync(file, content)
  return file
}

describe('parseArgs', () => {
  it('defaults to headless without deletion', () => {
    assert.deepEqual(parseArgs([]), { headless: true, deleteAfterDownload: false })
  })

  it('reads --headless=false alone', () => {
    assert.deepEqual(parseArgs(['--headless=false']), { headless: false, deleteAfterDownload: false })
  })

  it('reads --delete-after-download alone', () => {
    assert.deepEqual(parseArgs(['--delete-after-download']), { headless: true, deleteAfterDownload: true })
  })

  it('reads both flags in either order', () => {
    const expected = { headless: false, deleteAfterDownload: true }
    assert.deepEqual(parseArgs(['--delete-after-download', '--headless=false']), expected)
    assert.deepEqual(parseArgs(['--headless=false', '--delete-after-download']), expected)
  })

  it('ignores unknown arguments', () => {
    assert.deepEqual(parseArgs(['--foo', 'bar']), { headless: true, deleteAfterDownload: false })
  })
})

describe('verifyDownload', () => {
  it('accepts a file with the expected size', async () => {
    const file = writeFile('ok.jpg', 'abcde')
    assert.deepEqual(await verifyDownload(file, 5), { ok: true })
  })

  it('rejects an empty file', async () => {
    const file = writeFile('empty.jpg', '')
    const result = await verifyDownload(file, 0)
    assert.equal(result.ok, false)
    assert.match(result.reason, /empty/)
  })

  it('rejects a size mismatch', async () => {
    const file = writeFile('short.jpg', 'abc')
    const result = await verifyDownload(file, 5)
    assert.equal(result.ok, false)
    assert.match(result.reason, /size 3 differs from expected 5/)
  })

  it('rejects a missing file', async () => {
    const result = await verifyDownload(path.join(tmpDir, 'missing.jpg'), 5)
    assert.equal(result.ok, false)
    assert.match(result.reason, /not found/)
  })
})

describe('buildFallbackPath', () => {
  it('adds the random suffix before the extension', () => {
    assert.equal(buildFallbackPath('./download/2023/4', 'IMG_1234.jpg', 42), './download/2023/4/IMG_1234_42.jpg')
  })

  it('handles names without extension', () => {
    assert.equal(buildFallbackPath('./download/2023/4', 'IMG_1234', 42), './download/2023/4/IMG_1234_42')
  })

  it('handles names with several dots', () => {
    assert.equal(buildFallbackPath('./download/2023/4', 'my.photo.HEIC', 7), './download/2023/4/my.photo_7.HEIC')
  })

  it('truncates long paths to at most 225 chars keeping the extension', () => {
    const result = buildFallbackPath('./download/2023/4', `${'a'.repeat(300)}.mp4`, 123456)
    assert.ok(result.length <= 225)
    assert.ok(result.startsWith('./download/2023/4/aaa'))
    assert.ok(result.endsWith('.mp4'))
  })
})

describe('truncatePath', () => {
  it('leaves short paths unchanged', () => {
    assert.equal(truncatePath('./download/2023/4/a.jpg'), './download/2023/4/a.jpg')
  })

  it('does not treat dots in directory names as extensions', () => {
    const result = truncatePath(`./download/2023/4/${'b'.repeat(300)}`)
    assert.equal(result.length, 225)
    assert.ok(result.endsWith('bbb'))
  })
})

describe('pending-deletion registry', () => {
  const entry = (n, size = 10) => ({ url: `https://photos.google.com/photo/${n}`, localPath: `./download/2023/4/${n}.jpg`, size })

  it('starts empty when the file is missing', async () => {
    assert.deepEqual(await loadRegistry(path.join(tmpDir, 'none.json')), [])
  })

  it('keeps a single entry when the same url is upserted twice', async () => {
    const file = path.join(tmpDir, 'dedup.json')
    await upsertPending(file, entry('a', 10))
    await upsertPending(file, entry('a', 20))
    const entries = await loadRegistry(file)
    assert.equal(entries.length, 1)
    assert.equal(entries[0].size, 20)
    assert.ok(entries[0].downloadedAt)
  })

  it('removes an entry by url', async () => {
    const file = path.join(tmpDir, 'remove.json')
    await upsertPending(file, entry('a'))
    await upsertPending(file, entry('b'))
    await removePending(file, entry('a').url)
    assert.deepEqual((await loadRegistry(file)).map(e => e.url), [entry('b').url])
  })

  it('persists entries across reloads and leaves no temp file', async () => {
    const file = path.join(tmpDir, 'persist.json')
    await upsertPending(file, entry('a'))
    await upsertPending(file, entry('b'))
    const reloaded = JSON.parse(fs.readFileSync(file, 'utf-8'))
    assert.deepEqual(reloaded.map(e => e.url), [entry('a').url, entry('b').url])
    assert.deepEqual(fs.readdirSync(tmpDir).filter(f => f.startsWith('persist.json.')), [])
  })

  it('throws on a corrupt file and does not overwrite it', async () => {
    const file = writeFile('corrupt.json', '{ not json')
    await assert.rejects(loadRegistry(file), /Cannot parse/)
    await assert.rejects(upsertPending(file, entry('a')), /Cannot parse/)
    assert.equal(fs.readFileSync(file, 'utf-8'), '{ not json')
  })

  it('throws when the file is not a JSON array', async () => {
    const file = writeFile('object.json', '{}')
    await assert.rejects(loadRegistry(file), /not a JSON array/)
  })
})

describe('deletion log', () => {
  const url = n => `https://photos.google.com/photo/${n}`

  it('appends one JSON line per entry with a timestamp', async () => {
    const file = path.join(tmpDir, 'append.log')
    await appendDeletionLog(file, { url: url('a'), localPath: './download/a.jpg', size: 1 })
    await appendDeletionLog(file, { url: url('b'), localPath: './download/b.jpg', size: 2 })
    const lines = fs.readFileSync(file, 'utf-8').trim().split('\n').map(l => JSON.parse(l))
    assert.deepEqual(lines.map(l => l.url), [url('a'), url('b')])
    assert.deepEqual(lines.map(l => l.size), [1, 2])
    assert.ok(lines.every(l => !Number.isNaN(Date.parse(l.deletedAt))))
  })

  it('finds a logged url and misses an unknown one', async () => {
    const file = path.join(tmpDir, 'lookup.log')
    await appendDeletionLog(file, { url: url('a'), localPath: './download/a.jpg', size: 1 })
    assert.equal(await isTrashed(file, url('a')), true)
    assert.equal(await isTrashed(file, url('z')), false)
  })

  it('treats a missing log as nothing trashed', async () => {
    assert.equal(await isTrashed(path.join(tmpDir, 'missing.log'), url('a')), false)
  })

  it('ignores a truncated last line', async () => {
    const file = writeFile('partial.log', JSON.stringify({ url: url('a') }) + '\n{"url":"https://pho')
    assert.equal(await isTrashed(file, url('a')), true)
    assert.equal(await isTrashed(file, url('b')), false)
  })
})
