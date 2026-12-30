import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyPassword } from '../../src/server/auth.ts'
import { ProfileStore } from '../../src/server/profiles.ts'

const cli = fileURLToPath(new URL('../../src/server/profileCli.ts', import.meta.url))
let dir: string

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-test-'))
})
after(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const run = (args: string[], input = '', dataDir = dir): Promise<{ code: number | null; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), cli, ...args], {
      env: { ...process.env, DATA_DIR: dataDir }
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.on('error', reject)
    child.on('close', code => resolve({ code, output }))
    child.stdin.end(input)
  })

// the tests share the data folder and run in order, as an administrator would
describe('npm run profile', () => {
  const stored = () => new ProfileStore(dir).get('anna')

  it('adds a profile with the password read from stdin, without printing it', async () => {
    const { code, output } = await run(['add', 'anna'], 'password-uno\n')
    assert.equal(code, 0, output)
    assert.equal(output.includes('password-uno'), false)
    const profile = await stored()
    assert.ok(profile)
    assert.equal(await verifyPassword('password-uno', profile), true)
  })

  it('refuses to add it again and keeps the password', async () => {
    const before = await stored()
    const { code, output } = await run(['add', 'anna'], 'password-due\n')
    assert.equal(code, 1)
    assert.match(output, /already exists/)
    assert.equal(output.includes('password-due'), false)
    assert.deepEqual(await stored(), before)
  })

  it('refuses an invalid name and an empty password', async () => {
    assert.match((await run(['add', '../papo'], 'x\n')).output, /Invalid profile name/)
    assert.match((await run(['add', 'papo'], '\n')).output, /cannot be empty/)
    assert.deepEqual(fs.readdirSync(path.join(dir, 'profiles')), ['anna'])
  })

  it('does not take a password from the arguments', async () => {
    const { code, output } = await run(['add', 'papo', 'password-tre'])
    assert.equal(code, 1)
    assert.match(output, /Usage/)
    assert.equal(output.includes('password-tre'), false)
  })

  it('changes the password without printing it', async () => {
    const { code, output } = await run(['passwd', 'anna'], 'password-quattro\n')
    assert.equal(code, 0, output)
    assert.equal(output.includes('password-quattro'), false)
    const profile = await stored()
    assert.ok(profile)
    assert.equal(await verifyPassword('password-quattro', profile), true)
  })

  it('lists the profiles by name only', async () => {
    assert.deepEqual(await run(['list']), { code: 0, output: 'anna\n' })
  })

  it('removes a profile and keeps its folder', async () => {
    const photo = path.join(dir, 'profiles', 'anna', 'photo.jpg')
    fs.writeFileSync(photo, 'x')
    const { code, output } = await run(['remove', 'anna'])
    assert.equal(code, 0, output)
    assert.equal(await stored(), null)
    assert.equal(fs.existsSync(photo), true)
  })

  it('needs the data folder', async () => {
    const { code, output } = await run(['list'], '', '')
    assert.equal(code, 1)
    assert.match(output, /DATA_DIR/)
  })
})
