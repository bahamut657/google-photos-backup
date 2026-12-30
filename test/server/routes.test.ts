import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { behave, file, hasStarted, startedWith, waitUntil } from './helpers.ts'
import { origin, password, startServer } from './http.ts'
import type { TestServer } from './http.ts'

const photo = 'https://photos.google.com/photo/abc'

let server: TestServer
let cookie: string

beforeEach(async () => {
  server = await startServer(['anna', 'papo'])
  cookie = await server.login('anna')
})
afterEach(async () => {
  await server.close()
})

const post = (path: string, body: object = {}) => server.call(`POST ${path}`, { cookie, body })
const status = async () => (await server.call('GET /api/status', { cookie })).data

// linked to Google and with a starting point, ready for a run
const makeReady = () => {
  fs.mkdirSync(file(server.store, 'anna', 'session'))
  fs.writeFileSync(file(server.store, 'anna', 'session/Cookies'), 'x')
  fs.writeFileSync(file(server.store, 'anna', '.lastdone'), photo)
}

describe('access', () => {
  it('lists the names of the profiles to anybody', async () => {
    assert.deepEqual((await server.call('GET /api/profiles')).data, { names: ['anna', 'papo'] })
  })

  it('sets a cookie that only travels over HTTPS and stays out of reach of the page', async () => {
    const answer = await server.call('POST /api/login', { body: { name: 'anna', password: password('anna') } })
    const header = answer.headers.get('set-cookie') ?? ''
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=604800'])
      assert.match(header, new RegExp(flag))
  })

  it('refuses a wrong password, then blocks after five of them', async () => {
    for (let i = 0; i < 5; i++) {
      const answer = await server.call('POST /api/login', { body: { name: 'papo', password: 'no' } })
      assert.equal(answer.status, 401)
      assert.equal(answer.headers.get('set-cookie'), null)
    }
    const blocked = await server.call('POST /api/login', { body: { name: 'papo', password: password('papo') } })
    assert.equal(blocked.status, 429)
    assert.match(blocked.data.error!, /aspetta/)
  })

  it('refuses every request for data and every command without a valid access', async () => {
    makeReady()
    const routes = [
      'GET /api/status',
      'GET /api/log',
      'POST /api/start-point',
      'POST /api/start-point/confirm',
      'POST /api/start-point/reject',
      'POST /api/search',
      'POST /api/run',
      'POST /api/stop',
      'POST /api/logout'
    ]
    for (const route of routes) {
      for (const bad of [undefined, 'access=made-up']) {
        const answer = await server.call(route, { cookie: bad, body: { url: photo } })
        assert.equal(answer.status, 401, route)
        assert.deepEqual(Object.keys(answer.data), ['error'])
      }
    }
    assert.equal(server.jobs.busy('anna'), false)
  })

  it('ends with the logout', async () => {
    assert.match((await post('/api/logout')).headers.get('set-cookie') ?? '', /Max-Age=0/)
    assert.equal((await server.call('GET /api/status', { cookie })).status, 401)
  })
})

describe('requests from other sites', () => {
  it('are refused even with a valid access, saying which address to use', async () => {
    makeReady()
    for (const other of ['https://example.com', 'http://foto.casa.lan', 'null', null]) {
      const answer = await server.call('POST /api/run', { cookie, origin: other, body: {} })
      assert.equal(answer.status, 403, String(other))
      assert.match(answer.data.error!, new RegExp(origin))
    }
    assert.equal(server.jobs.busy('anna'), false)
  })
})

describe('files of the page', () => {
  it('are served with the security headers', async () => {
    const answer = await server.call('GET /')
    assert.equal(answer.status, 200)
    assert.match(answer.headers.get('content-security-policy') ?? '', /default-src 'self'/)
    assert.equal(answer.headers.get('x-content-type-options'), 'nosniff')
  })

  it('are the only files served', async () => {
    for (const path of ['/profiles.json', '/..%2fprofiles.json', '/public/index.html', '/api/nothing']) {
      assert.equal((await server.call(`GET ${path}`, { cookie })).status, 404, path)
    }
  })
})

describe('the profile page', () => {
  it('tells what is missing before a run', async () => {
    assert.equal((await status()).login, 'none')
    assert.equal((await status()).startPoint?.state, 'missing')
    assert.equal((await post('/api/run')).status, 409)
    assert.equal((await post('/api/search')).status, 409)
    fs.writeFileSync(file(server.store, 'anna', '.lastdone'), photo)
    assert.match((await post('/api/run')).data.error!, /collega/)
    assert.equal(server.jobs.busy('anna'), false)
  })

  it('takes a folder copied with its session as linked', async () => {
    makeReady()
    assert.equal((await status()).login, 'linked')
  })

  it('saves a pasted address and refuses an invalid one', async () => {
    const saved = await post('/api/start-point', { url: 'https://photos.google.com/u/1/photo/ABC' })
    assert.deepEqual(saved.data.startPoint, { state: 'ok', url: 'https://photos.google.com/photo/ABC' })
    const refused = await post('/api/start-point', { url: 'https://photos.google.com/album/1' })
    assert.equal(refused.status, 400)
    assert.match(refused.data.error!, /photos\.google\.com\/photo\//)
    assert.equal((await status()).startPoint?.url, 'https://photos.google.com/photo/ABC')
  })

  it('proposes the oldest photo, which counts only once confirmed', async () => {
    makeReady()
    const found = { id: 'old', url: 'https://photos.google.com/photo/old', label: 'Foto - 1 gen 2015' }
    behave(server.store, 'anna', { events: [{ type: 'search', result: { photo: found } }] })
    const search = async () => {
      assert.equal((await post('/api/search')).status, 200)
      await server.jobs.settled('anna')
    }

    await search()
    assert.deepEqual((await status()).lastSearch?.search?.photo, found)
    assert.equal((await status()).startPoint?.url, photo)
    await post('/api/start-point/reject')
    assert.equal((await status()).lastSearch?.search, null)
    assert.equal((await status()).startPoint?.url, photo)
    assert.equal((await post('/api/start-point/confirm', { id: 'old' })).status, 409)

    await search()
    assert.equal((await post('/api/start-point/confirm', { id: 'other' })).status, 409)
    assert.equal((await post('/api/start-point/confirm', { id: 'old' })).data.startPoint?.url, found.url)
  })

  it('does not start a run from a .lastdone that is not the address of a photo', async () => {
    makeReady()
    for (const text of ['garbage', 'https://example.com/x', 'https://photos.google.com/']) {
      fs.writeFileSync(file(server.store, 'anna', '.lastdone'), text)
      assert.equal((await status()).startPoint?.state, 'invalid', text)
      const answer = await post('/api/run')
      assert.equal(answer.status, 409, text)
      assert.match(answer.data.error!, /punto di partenza/)
    }
    assert.equal(server.jobs.busy('anna'), false)
  })

  it('does not start a run from a photo in the trash', async () => {
    makeReady()
    fs.writeFileSync(file(server.store, 'anna', 'deleted.log'), JSON.stringify({ url: photo }) + '\n')
    assert.equal((await status()).startPoint?.state, 'trashed')
    assert.match((await post('/api/run')).data.error!, /cestino/)
    assert.equal(server.jobs.busy('anna'), false)
  })
})

describe('runs', () => {
  beforeEach(() => {
    makeReady()
    behave(server.store, 'anna', { waitFor: 'go' })
  })

  const release = async () => {
    fs.writeFileSync(file(server.store, 'anna', 'go'), '')
    await server.jobs.settled('anna')
  }

  it('start without deletion unless asked', async () => {
    assert.equal((await post('/api/run')).status, 200)
    await waitUntil(() => hasStarted(server.store, 'anna'))
    assert.deepEqual(startedWith(server.store, 'anna').argv, [])
    await release()
  })

  it('refuse deletion without the confirmation', async () => {
    for (const confirmed of [undefined, false, 'true']) {
      const answer = await post('/api/run', { deleteAfterDownload: true, confirmed })
      assert.equal(answer.status, 400)
    }
    assert.equal(server.jobs.busy('anna'), false)
    assert.equal(hasStarted(server.store, 'anna'), false)
  })

  it('delete when asked and confirmed', async () => {
    assert.equal((await post('/api/run', { deleteAfterDownload: true, confirmed: true })).status, 200)
    await waitUntil(() => hasStarted(server.store, 'anna'))
    assert.deepEqual(startedWith(server.store, 'anna').argv, ['--delete-after-download'])
    await release()
  })

  it('are only one per profile, and block changes to the starting point', async () => {
    await post('/api/run')
    assert.equal((await post('/api/run')).status, 409)
    assert.equal((await post('/api/search')).status, 409)
    assert.equal((await post('/api/start-point', { url: photo })).status, 409)
    assert.equal((await status()).activity?.status, 'running')
    await release()
  })

  it('can be stopped, and show their log', async () => {
    await post('/api/run')
    await waitUntil(() => hasStarted(server.store, 'anna'))
    assert.equal((await post('/api/stop')).status, 200)
    await server.jobs.settled('anna')
    assert.equal((await status()).lastRun?.outcome, 'interrupted')
    assert.equal((await server.call('GET /api/log', { cookie })).data.run, 'fake run')
  })

  it('cannot be stopped while moving items to the trash', async () => {
    behave(server.store, 'anna', { waitFor: 'go', events: [{ type: 'phase', phase: 'deletion' }] })
    await post('/api/run', { deleteAfterDownload: true, confirmed: true })
    await waitUntil(async () => (await status()).activity?.phase === 'deletion')
    const answer = await post('/api/stop')
    assert.equal(answer.status, 409)
    assert.match(answer.data.error!, /cestino/)
    await release()
  })

  it('propose a new login after finding the session expired', async () => {
    behave(server.store, 'anna', { exitCode: 3 })
    await post('/api/run')
    await server.jobs.settled('anna')
    assert.equal((await status()).login, 'expired')
    assert.equal((await status()).startPoint?.url, photo)
  })
})
