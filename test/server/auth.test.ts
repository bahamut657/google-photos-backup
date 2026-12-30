import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { accessLifetimeMs, Auth, blockMs, hashPassword, verifyPassword } from '../../src/server/auth.ts'
import { ProfileStore } from '../../src/server/profiles.ts'

let dir: string
let store: ProfileStore
let auth: Auth
let clock: number

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-test-'))
  store = new ProfileStore(dir)
  await store.add('anna', await hashPassword('segreta'))
  await store.add('papo', await hashPassword('altra'))
  clock = 1_000_000
  auth = new Auth(store, () => clock)
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const enter = async (name = 'anna', password = 'segreta') => {
  const result = await auth.login(name, password)
  assert.ok(result.ok)
  return result.token
}

const failTimes = async (times: number) => {
  for (let i = 0; i < times; i++) assert.deepEqual(await auth.login('anna', 'no'), { ok: false, reason: 'invalid' })
}

describe('password hashes', () => {
  it('are salted and verify only the right password', async () => {
    const first = await hashPassword('segreta')
    const second = await hashPassword('segreta')
    assert.notEqual(first.salt, second.salt)
    assert.notEqual(first.hash, second.hash)
    assert.equal(await verifyPassword('segreta', first), true)
    assert.equal(await verifyPassword('Segreta', first), false)
  })

  it('leave no password in the profiles file', () => {
    const content = fs.readFileSync(store.file, 'utf-8')
    assert.equal(content.includes('segreta'), false)
    assert.equal(content.includes('altra'), false)
  })
})

describe('access', () => {
  it('lets the right password into its own profile', async () => {
    assert.equal(await auth.profileOf(await enter()), 'anna')
  })

  it('refuses a wrong password, the password of another profile and an unknown profile', async () => {
    for (const [name, password] of [
      ['anna', 'no'],
      ['anna', 'altra'],
      ['nessuno', 'segreta']
    ] as const) {
      assert.deepEqual(await auth.login(name, password), { ok: false, reason: 'invalid' })
    }
  })

  it('refuses a missing or unknown access', async () => {
    assert.equal(await auth.profileOf(undefined), null)
    assert.equal(await auth.profileOf('made-up'), null)
  })

  it('expires after 7 days', async () => {
    const token = await enter()
    clock += accessLifetimeMs - 1
    assert.equal(await auth.profileOf(token), 'anna')
    clock += 1
    assert.equal(await auth.profileOf(token), null)
  })

  it('ends on logout', async () => {
    const token = await enter()
    auth.logout(token)
    assert.equal(await auth.profileOf(token), null)
  })

  it('lets a profile created meanwhile in without a restart', async () => {
    await new ProfileStore(dir).add('nuovo', await hashPassword('x'))
    assert.equal(await auth.profileOf(await enter('nuovo', 'x')), 'nuovo')
  })
})

describe('repeated wrong passwords', () => {
  it('block the profile for 60 seconds, right password included', async () => {
    await failTimes(5)
    assert.deepEqual(await auth.login('anna', 'segreta'), { ok: false, reason: 'blocked' })
    clock += blockMs - 1
    assert.deepEqual(await auth.login('anna', 'segreta'), { ok: false, reason: 'blocked' })
    clock += 1
    await enter()
  })

  it('count only when consecutive', async () => {
    await failTimes(4)
    await enter()
    await failTimes(4)
    await enter()
  })

  it('start counting again once the block is over', async () => {
    await failTimes(5)
    clock += blockMs
    await failTimes(4)
    await enter()
  })

  it('cannot get past the limit by being sent together', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => auth.login('anna', 'no')))
    assert.equal(results.filter(r => !r.ok && r.reason === 'blocked').length, 3)
  })

  it('leave open accesses and other profiles alone', async () => {
    const token = await enter()
    await failTimes(5)
    assert.equal(await auth.profileOf(token), 'anna')
    await enter('papo', 'altra')
  })
})

describe('accesses after the administrator acts', () => {
  it('are closed by a new password', async () => {
    const token = await enter()
    const other = await enter('papo', 'altra')
    await store.setPassword('anna', await hashPassword('nuova'))
    assert.equal(await auth.profileOf(token), null)
    assert.equal(await auth.profileOf(other), 'papo')
  })

  it('are closed by the removal of the profile', async () => {
    const token = await enter()
    await store.remove('anna')
    assert.equal(await auth.profileOf(token), null)
  })
})
