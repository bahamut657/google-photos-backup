import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isSequenceTile,
  assertStartNotTrashed,
  checkStartPhoto,
  cleanUrl,
  idsInMarkup,
  isGroupMenuText,
  parseArgs,
  verifyDownload,
  buildFallbackPath,
  truncatePath,
  loadRegistry,
  upsertPending,
  removePending,
  appendDeletionLog,
  isTrashed,
  splitByRecheck,
  photoIdFromLink,
  compareSelection,
  assertTileMatches,
  parseSelectionCount,
  isPhotoId,
  buildSequenceEntry,
  missingSequenceIds,
  entryIds,
  recheckSequence,
  parseGroupCount,
  checkSequenceTrash,
  applySequenceMarks,
  parseThumbnails,
  grownSequenceEntry,
  planCompletion,
  completedSequenceEntry,
  isStripOf
} from '../src/deletion.ts'

let tmpDir: string
before(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deletion-test-'))
})
after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

const writeFile = (name: string, content: string) => {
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
  const entry = (n: string, size = 10) => ({
    url: `https://photos.google.com/photo/${n}`,
    localPath: `./download/2023/4/${n}.jpg`,
    size
  })

  it('starts empty when the file is missing', async () => {
    assert.deepEqual(await loadRegistry(path.join(tmpDir, 'none.json')), [])
  })

  it('keeps a single entry when the same url is upserted twice', async () => {
    const file = path.join(tmpDir, 'dedup.json')
    await upsertPending(file, entry('a', 10))
    await upsertPending(file, entry('a', 20))
    const entries = await loadRegistry(file)
    assert.equal(entries.length, 1)
    assert.equal(entries[0]?.size, 20)
    assert.ok(entries[0]?.downloadedAt)
  })

  it('removes an entry by url', async () => {
    const file = path.join(tmpDir, 'remove.json')
    await upsertPending(file, entry('a'))
    await upsertPending(file, entry('b'))
    await removePending(file, entry('a').url)
    assert.deepEqual(
      (await loadRegistry(file)).map(e => e.url),
      [entry('b').url]
    )
  })

  it('persists entries across reloads and leaves no temp file', async () => {
    const file = path.join(tmpDir, 'persist.json')
    await upsertPending(file, entry('a'))
    await upsertPending(file, entry('b'))
    const reloaded = JSON.parse(fs.readFileSync(file, 'utf-8')) as { url: string }[]
    assert.deepEqual(
      reloaded.map(e => e.url),
      [entry('a').url, entry('b').url]
    )
    assert.deepEqual(
      fs.readdirSync(tmpDir).filter(f => f.startsWith('persist.json.')),
      []
    )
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
  const url = (n: string) => `https://photos.google.com/photo/${n}`

  it('appends one JSON line per entry with a timestamp', async () => {
    const file = path.join(tmpDir, 'append.log')
    await appendDeletionLog(file, { url: url('a'), localPath: './download/a.jpg', size: 1 })
    await appendDeletionLog(file, { url: url('b'), localPath: './download/b.jpg', size: 2 })
    const lines = fs
      .readFileSync(file, 'utf-8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l) as { url: string; size: number; deletedAt: string })
    assert.deepEqual(
      lines.map(l => l.url),
      [url('a'), url('b')]
    )
    assert.deepEqual(
      lines.map(l => l.size),
      [1, 2]
    )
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

describe('splitByRecheck', () => {
  const entry = (n: string) => ({ url: `https://photos.google.com/photo/${n}`, localPath: `${n}.jpg`, size: 1 })
  const urls = (list: { url: string }[]) => list.map(e => e.url)

  it('puts every entry in toSelect when all pass', async () => {
    const entries = [entry('a'), entry('b')]
    const result = await splitByRecheck(entries, () => true)
    assert.deepEqual(urls(result.toSelect), urls(entries))
    assert.deepEqual(result.skipped, [])
  })

  it('puts every entry in skipped when all fail', async () => {
    const entries = [entry('a'), entry('b')]
    const result = await splitByRecheck(entries, () => false)
    assert.deepEqual(result.toSelect, [])
    assert.deepEqual(urls(result.skipped), urls(entries))
  })

  it('splits a mixed registry, keeping the order of each part', async () => {
    const entries = [entry('a'), entry('b'), entry('c'), entry('d')]
    const passing = new Set([entry('b').url, entry('d').url])
    const result = await splitByRecheck(entries, e => passing.has(e.url))
    assert.deepEqual(urls(result.toSelect), [entry('b').url, entry('d').url])
    assert.deepEqual(urls(result.skipped), [entry('a').url, entry('c').url])
  })

  it('returns two empty lists for an empty registry', async () => {
    const result = await splitByRecheck([], () => true)
    assert.deepEqual(result, { toSelect: [], skipped: [] })
  })
})

describe('photoIdFromLink', () => {
  it('reads the id from a photo URL with or without /u/N/', () => {
    assert.equal(photoIdFromLink('https://photos.google.com/photo/AbC123'), 'AbC123')
    assert.equal(photoIdFromLink('https://photos.google.com/u/0/photo/AbC123'), 'AbC123')
  })

  it('ignores query strings and hashes', () => {
    assert.equal(photoIdFromLink('https://photos.google.com/photo/AbC123?x=1#y'), 'AbC123')
  })

  it('returns null for links without a photo id', () => {
    assert.equal(photoIdFromLink('https://photos.google.com/album/AbC123'), null)
    assert.equal(photoIdFromLink('https://photos.google.com/photo/'), null)
    assert.equal(photoIdFromLink(undefined), null)
    assert.equal(photoIdFromLink(null), null)
  })
})

describe('compareSelection', () => {
  it('matches equal sets in any order', () => {
    assert.deepEqual(compareSelection(['a', 'b', 'c'], ['c', 'a', 'b']), {
      result: 'match',
      toDeselect: [],
      toSelect: []
    })
  })

  it('matches two empty sets', () => {
    assert.deepEqual(compareSelection([], []), { result: 'match', toDeselect: [], toSelect: [] })
  })

  it('does not match equal counts with different ids', () => {
    const result = compareSelection(['a', 'x'], ['a', 'b'])
    assert.equal(result.result, 'mismatch')
    assert.deepEqual(result.toDeselect, ['x'])
    assert.deepEqual(result.toSelect, ['b'])
  })

  it('lists extra selected ids to deselect', () => {
    const result = compareSelection(['a', 'b', 'x'], ['a', 'b'])
    assert.equal(result.result, 'mismatch')
    assert.deepEqual(result.toDeselect, ['x'])
    assert.deepEqual(result.toSelect, [])
  })

  it('lists missing selected ids to select', () => {
    const result = compareSelection(['a'], ['a', 'b', 'c'])
    assert.equal(result.result, 'mismatch')
    assert.deepEqual(result.toDeselect, [])
    assert.deepEqual(result.toSelect, ['b', 'c'])
  })

  it('does not match when a selected tile id is unreadable', () => {
    const result = compareSelection(['a', null], ['a'])
    assert.equal(result.result, 'mismatch')
    assert.deepEqual(result.toDeselect, [])
    assert.deepEqual(result.toSelect, [])
  })

  it('does not match when the selection is not empty but the registry is', () => {
    const result = compareSelection(['a'], [])
    assert.equal(result.result, 'mismatch')
    assert.deepEqual(result.toDeselect, ['a'])
  })

  it('matches an empty selection against an empty registry', () => {
    assert.equal(compareSelection([], []).result, 'match')
  })
})

describe('assertTileMatches', () => {
  const registryUrl = 'https://photos.google.com/photo/AbC123'

  it('returns the id when the tile is the registry item', () => {
    assert.equal(assertTileMatches('https://photos.google.com/u/0/photo/AbC123', registryUrl), 'AbC123')
  })

  it('throws when the tile is a different photo', () => {
    assert.throws(() => assertTileMatches('https://photos.google.com/photo/Zzz999', registryUrl), /does not match/)
  })

  it('throws when the tile link is malformed', () => {
    assert.throws(
      () => assertTileMatches('https://photos.google.com/album/AbC123', registryUrl),
      /tile link has no photo id/
    )
    assert.throws(() => assertTileMatches(null, registryUrl), /tile link has no photo id/)
  })
})

describe('parseSelectionCount', () => {
  it('reads the singular Italian count', () => {
    assert.equal(parseSelectionCount('1 elemento selezionato'), 1)
  })
  it('reads the plural Italian count', () => {
    assert.equal(parseSelectionCount('5 elementi selezionati'), 5)
  })
  it('reads the English count and returns 0 when the bar mentions no selection', () => {
    assert.equal(parseSelectionCount('12 selected'), 12)
    assert.equal(parseSelectionCount('Tieni premuto MAIUSC'), 0)
    assert.equal(parseSelectionCount(undefined), 0)
  })
})

describe('isPhotoId', () => {
  it('accepts the ids of Google Photos items', () => {
    assert.equal(isPhotoId('AF1QipOvkgxnlhgELDxcF0u2UNxw8whQdWs2E_TgQgUS'), true)
    assert.equal(isPhotoId('AF1QipPRTOLdgOAxV3-_WNcwqS69uTqRfmMKaLlVoXDx'), true)
  })
  it('rejects empty, null and values that could break a CSS selector', () => {
    assert.equal(isPhotoId(''), false)
    assert.equal(isPhotoId(null), false)
    assert.equal(isPhotoId(undefined), false)
    assert.equal(isPhotoId('abc"], body'), false)
    assert.equal(isPhotoId('abc/../x'), false)
    assert.equal(isPhotoId('abc def'), false)
  })
})

describe('parseSelectionCount unknown state', () => {
  it('returns null when a selection is mentioned but not counted', () => {
    assert.equal(parseSelectionCount('Selezionati: molti'), null)
    assert.equal(parseSelectionCount('elementi selezionati'), null)
  })
  it('returns 0 when the bar mentions no selection, the normal empty state seen live', () => {
    assert.equal(parseSelectionCount('Premi il punto interrogativo Menu principale Foto Cerca nelle foto Cancella'), 0)
    assert.equal(parseSelectionCount(''), 0)
  })
})

describe('parseSelectionCount empty bar', () => {
  it('reads an explicit empty selection as 0', () => {
    assert.equal(parseSelectionCount('Nessun elemento selezionato'), 0)
    assert.equal(parseSelectionCount('No items selected'), 0)
  })
})

describe('assertStartNotTrashed', () => {
  const url = (n: string) => `https://photos.google.com/photo/${n}`
  it('throws when the start photo is already in the deletion log', async () => {
    const file = path.join(tmpDir, 'start-trashed.log')
    await appendDeletionLog(file, { url: url('a'), localPath: './download/a.jpg', size: 1 })
    await assert.rejects(assertStartNotTrashed(file, url('a')), /moved to the Google Photos trash/)
  })
  it('passes when the start photo is not in the log or the log is missing', async () => {
    const file = path.join(tmpDir, 'start-clean.log')
    await appendDeletionLog(file, { url: url('a'), localPath: './download/a.jpg', size: 1 })
    await assert.doesNotReject(assertStartNotTrashed(file, url('z')))
    await assert.doesNotReject(assertStartNotTrashed(path.join(tmpDir, 'none.log'), url('a')))
  })
})

describe('idsInMarkup', () => {
  it('finds a wanted id as a whole token in a tile', () => {
    const found = idsInMarkup(['<div data-id="AF1QipABCDEF123"></div>'], ['AF1QipABCDEF123'])
    assert.deepEqual([...found], ['AF1QipABCDEF123'])
  })
  it('does not match an id inside a longer string', () => {
    const found = idsInMarkup(['<div data-x="AF1QipABCDEF1234567"></div>'], ['AF1QipABCDEF123'])
    assert.equal(found.size, 0)
  })
  it('finds an id in a photo link href', () => {
    const found = idsInMarkup(['<a href="https://photos.google.com/photo/AF1QipZZ"></a>'], ['AF1QipZZ'])
    assert.equal(found.has('AF1QipZZ'), true)
  })
})

describe('isGroupMenuText', () => {
  it('recognises the burst or group menu in Italian and English', () => {
    assert.equal(isGroupMenuText('Tutte le 16 foto  Solo foto corrente'), true)
    assert.equal(isGroupMenuText('All 16 photos  Only this photo'), true)
  })
  it('does not take an ordinary page or the confirmation dialog for a group menu', () => {
    assert.equal(isGroupMenuText('Sposta nel cestino? Annulla'), false)
    assert.equal(isGroupMenuText('Menu principale Foto Cerca'), false)
    assert.equal(isGroupMenuText(''), false)
  })
})

describe('checkStartPhoto (getProgress)', () => {
  const url = (n: string) => `https://photos.google.com/photo/${n}`
  it('rejects an empty .lastdone', async () => {
    await assert.rejects(checkStartPhoto(path.join(tmpDir, 'none.log'), ''), /Please add the starting link/)
  })
  it('rejects a start photo that is already in the deletion log, with the account index removed', async () => {
    const file = path.join(tmpDir, 'progress-trashed.log')
    await appendDeletionLog(file, { url: url('s'), localPath: './download/s.jpg', size: 1 })
    await assert.rejects(
      checkStartPhoto(file, 'https://photos.google.com/u/0/photo/s\n'),
      /moved to the Google Photos trash/
    )
  })
  it('returns the text of .lastdone when the start photo is not trashed', async () => {
    const file = path.join(tmpDir, 'progress-clean.log')
    const text = url('kept') + '\n'
    assert.equal(await checkStartPhoto(file, text), text)
  })
  it('removes the account index from a url', () => {
    assert.equal(cleanUrl('https://photos.google.com/u/0/photo/x'), 'https://photos.google.com/photo/x')
  })
})

const link = (id: string) => `https://photos.google.com/photo/${id}`
const photo = (id: string, extra = {}) => ({ url: link(id), localPath: `./download/${id}.jpg`, size: 1, ...extra })

describe('buildSequenceEntry', () => {
  it('marks a sequence with every photo verified as complete', () => {
    const entry = buildSequenceEntry({ url: link('a'), total: 3, photos: [photo('a'), photo('b'), photo('c')] })
    assert.equal(entry.url, link('a'))
    assert.deepEqual(entry.sequence, { complete: true, total: 3, photos: [photo('a'), photo('b'), photo('c')] })
  })
  it('is incomplete when a photo is missing, and lists the missing id', () => {
    const entry = buildSequenceEntry({ url: link('a'), total: 3, photos: [photo('a'), photo('c')] })
    assert.equal(entry.sequence.complete, false)
    assert.deepEqual(missingSequenceIds(entry, ['a', 'b', 'c']), ['b'])
  })
  it('is incomplete when the total is null', () => {
    const entry = buildSequenceEntry({ url: link('a'), total: null, photos: [photo('a')] })
    assert.equal(entry.sequence.complete, false)
    assert.equal(entry.sequence.total, null)
  })
  it('does not count a duplicate id twice', () => {
    const entry = buildSequenceEntry({ url: link('a'), total: 2, photos: [photo('a'), photo('a', { size: 2 })] })
    assert.equal(entry.sequence.complete, false)
    assert.deepEqual(entry.sequence.photos, [photo('a', { size: 2 })])
  })
})

describe('upsertPending with sequences', () => {
  const sequence = (url: string, ids: string[]) =>
    buildSequenceEntry({ url: link(url), total: ids.length, photos: ids.map(id => photo(id)) })
  const urls = async (file: string) => (await loadRegistry(file)).map(e => e.url)

  it('replaces an old cover entry with the sequence entry', async () => {
    const file = path.join(tmpDir, 'seq-cover.json')
    await upsertPending(file, photo('cover'))
    await upsertPending(file, photo('other'))
    await upsertPending(file, sequence('cover', ['cover', 'b']))
    assert.deepEqual(await urls(file), [link('other'), link('cover')])
    assert.ok((await loadRegistry(file))[1]?.sequence)
  })
  it('replaces a sequence downloaded again from another of its photos', async () => {
    const file = path.join(tmpDir, 'seq-again.json')
    await upsertPending(file, sequence('a', ['a', 'b', 'c']))
    await upsertPending(file, sequence('b', ['a', 'b', 'c']))
    assert.deepEqual(await urls(file), [link('b')])
  })
  it('keeps the entries of a registry in the previous format', async () => {
    const old = [{ url: link('x'), localPath: './download/x.jpg', size: 1, downloadedAt: '2026-01-01T00:00:00.000Z' }]
    const file = writeFile('seq-old.json', JSON.stringify(old))
    await upsertPending(file, sequence('a', ['a', 'b']))
    const entries = await loadRegistry(file)
    assert.deepEqual(entries[0], old[0])
    assert.equal(entries.length, 2)
    assert.deepEqual(entryIds(entries[0]!), ['x'])
  })
})

describe('recheckSequence', () => {
  const entryOf = (name: string, contents: (string | null)[]) => {
    const photos = contents.map((content, i) => {
      const localPath = path.join(tmpDir, `${name}-${i}.jpg`)
      if (content !== null) fs.writeFileSync(localPath, content)
      return { url: link(`${name}${i}`), localPath, size: 3 }
    })
    return buildSequenceEntry({ url: photos[0]!.url, total: photos.length, photos })
  }
  it('passes when every file is there with its size', async () => {
    assert.deepEqual(await recheckSequence(entryOf('ok', ['abc', 'abc'])), { ok: true, failures: [] })
  })
  it('fails the whole sequence when one file is missing', async () => {
    const result = await recheckSequence(entryOf('gone', ['abc', null]))
    assert.equal(result.ok, false)
    assert.deepEqual(
      result.failures.map(f => f.url),
      [link('gone1')]
    )
  })
  it('fails when one file has another size', async () => {
    const result = await recheckSequence(entryOf('size', ['abc', 'abcd']))
    assert.equal(result.ok, false)
    assert.match(result.failures[0]?.reason as string, /size 4 differs/)
  })
  it('does not pass an incomplete entry whose files are all there', async () => {
    const entry = entryOf('partial', ['abc'])
    entry.sequence.complete = false
    assert.deepEqual(await recheckSequence(entry), { ok: false, failures: [] })
  })
})

describe('parseGroupCount', () => {
  it('reads the Italian and English menu', () => {
    assert.equal(parseGroupCount('Tutte le 16 foto\nSolo foto corrente'), 16)
    assert.equal(parseGroupCount('All 3 photos\nOnly this photo'), 3)
  })
  it('returns null when the number cannot be read', () => {
    assert.equal(parseGroupCount('Solo foto corrente'), null)
    assert.equal(parseGroupCount(null), null)
    assert.equal(parseGroupCount('Tutte le 3 foto Tutte le 4 foto'), null)
  })
})

describe('checkSequenceTrash', () => {
  const entry = buildSequenceEntry({ url: link('a'), total: 3, photos: [photo('a'), photo('b'), photo('c')] })
  it('allows the same ids with the same number', () => {
    assert.deepEqual(checkSequenceTrash(entry, ['c', 'a', 'b'], 3), { ok: true })
  })
  it('refuses a different number', () => {
    assert.equal(checkSequenceTrash(entry, ['a', 'b', 'c'], 4).ok, false)
  })
  it('refuses an unreadable number', () => {
    assert.equal(checkSequenceTrash(entry, ['a', 'b', 'c'], null).ok, false)
  })
  it('refuses the same number of different ids, and reports the new one', () => {
    const result = checkSequenceTrash(entry, ['a', 'b', 'd'], 3)
    assert.equal(result.ok, false)
    assert.deepEqual(result.added, ['d'])
  })
  it('refuses an unreadable id and an incomplete entry', () => {
    assert.equal(checkSequenceTrash(entry, ['a', 'b', 'c', null], 3).ok, false)
    const incomplete = buildSequenceEntry({ url: link('a'), total: 2, photos: [photo('a')] })
    assert.equal(checkSequenceTrash(incomplete, ['a'], 1).ok, false)
  })
})

describe('applySequenceMarks', () => {
  const sequence = buildSequenceEntry({ url: link('s'), total: 2, photos: [photo('s'), photo('t')] })
  it('leaves out a marked cover known as a sequence', () => {
    const result = applySequenceMarks([photo('a')], [sequence], ['a', 's'], ['s'])
    assert.deepEqual(result, { toSelect: [photo('a')], marked: [], unreliable: false })
  })
  it('keeps out of the block a marked cover recorded as a single item', () => {
    const result = applySequenceMarks([photo('a'), photo('cover')], [], ['a', 'cover'], ['cover'])
    assert.deepEqual(result, { toSelect: [photo('a')], marked: [photo('cover')], unreliable: false })
  })
  it('reports the marks as unreliable when a known sequence has none', () => {
    assert.equal(applySequenceMarks([photo('a')], [sequence], ['a', 's'], []).unreliable, true)
  })
  it('changes nothing without sequences', () => {
    const result = applySequenceMarks([photo('a'), photo('b')], [], ['a', 'b'], [])
    assert.deepEqual(result, { toSelect: [photo('a'), photo('b')], marked: [], unreliable: false })
  })
})

describe('parseThumbnails', () => {
  const id = (n: number) => `AF1QipAAAAAAAAAAAAAAAAAAAA${n}`
  const thumb = (label: string, n: number) => ({ label, jslog: `6959; 8:${id(n)}; track:click` })
  it('reads the burst and the similar-photo labels, in position order', () => {
    assert.deepEqual(
      parseThumbnails([
        thumb('Miniatura serie di foto a raffica (2/2 totali)', 2),
        thumb('Miniatura serie di foto a raffica (1/2 totali) - Foto principale', 1)
      ]),
      { total: 2, ids: [id(1), id(2)], cover: id(1) }
    )
    assert.deepEqual(parseThumbnails([thumb('Miniatura della serie di foto simili (2/6in totale)', 2)]), {
      total: 6,
      ids: [id(2)],
      cover: null
    })
  })
  it('takes the cover from its label, not from the position', () => {
    const strip = parseThumbnails([
      thumb('Miniatura della serie di foto simili (1/3in totale)', 1),
      thumb('Miniatura della serie di foto simili (2/3 in totale) - foto di copertina', 2),
      thumb('Miniatura della serie di foto simili (3/3in totale)', 3)
    ])
    assert.equal(strip?.cover, id(2))
    assert.deepEqual(strip?.ids, [id(1), id(2), id(3)])
    assert.equal(parseThumbnails([thumb('(1/2', 1), thumb('(2/2', 2)])?.cover, null)
  })
  it('returns null without thumbnails', () => {
    assert.equal(parseThumbnails([{ label: 'Condividi', jslog: null }]), null)
  })
  it('keeps the total when an id cannot be read, and drops it when the labels disagree', () => {
    assert.deepEqual(parseThumbnails([{ label: '(1/2', jslog: '' }, thumb('(2/2', 2)]), {
      total: 2,
      ids: [id(2)],
      cover: null
    })
    assert.equal(parseThumbnails([thumb('(1/2', 1), thumb('(2/3', 2)])?.total, null)
  })
})

describe('grownSequenceEntry', () => {
  const entry = buildSequenceEntry({ url: link('a'), total: 3, photos: [photo('a'), photo('b'), photo('c')] })
  it('is incomplete when a photo was added and another removed, keeping the verified ones', () => {
    const grown = grownSequenceEntry(entry, ['d'], 3)
    assert.equal(grown?.sequence.complete, false)
    assert.deepEqual(grown?.sequence.photos, entry.sequence.photos)
  })
  it('is incomplete when the total grew but the new id cannot be read', () => {
    assert.equal(grownSequenceEntry(entry, [], 4)?.sequence.complete, false)
  })
  it('returns null when nothing was added', () => {
    assert.equal(grownSequenceEntry(entry, [], 3), null)
    assert.equal(grownSequenceEntry(entry, [], null), null)
  })
})

describe('completion of a sequence', () => {
  const entry = buildSequenceEntry({ url: link('a'), total: 3, photos: [photo('a'), photo('b')] })
  it('keeps the verified photos that a partial strip does not show, and stays incomplete', () => {
    const strip = { total: 3, ids: ['a', 'c'] }
    const { kept, missing } = planCompletion(entry, strip, [])
    assert.deepEqual(kept, [photo('a'), photo('b')])
    assert.deepEqual(missing, ['c'])
    const after = completedSequenceEntry(link('a'), strip, [...kept, photo('c')])
    assert.equal(after.sequence.photos.length, 3)
    assert.equal(after.sequence.complete, false)
  })
  it('drops a photo that a full strip no longer shows', () => {
    const strip = { total: 2, ids: ['a', 'c'] }
    const { kept, missing } = planCompletion(entry, strip, [])
    assert.deepEqual(kept, [photo('a')])
    assert.deepEqual(missing, ['c'])
    assert.equal(completedSequenceEntry(link('a'), strip, [...kept, photo('c')]).sequence.complete, true)
  })
  it('downloads again a photo whose local file is gone', () => {
    const { missing } = planCompletion(entry, { total: 3, ids: ['a', 'b', 'c'] }, [link('b')])
    assert.deepEqual(missing, ['b', 'c'])
  })
})

describe('isStripOf', () => {
  it('takes a strip with an unreadable id as the strip of the photo on screen', () => {
    assert.equal(isStripOf({ total: 3, ids: ['b', 'c'] }, 'a'), true)
    assert.equal(isStripOf({ total: 2, ids: [] }, 'a'), true)
    assert.equal(isStripOf({ total: null, ids: ['b'] }, 'a'), true)
  })
  it('rejects a strip read in full without that photo, and no strip', () => {
    assert.equal(isStripOf({ total: 2, ids: ['b', 'c'] }, 'a'), false)
    assert.equal(isStripOf({ total: 2, ids: ['a', 'c'] }, 'a'), true)
    assert.equal(isStripOf(null, 'a'), false)
  })
})

describe('isSequenceTile', () => {
  it('marks a tile by its sequence label', () => {
    assert.equal(
      isSequenceTile(false, 'Serie di foto simili - Verticale - 12 dic 2026, 18:16:59 - 13 foto in sequenza'),
      true
    )
    assert.equal(
      isSequenceTile(true, 'Serie di foto a raffica - Verticale - 20 dic 2026, 00:23:11 - 4 foto in sequenza'),
      true
    )
    assert.equal(isSequenceTile(false, 'Burst - 3 photos in a sequence'), true)
  })
  it('does not mark a video or an animation that shares the class', () => {
    assert.equal(isSequenceTile(true, 'Video - Verticale - 18 dic 2026, 19:28:33'), false)
    assert.equal(isSequenceTile(true, 'Video - Orizzontale - 15 dic 2026, 20:30:14'), false)
    assert.equal(isSequenceTile(true, 'Animazione - Foto - Verticale - 12 dic 2026, 18:17:11'), false)
    assert.equal(isSequenceTile(true, 'Animation - Photo - Portrait'), false)
  })
  it('keeps the class as a sign for an unknown label, and does not mark a plain photo', () => {
    assert.equal(isSequenceTile(true, 'Some unknown label'), true)
    assert.equal(isSequenceTile(true, null), true)
    assert.equal(isSequenceTile(false, 'Foto - Orizzontale - 20 dic 2026, 09:22:26'), false)
  })
})
