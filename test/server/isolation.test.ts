import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { behave, file, hasStarted, waitUntil } from './helpers.ts'
import { startServer } from './http.ts'
import type { TestServer } from './http.ts'

// "anna" sends requests built by hand to read or command the profile "papo"
describe('a user of another profile', () => {
  const photo = 'https://photos.google.com/photo/papo-photo'
  let server: TestServer
  let anna: string
  let papo: string
  let papoFiles: () => string[][]

  before(async () => {
    server = await startServer(['anna', 'papo'], { waitMs: 100 })
    anna = await server.login('anna')
    papo = await server.login('papo')
    fs.mkdirSync(file(server.store, 'papo', 'session'))
    fs.writeFileSync(file(server.store, 'papo', 'session/Cookies'), 'x')
    fs.writeFileSync(file(server.store, 'papo', '.lastdone'), photo)
    behave(server.store, 'papo', { waitFor: 'go', output: 'log of papo' })
    await server.call('POST /api/run', { cookie: papo, body: {} })
    await waitUntil(() => hasStarted(server.store, 'papo'))
    papoFiles = () =>
      ['.lastdone', 'web-state.json', 'last-run.log'].map(name => [
        name,
        fs.readFileSync(file(server.store, 'papo', name), 'utf-8')
      ])
  })
  after(async () => {
    await server.close()
  })

  const crafted = async (route: string, body?: object) => {
    const [method, path] = route.split(' ') as [string, string]
    const query = `${path}${path.includes('?') ? '&' : '?'}name=papo&profile=papo`
    return server.call(`${method} ${query}`, { cookie: anna, body: { name: 'papo', profile: 'papo', ...body } })
  }

  const leaks = (text: string) => ['papo-photo', 'log of papo'].filter(secret => text.includes(secret))

  it('does not get its state, log or files', async () => {
    for (const route of ['GET /api/status', 'GET /api/log', 'GET /api/link/frame?after=0']) {
      const answer = await crafted(route)
      assert.equal(answer.status, 200, route)
      assert.deepEqual(leaks(answer.text), [], route)
    }
    assert.equal((await crafted('GET /api/status')).data.activity, null)
    for (const path of [
      '/api/status/papo',
      '/api/profiles/papo',
      '/profiles/papo/.lastdone',
      '/profiles/papo/last-run.log',
      '/..%2f..%2fprofiles%2fpapo%2f.lastdone'
    ]) {
      const answer = await server.call(`GET ${path}`, { cookie: anna })
      assert.equal(answer.status, 404, path)
      assert.deepEqual(leaks(answer.text), [], path)
    }
  })

  it('has no effect on it with any command', async () => {
    const before = papoFiles()
    const commands: [string, object?][] = [
      ['POST /api/stop'],
      ['POST /api/start-point', { url: 'https://photos.google.com/photo/other' }],
      ['POST /api/start-point/confirm', { id: 'papo-photo' }],
      ['POST /api/start-point/reject'],
      ['POST /api/run', { deleteAfterDownload: true, confirmed: true }],
      ['POST /api/search'],
      ['POST /api/link'],
      ['POST /api/link/input', { kind: 'text', text: 'entra' }],
      ['POST /api/link/cancel']
    ]
    for (const [route, body] of commands) assert.deepEqual(leaks((await crafted(route, body)).text), [], route)
    assert.deepEqual(papoFiles(), before)
    assert.equal((await server.call('GET /api/status', { cookie: papo })).data.activity?.status, 'running')
  })

  it('does not get the images of its Google login, nor type in its browser', async () => {
    fs.writeFileSync(file(server.store, 'papo', 'go'), '')
    await server.jobs.settled('papo')
    await server.call('POST /api/link', { cookie: papo, body: {} })
    await waitUntil(async () => !!(await server.call('GET /api/link/frame?after=0', { cookie: papo })).data.data)
    await crafted('POST /api/link/cancel')
    await crafted('POST /api/link/input', { kind: 'text', text: 'entra' })
    assert.equal((await crafted('GET /api/link/frame?after=0')).data.data, null)
    assert.equal(server.linking.active('papo'), true)
  })

  it('cannot use a made-up access for it', async () => {
    for (const cookie of ['access=papo', `${anna}; access=papo`, 'name=papo']) {
      const answer = await server.call('GET /api/status', { cookie })
      assert.notEqual(answer.data.name, 'papo', cookie)
      assert.deepEqual(leaks(answer.text), [], cookie)
    }
  })
})
