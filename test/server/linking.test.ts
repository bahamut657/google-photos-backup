import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { LinkingOptions } from '../../src/server/linking.ts'
import { readState } from '../../src/server/webState.ts'
import { behave, file, waitUntil } from './helpers.ts'
import { startServer } from './http.ts'
import type { TestServer } from './http.ts'

let server: TestServer
let anna: string
let papo: string

const setup = async (options: Partial<LinkingOptions> = {}) => {
  server = await startServer(['anna', 'papo'], options)
  anna = await server.login('anna')
  papo = await server.login('papo')
}
afterEach(async () => {
  await server.close()
})

const post = (cookie: string, path: string, body: object = {}) => server.call(`POST ${path}`, { cookie, body })
const get = async (cookie: string, path: string) => (await server.call(`GET ${path}`, { cookie })).data
const image = (data: string | null | undefined) => Buffer.from(data ?? '', 'base64').toString()

// the first image newer than "after"
const nextImage = async (cookie: string, after = 0) => {
  let frame = await get(cookie, `/api/link/frame?after=${after}`)
  await waitUntil(async () => {
    if (frame.data) return true
    frame = await get(cookie, `/api/link/frame?after=${after}`)
    return false
  })
  return { seq: frame.seq!, text: image(frame.data) }
}

describe('the Google login', () => {
  it('shows the browser, forwards the commands and links the profile', async () => {
    await setup()
    assert.equal((await post(anna, '/api/link', { narrow: true })).data.linking, true)
    const open = await nextImage(anna)
    assert.equal(open.text, 'open --narrow')

    assert.equal((await post(anna, '/api/link/input', { kind: 'click', x: 10, y: 20 })).status, 200)
    const click = await nextImage(anna, open.seq)
    assert.equal(click.text, 'click')

    await post(anna, '/api/link/input', { kind: 'text', text: 'entra' })
    await waitUntil(async () => (await get(anna, '/api/status')).linking === false)
    assert.equal((await get(anna, '/api/status')).login, 'linked')
    assert.deepEqual(await get(anna, `/api/link/frame?after=${click.seq}`), {
      active: false,
      seq: click.seq,
      data: null,
      result: 'linked'
    })
  })

  it('answers without an image when none is new for a while', async () => {
    await setup({ waitMs: 100 })
    await post(anna, '/api/link')
    const { seq } = await nextImage(anna)
    const frame = await get(anna, `/api/link/frame?after=${seq}`)
    assert.deepEqual(frame, { active: true, seq, data: null, result: null })
  })

  it('refuses commands that are not on the list', async () => {
    await setup()
    await post(anna, '/api/link')
    for (const body of [
      {},
      { kind: 'goto', url: 'https://example.com' },
      { kind: 'key', key: 'F12' },
      { kind: 'click', x: -1, y: 1 },
      { kind: 'click', x: '1', y: 1 },
      { kind: 'text', text: 'x'.repeat(501) }
    ]) {
      assert.equal((await post(anna, '/api/link/input', body)).status, 400, JSON.stringify(body))
    }
  })

  it('is not linked when given up, and closes the browser', async () => {
    await setup()
    await post(anna, '/api/link')
    await nextImage(anna)
    fs.mkdirSync(file(server.store, 'anna', 'session'))
    fs.writeFileSync(file(server.store, 'anna', 'session/Cookies'), 'x')
    const status = (await post(anna, '/api/link/cancel')).data
    assert.equal(status.linking, false)
    assert.equal(status.login, 'none')
    assert.equal((await get(anna, '/api/link/frame?after=0')).result, 'closed')
    assert.equal((await post(anna, '/api/link/input', { kind: 'back' })).status, 409)
  })

  it('closes after too long without commands, and each command starts the count again', async () => {
    await setup({ idleMs: 1200, waitMs: 100 })
    await post(anna, '/api/link')
    await nextImage(anna)
    for (let i = 0; i < 4; i++) {
      await new Promise(resolve => setTimeout(resolve, 400))
      assert.equal((await post(anna, '/api/link/input', { kind: 'back' })).status, 200)
    }
    await waitUntil(async () => (await get(anna, '/api/status')).linking === false)
    assert.equal((await get(anna, '/api/link/frame?after=0')).result, 'timeout')
  })

  it('belongs to the profile that opened it only', async () => {
    await setup({ waitMs: 100 })
    await post(anna, '/api/link')
    await nextImage(anna)
    assert.deepEqual(await get(papo, '/api/link/frame?after=0&name=anna'), {
      active: false,
      seq: 0,
      data: null,
      result: null
    })
    assert.equal((await post(papo, '/api/link/input', { kind: 'text', text: 'entra', name: 'anna' })).status, 409)
    await post(papo, '/api/link/cancel', { name: 'anna' })
    assert.equal((await get(anna, '/api/status')).linking, true)
    assert.equal((await readState(server.store.folder('anna'))).login, 'none')
  })

  it('never runs together with a run or a search of the same profile', async () => {
    await setup()
    fs.mkdirSync(file(server.store, 'anna', 'session'))
    fs.writeFileSync(file(server.store, 'anna', 'session/Cookies'), 'x')
    fs.writeFileSync(file(server.store, 'anna', '.lastdone'), 'https://photos.google.com/photo/abc')
    behave(server.store, 'anna', { waitFor: 'go' })

    await post(anna, '/api/run')
    const refused = await post(anna, '/api/link')
    assert.equal(refused.status, 409)
    assert.match(refused.data.error!, /in corso o in coda/)
    fs.writeFileSync(file(server.store, 'anna', 'go'), '')
    await server.jobs.settled('anna')

    assert.equal((await post(anna, '/api/link')).status, 200)
    for (const route of ['/api/run', '/api/search']) {
      const answer = await post(anna, route)
      assert.equal(answer.status, 409, route)
      assert.match(answer.data.error!, /collegamento/)
    }
    assert.equal((await post(anna, '/api/start-point', { url: 'https://photos.google.com/photo/z' })).status, 409)
    // the other profile is not affected
    assert.equal(server.jobs.busy('papo'), false)
    await post(anna, '/api/link/cancel')
    assert.equal(server.jobs.busy('anna'), false)
  })

  it('leaves no trace of what is typed in the data folder', async () => {
    await setup()
    await post(anna, '/api/link')
    const { seq } = await nextImage(anna)
    const secret = 'prova-segreta-93kd'
    await post(anna, '/api/link/input', { kind: 'text', text: secret })
    assert.equal((await nextImage(anna, seq)).text, `text of ${secret.length}`)
    await post(anna, '/api/link/cancel')

    const files = fs.readdirSync(server.dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    assert.ok(files.length > 0)
    for (const entry of files) {
      const content = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf-8')
      assert.equal(content.includes(secret), false, entry.name)
    }
  })
})
