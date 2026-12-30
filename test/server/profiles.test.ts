import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isValidName, ProfileStore } from '../../src/server/profiles.ts'

const password = { salt: 'aa', hash: 'bb' }
let dir: string
let store: ProfileStore

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profiles-test-'))
  store = new ProfileStore(dir)
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const mode = (file: string) => fs.statSync(file).mode & 0o777

describe('isValidName', () => {
  it('accepts lowercase letters, digits and hyphens up to 32 characters', () => {
    for (const name of ['anna', 'papo', '1', 'anna-2', 'a'.repeat(32)]) assert.equal(isValidName(name), true, name)
  })

  it('refuses every other name', () => {
    for (const name of [
      '',
      '-anna',
      'Anna',
      'andrè',
      'a b',
      'a_b',
      '.',
      '..',
      '../papo',
      'a/b',
      'a'.repeat(33),
      'a\n'
    ]) {
      assert.equal(isValidName(name), false, JSON.stringify(name))
    }
  })
})

describe('ProfileStore', () => {
  it('creates the profile, its folder and the file, readable only by the owner', async () => {
    await store.add('anna', password)
    assert.deepEqual(await store.get('anna'), { name: 'anna', ...password })
    assert.equal(mode(store.file), 0o600)
    assert.equal(mode(store.folder('anna')), 0o700)
    assert.equal(mode(path.join(dir, 'profiles')), 0o700)
  })

  it('refuses a name leading out of the profiles folder, without creating any file', async () => {
    await assert.rejects(store.add('../papo', password), /Invalid profile name/)
    assert.deepEqual(fs.readdirSync(dir), [])
    assert.throws(() => store.folder('..'), /Invalid profile name/)
  })

  it('refuses a duplicate and leaves the profile unchanged', async () => {
    await store.add('anna', password)
    await assert.rejects(store.add('anna', { salt: 'cc', hash: 'dd' }), /already exists/)
    assert.deepEqual(await store.list(), [{ name: 'anna', ...password }])
  })

  it('uses a working folder already there without changing its files', async () => {
    const folder = path.join(dir, 'profiles', 'papo')
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, '.lastdone'), 'https://photos.google.com/photo/abc')
    await store.add('papo', password)
    assert.equal(fs.readFileSync(path.join(folder, '.lastdone'), 'utf-8'), 'https://photos.google.com/photo/abc')
  })

  it('removes the profile and keeps its folder', async () => {
    await store.add('anna', password)
    fs.writeFileSync(path.join(store.folder('anna'), 'photo.jpg'), 'x')
    await store.remove('anna')
    assert.equal(await store.get('anna'), null)
    assert.equal(fs.existsSync(path.join(store.folder('anna'), 'photo.jpg')), true)
  })

  it('refuses to change or remove a missing profile', async () => {
    await assert.rejects(store.setPassword('anna', password), /does not exist/)
    await assert.rejects(store.remove('anna'), /does not exist/)
  })

  it('reads the file again when another process changes it', async () => {
    const server = new ProfileStore(dir)
    assert.deepEqual(await server.list(), [])
    await store.add('anna', password)
    assert.equal((await server.list()).length, 1)
    await store.setPassword('anna', { salt: 'cc', hash: 'dd' })
    assert.equal((await server.get('anna'))?.hash, 'dd')
    await store.remove('anna')
    assert.deepEqual(await server.list(), [])
  })

  it('stops on a corrupt file instead of overwriting it', async () => {
    fs.writeFileSync(store.file, '{ broken')
    await assert.rejects(store.add('anna', password), /Cannot parse/)
    assert.equal(fs.readFileSync(store.file, 'utf-8'), '{ broken')
  })
})
