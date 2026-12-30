import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../../src/server/config.ts'

const env = { PUBLIC_URL: 'https://foto.casa.lan', DATA_DIR: '/data' }

describe('loadConfig', () => {
  it('reads the settings, with their defaults', () => {
    assert.deepEqual(loadConfig(env), {
      dataDir: '/data',
      origin: 'https://foto.casa.lan',
      secure: true,
      listenAddress: '127.0.0.1',
      port: 8080,
      maxConcurrent: 2
    })
    assert.equal(loadConfig({ ...env, PUBLIC_URL: 'https://foto.casa.lan:8443/' }).origin, 'https://foto.casa.lan:8443')
    assert.equal(loadConfig({ ...env, MAX_CONCURRENT_RUNS: '1' }).maxConcurrent, 1)
  })

  it('allows HTTP only for localhost, without the Secure cookie', () => {
    assert.equal(loadConfig({ ...env, PUBLIC_URL: 'http://localhost:8080' }).secure, false)
  })

  it('refuses a missing or unencrypted public address, naming the setting', () => {
    for (const url of [
      undefined,
      '',
      'foto.casa.lan',
      'http://foto.casa.lan',
      'http://127.0.0.1',
      'https://casa.lan/foto'
    ]) {
      assert.throws(() => loadConfig({ ...env, PUBLIC_URL: url }), /PUBLIC_URL/, String(url))
    }
  })

  it('refuses other missing or wrong settings', () => {
    assert.throws(() => loadConfig({ ...env, DATA_DIR: '' }), /DATA_DIR/)
    assert.throws(() => loadConfig({ ...env, MAX_CONCURRENT_RUNS: '0' }), /MAX_CONCURRENT_RUNS/)
    assert.throws(() => loadConfig({ ...env, PORT: 'x' }), /PORT/)
  })
})

describe('the server', () => {
  it('ends at once without a valid public address', () => {
    const server = fileURLToPath(new URL('../../src/server/index.ts', import.meta.url))
    for (const PUBLIC_URL of ['', 'http://foto.casa.lan']) {
      const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), server], {
        env: { ...process.env, ...env, PUBLIC_URL },
        encoding: 'utf-8',
        timeout: 20000
      })
      assert.equal(result.status, 1)
      assert.match(result.stderr, /PUBLIC_URL/)
    }
  })
})
