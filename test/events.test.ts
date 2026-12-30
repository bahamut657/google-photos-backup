import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'

// a process that reports one event, with or without an IPC channel to its parent
const script = `
  import { report } from ${JSON.stringify(new URL('../src/events.ts', import.meta.url).href)}
  report({ type: 'visited', count: 1 })
  console.log('after')
`

const run = (ipc: boolean): Promise<{ code: number | null; output: string; messages: unknown[] }> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), '--input-type=module', '--eval', script],
      { stdio: ipc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'] }
    )
    let output = ''
    const messages: unknown[] = []
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.on('message', message => messages.push(message))
    child.on('error', reject)
    child.on('close', code => resolve({ code, output, messages }))
  })

describe('report', () => {
  it('does nothing without a parent process', async () => {
    assert.deepEqual(await run(false), { code: 0, output: 'after\n', messages: [] })
  })

  it('sends the event to the parent process', async () => {
    assert.deepEqual(await run(true), { code: 0, output: 'after\n', messages: [{ type: 'visited', count: 1 }] })
  })
})
