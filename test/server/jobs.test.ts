import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Jobs } from '../../src/server/jobs.ts'
import type { ProfileStore } from '../../src/server/profiles.ts'
import { readState } from '../../src/server/webState.ts'
import { behave, createData, fakeScripts, file, hasStarted, startedWith, waitUntil } from './helpers.ts'

let dir: string
let store: ProfileStore
let jobs: Jobs

beforeEach(async () => {
  ;({ dir, store } = await createData('anna', 'papo'))
  jobs = new Jobs({ store, scripts: fakeScripts })
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const summary = { sequences: { found: 1, photos: 4, incomplete: [] }, deletion: null }

const runToEnd = async (name: string, behaviour: object) => {
  behave(store, name, behaviour)
  await jobs.start(name, 'run')
  await jobs.settled(name)
  return jobs.status(name)
}

describe('outcome of a run', () => {
  it('is completed with its summary, and the profile is linked', async () => {
    const status = await runToEnd('anna', {
      events: [
        { type: 'phase', phase: 'download' },
        { type: 'visited', count: 7 },
        { type: 'summary', summary }
      ]
    })
    assert.equal(status.activity, null)
    assert.equal(status.login, 'linked')
    assert.equal(status.lastRun?.outcome, 'completed')
    assert.equal(status.lastRun?.visited, 7)
    assert.deepEqual(status.lastRun?.summary, summary)
  })

  it('is failed on any other exit code', async () => {
    const status = await runToEnd('anna', { exitCode: 1, events: [{ type: 'summary', summary }] })
    assert.equal(status.lastRun?.outcome, 'failed')
    assert.equal(status.lastRun?.summary, null)
    assert.equal(status.login, 'unknown')
  })

  it('is session-invalid on exit code 3, and the login is expired', async () => {
    const status = await runToEnd('anna', { exitCode: 3 })
    assert.equal(status.lastRun?.outcome, 'session-invalid')
    assert.equal(status.login, 'expired')
  })
})

describe('a search', () => {
  const result = { photo: { id: 'abc', url: 'https://photos.google.com/photo/abc', label: 'Foto - 1 gen 2015' } }

  it('keeps the proposed photo until it is dropped', async () => {
    behave(store, 'anna', { events: [{ type: 'search', result }] })
    await jobs.start('anna', 'search')
    assert.equal(jobs.busy('anna'), true)
    await jobs.settled('anna')
    assert.equal(jobs.busy('anna'), false)
    assert.deepEqual((await jobs.status('anna')).lastSearch?.search, result)
    await jobs.dropProposal('anna')
    assert.equal((await jobs.status('anna')).lastSearch?.search, null)
    assert.equal((await jobs.status('anna')).lastSearch?.outcome, 'completed')
  })
})

describe('a run under way', () => {
  it('shows phase, visited items and log, and keeps the outcome of a search apart', async () => {
    behave(store, 'anna', {
      output: 'Starting from: somewhere',
      waitFor: 'go',
      events: [
        { type: 'phase', phase: 'deletion' },
        { type: 'visited', count: 2 }
      ]
    })
    await jobs.start('anna', 'run', true)
    await waitUntil(async () => (await jobs.status('anna')).activity?.visited === 2)
    assert.deepEqual((await jobs.status('anna')).activity, {
      kind: 'run',
      status: 'running',
      phase: 'deletion',
      visited: 2,
      deleteAfterDownload: true
    })
    assert.equal(await jobs.logTail('anna'), 'Starting from: somewhere')
    assert.deepEqual(startedWith(store, 'anna').argv, ['--delete-after-download'])
    fs.writeFileSync(file(store, 'anna', 'go'), '')
    await jobs.settled('anna')

    behave(store, 'anna', { output: 'searching' })
    await jobs.start('anna', 'search')
    await jobs.settled('anna')
    assert.equal(await jobs.logTail('anna'), 'Starting from: somewhere')
    assert.equal(await jobs.logTail('anna', 'search'), 'searching')
    assert.equal((await jobs.status('anna')).lastRun?.deleteAfterDownload, true)
  })

  it('keeps only the last lines of a long log, rewritten at every run', async () => {
    await runToEnd('anna', { output: Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n') })
    const tail = (await jobs.logTail('anna')).split('\n')
    assert.equal(tail.length, 200)
    assert.equal(tail.at(-1), 'line 299')
    await runToEnd('anna', { output: 'second run' })
    assert.equal(await jobs.logTail('anna'), 'second run')
  })
})

describe('two profiles', () => {
  it('write only in their own folders', async () => {
    behave(store, 'anna', { output: 'of anna', waitFor: 'go' })
    behave(store, 'papo', { output: 'of papo', waitFor: 'go' })
    await jobs.start('anna', 'run', true)
    await jobs.start('papo', 'run')
    await waitUntil(() => hasStarted(store, 'anna') && hasStarted(store, 'papo'))
    for (const name of ['anna', 'papo']) fs.writeFileSync(file(store, name, 'go'), '')
    await Promise.all([jobs.settled('anna'), jobs.settled('papo')])

    assert.equal(await jobs.logTail('anna'), 'of anna')
    assert.equal(await jobs.logTail('papo'), 'of papo')
    assert.deepEqual(startedWith(store, 'papo').argv, [])
    assert.equal((await readState(store.folder('anna'))).lastRun?.deleteAfterDownload, true)
    assert.equal((await readState(store.folder('papo'))).lastRun?.deleteAfterDownload, false)
    assert.deepEqual(fs.readdirSync(dir).sort(), ['profiles', 'profiles.json'])
  })
})

// a child that stays until release() is called for its profile
const hold = (name: string) => behave(store, name, { waitFor: 'go' })
const release = (name: string) => fs.writeFileSync(file(store, name, 'go'), '')

const activity = async (name: string) => (await jobs.status(name)).activity

describe('the queue', () => {
  beforeEach(async () => {
    for (const name of ['carla', 'dario']) await store.add(name, { salt: 'aa', hash: 'bb' })
    for (const name of ['anna', 'papo', 'carla', 'dario']) hold(name)
    await jobs.start('anna', 'run')
    await jobs.start('papo', 'search')
  })
  afterEach(async () => {
    for (const name of ['anna', 'papo', 'carla', 'dario']) {
      await jobs.dequeue(name)
      release(name)
      await jobs.settled(name)
    }
  })

  it('holds the third activity at the default limit of two, and starts it by itself', async () => {
    await jobs.start('carla', 'run')
    await jobs.start('dario', 'run')
    assert.equal((await activity('carla'))?.status, 'queued')
    assert.equal((await activity('carla'))?.position, 1)
    assert.equal((await activity('dario'))?.position, 2)
    assert.equal((await readState(store.folder('carla'))).activity?.status, 'queued')
    assert.equal(hasStarted(store, 'carla'), false)

    release('anna')
    await waitUntil(() => hasStarted(store, 'carla'))
    assert.equal((await activity('carla'))?.status, 'running')
    assert.equal((await activity('carla'))?.position, undefined)
    assert.equal((await activity('dario'))?.position, 1)
    assert.equal(hasStarted(store, 'dario'), false)
  })

  it('lets a queued request leave, so that it never starts', async () => {
    await jobs.start('carla', 'run')
    await jobs.start('dario', 'run')
    assert.equal(await jobs.dequeue('carla'), true)
    assert.equal(await activity('carla'), null)
    assert.equal((await readState(store.folder('carla'))).activity, null)
    assert.equal((await activity('dario'))?.position, 1)

    release('anna')
    await waitUntil(() => hasStarted(store, 'dario'))
    assert.equal(hasStarted(store, 'carla'), false)
  })

  it('does not take a running activity out', async () => {
    assert.equal(await jobs.dequeue('anna'), false)
    assert.equal((await activity('anna'))?.status, 'running')
  })

  it('refuses a second activity of the same profile, running or queued', async () => {
    assert.equal(await jobs.start('anna', 'run'), false)
    assert.equal(await jobs.start('anna', 'search'), false)
    const [first, second] = await Promise.all([jobs.start('carla', 'run'), jobs.start('carla', 'run')])
    assert.deepEqual([first, second], [true, false])
    assert.equal((await activity('carla'))?.position, 1)
  })

  it('follows the configured limit', async () => {
    const one = new Jobs({ store, scripts: fakeScripts, maxConcurrent: 1 })
    await one.start('carla', 'run')
    await one.start('dario', 'run')
    assert.equal((await one.status('dario')).activity?.status, 'queued')
    release('carla')
    release('dario')
    await one.settled('carla')
    await one.settled('dario')
    assert.equal((await one.status('dario')).lastRun?.outcome, 'completed')
  })
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('stopping', () => {
  const startHeld = async (name: string, behaviour: object = {}) => {
    behave(store, name, { waitFor: 'go', ...behaviour })
    await jobs.start(name, 'run')
    await waitUntil(() => hasStarted(store, name))
  }

  beforeEach(() => {
    jobs = new Jobs({ store, scripts: fakeScripts, killTimeoutMs: 500 })
  })
  afterEach(async () => {
    await jobs.shutdown()
  })

  it('interrupts the run with SIGTERM', async () => {
    await startHeld('anna')
    assert.equal(await jobs.stop('anna'), 'stopping')
    await jobs.settled('anna')
    assert.equal((await jobs.status('anna')).lastRun?.outcome, 'interrupted')
    assert.equal(alive(startedWith(store, 'anna').pid), false)
  })

  it('kills a child that ignores SIGTERM, after the timeout', async () => {
    await startHeld('anna', { ignoreSigterm: true })
    const before = Date.now()
    await jobs.stop('anna')
    await jobs.settled('anna')
    assert.ok(Date.now() - before >= 500)
    assert.equal((await jobs.status('anna')).lastRun?.outcome, 'interrupted')
    assert.equal(alive(startedWith(store, 'anna').pid), false)
    assert.match(await jobs.logTail('anna'), /SIGTERM ignored/)
  })

  it('interrupts a run stopped while it was starting', async () => {
    behave(store, 'anna', { waitFor: 'go' })
    const started = jobs.start('anna', 'run')
    assert.equal(await jobs.stop('anna'), 'stopping')
    await started
    await jobs.settled('anna')
    assert.equal((await jobs.status('anna')).lastRun?.outcome, 'interrupted')
  })

  it('is refused while items are being moved to the trash', async () => {
    await startHeld('anna', { events: [{ type: 'phase', phase: 'deletion' }] })
    await waitUntil(async () => (await jobs.status('anna')).activity?.phase === 'deletion')
    assert.equal(await jobs.stop('anna'), 'deleting')
    assert.equal(alive(startedWith(store, 'anna').pid), true)
  })

  it('has nothing to do for an idle profile', async () => {
    assert.equal(await jobs.stop('anna'), 'idle')
  })

  it('on shutdown interrupts everything, deletions included, and drops the queue', async () => {
    await store.add('carla', { salt: 'aa', hash: 'bb' })
    await startHeld('anna', { events: [{ type: 'phase', phase: 'deletion' }] })
    await startHeld('papo')
    behave(store, 'carla', {})
    await jobs.start('carla', 'run')
    await jobs.shutdown()
    assert.equal((await jobs.status('anna')).lastRun?.outcome, 'interrupted')
    assert.equal((await jobs.status('papo')).lastRun?.outcome, 'interrupted')
    assert.equal((await readState(store.folder('carla'))).activity, null)
    assert.equal(hasStarted(store, 'carla'), false)
    assert.equal(await jobs.start('carla', 'run'), false)
  })
})

describe('recovery after the server was killed', () => {
  const activity = { kind: 'run', phase: 'download', visited: 5, deleteAfterDownload: false }

  it('shows the run as interrupted, drops the queued one and resumes nothing', async () => {
    fs.writeFileSync(
      file(store, 'anna', 'web-state.json'),
      JSON.stringify({ login: 'linked', activity: { ...activity, status: 'running' } })
    )
    fs.writeFileSync(
      file(store, 'papo', 'web-state.json'),
      JSON.stringify({ login: 'linked', activity: { ...activity, status: 'queued' } })
    )
    await jobs.recover()
    const anna = await jobs.status('anna')
    assert.equal(anna.activity, null)
    assert.equal(anna.lastRun?.outcome, 'interrupted')
    assert.equal(anna.lastRun?.visited, 5)
    assert.equal(anna.login, 'linked')
    assert.deepEqual(await readState(store.folder('papo')), {
      login: 'linked',
      activity: null,
      lastRun: null,
      lastSearch: null
    })
    assert.equal(hasStarted(store, 'anna') || hasStarted(store, 'papo'), false)
  })

  it('removes the lock files of the browser, dangling links included', async () => {
    const session = file(store, 'anna', 'session')
    fs.mkdirSync(session)
    fs.writeFileSync(path.join(session, 'Cookies'), 'x')
    fs.writeFileSync(path.join(session, 'SingletonCookie'), 'x')
    fs.symlinkSync('old-host-123', path.join(session, 'SingletonLock'))
    fs.symlinkSync('/tmp/gone/SingletonSocket', path.join(session, 'SingletonSocket'))
    await jobs.recover()
    assert.deepEqual(fs.readdirSync(session), ['Cookies'])
  })
})
