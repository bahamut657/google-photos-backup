import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parsePhotoUrl, readStartPoint, saveStartPoint } from '../../src/server/startPoint.ts'

const photo = 'https://photos.google.com/photo/AF1Qip_a-1'

let folder: string
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'start-test-'))
})
afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true })
})

const lastDone = () => fs.readFileSync(path.join(folder, '.lastdone'), 'utf-8')

describe('parsePhotoUrl', () => {
  it('accepts a photo of the library, with or without the account index', () => {
    for (const input of [
      photo,
      `  ${photo}\n`,
      `${photo}/`,
      `${photo}?pli=1#x`,
      'https://photos.google.com/u/1/photo/AF1Qip_a-1'
    ]) {
      assert.equal(parsePhotoUrl(input), photo, input)
    }
  })

  it('refuses albums, shared links, other hosts and everything else', () => {
    for (const input of [
      '',
      'AF1Qip_a-1',
      'https://photos.google.com/',
      'https://photos.google.com/album/AL1/photo/AF1Qip_a-1',
      'https://photos.google.com/share/AF1/photo/AF1Qip_a-1',
      'https://photos.google.com/u/1/album/AL1',
      'https://photos.app.goo.gl/abc123',
      'https://example.com/photo/AF1Qip_a-1',
      'https://photos.google.com.example.com/photo/AF1Qip_a-1',
      'https://photos.google.com@example.com/photo/AF1Qip_a-1',
      'https://user@photos.google.com/photo/AF1Qip_a-1',
      'https://photos.google.com:8443/photo/AF1Qip_a-1',
      'http://photos.google.com/photo/AF1Qip_a-1',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://photos.google.com/photo/a%20b',
      'https://photos.google.com/photo/a/b'
    ]) {
      assert.equal(parsePhotoUrl(input), null, input)
    }
  })
})

describe('saveStartPoint', () => {
  it('writes the clean address', async () => {
    assert.equal(await saveStartPoint(folder, 'https://photos.google.com/u/1/photo/AF1Qip_a-1'), 'saved')
    assert.equal(lastDone(), photo)
    assert.deepEqual(fs.readdirSync(folder), ['.lastdone'])
  })

  it('keeps the previous one when the address is not valid', async () => {
    await saveStartPoint(folder, photo)
    assert.equal(await saveStartPoint(folder, 'https://example.com/photo/zz'), 'invalid')
    assert.equal(lastDone(), photo)
  })

  it('refuses a photo that a run moved to the trash', async () => {
    fs.writeFileSync(path.join(folder, 'deleted.log'), JSON.stringify({ url: photo }) + '\n')
    assert.equal(await saveStartPoint(folder, 'https://photos.google.com/u/1/photo/AF1Qip_a-1'), 'trashed')
    assert.equal(fs.existsSync(path.join(folder, '.lastdone')), false)
  })
})

describe('readStartPoint', () => {
  it('reports a missing or empty one', async () => {
    assert.deepEqual(await readStartPoint(folder), { state: 'missing', url: null })
    fs.writeFileSync(path.join(folder, '.lastdone'), '\n')
    assert.deepEqual(await readStartPoint(folder), { state: 'missing', url: null })
  })

  it('reports a text that is not the address of a photo', async () => {
    for (const text of ['garbage', 'https://example.com/x', 'https://photos.google.com/']) {
      fs.writeFileSync(path.join(folder, '.lastdone'), text)
      assert.deepEqual(await readStartPoint(folder), { state: 'invalid', url: null }, text)
    }
  })

  it('reads the one saved by a run', async () => {
    fs.writeFileSync(path.join(folder, '.lastdone'), 'https://photos.google.com/u/1/photo/AF1Qip_a-1\n')
    assert.deepEqual(await readStartPoint(folder), { state: 'ok', url: photo })
  })

  it('reports one that is in the trash', async () => {
    await saveStartPoint(folder, photo)
    fs.writeFileSync(path.join(folder, 'deleted.log'), JSON.stringify({ url: photo }) + '\n')
    assert.deepEqual(await readStartPoint(folder), { state: 'trashed', url: photo })
  })
})
