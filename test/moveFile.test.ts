import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { moveFile } from '../src/moveFile.ts'

let tmpDir: string
before(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movefile-test-'))
})
after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

const write = (name: string, content: string): string => {
  const file = path.join(tmpDir, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  return file
}

const exdev = (): Promise<void> =>
  Promise.reject(Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' }))

describe('moveFile', () => {
  it('moves a file', async () => {
    const source = write('simple-src.txt', 'abc')
    const destination = path.join(tmpDir, 'simple-dst.txt')
    await moveFile(source, destination)
    assert.equal(fs.readFileSync(destination, 'utf-8'), 'abc')
    assert.equal(fs.existsSync(source), false)
  })

  it('creates the destination folder', async () => {
    const source = write('mkdir-src.txt', 'abc')
    const destination = path.join(tmpDir, 'a', 'b', 'c', 'mkdir-dst.txt')
    await moveFile(source, destination)
    assert.equal(fs.readFileSync(destination, 'utf-8'), 'abc')
  })

  it('refuses to overwrite with overwrite: false, leaving the source intact', async () => {
    const source = write('refuse-src.txt', 'new')
    const destination = write('refuse-dst.txt', 'old')
    await assert.rejects(moveFile(source, destination, { overwrite: false }), { code: 'EEXIST' })
    assert.equal(fs.readFileSync(source, 'utf-8'), 'new')
    assert.equal(fs.readFileSync(destination, 'utf-8'), 'old')
  })

  it('overwrites by default', async () => {
    const source = write('over-src.txt', 'new')
    const destination = write('over-dst.txt', 'old')
    await moveFile(source, destination)
    assert.equal(fs.readFileSync(destination, 'utf-8'), 'new')
    assert.equal(fs.existsSync(source), false)
  })

  it('falls back to copy and delete on EXDEV', async () => {
    const source = write('exdev-src.txt', 'abc')
    const destination = path.join(tmpDir, 'exdev', 'exdev-dst.txt')
    await moveFile(source, destination, {}, { rename: exdev })
    assert.equal(fs.readFileSync(destination, 'utf-8'), 'abc')
    assert.equal(fs.existsSync(source), false)
  })

  it('does not overwrite on EXDEV with overwrite: false, keeping both files', async () => {
    const source = write('exdev2-src.txt', 'new')
    const destination = write('exdev2-dst.txt', 'old')
    await assert.rejects(moveFile(source, destination, { overwrite: false }, { rename: exdev }), { code: 'EEXIST' })
    assert.equal(fs.readFileSync(source, 'utf-8'), 'new')
    assert.equal(fs.readFileSync(destination, 'utf-8'), 'old')
  })

  it('rethrows an error that is not EXDEV', async () => {
    const source = write('other-src.txt', 'abc')
    const destination = path.join(tmpDir, 'other-dst.txt')
    const failing = (): Promise<void> => Promise.reject(Object.assign(new Error('no'), { code: 'EACCES' }))
    await assert.rejects(moveFile(source, destination, {}, { rename: failing }), { code: 'EACCES' })
    assert.equal(fs.existsSync(source), true)
  })

  it('removes the partial destination and keeps the source when the copy fails halfway', async () => {
    const source = write('partial-src.txt', 'abc')
    const destination = path.join(tmpDir, 'partial-dst.txt')
    const halfCopy = (from: string, to: string): Promise<void> => {
      fs.writeFileSync(to, 'a')
      return Promise.reject(Object.assign(new Error(`ENOSPC copying ${from}`), { code: 'ENOSPC' }))
    }
    await assert.rejects(moveFile(source, destination, {}, { rename: exdev, copyFile: halfCopy }), { code: 'ENOSPC' })
    assert.equal(fs.existsSync(destination), false)
    assert.equal(fs.readFileSync(source, 'utf-8'), 'abc')
  })
})
