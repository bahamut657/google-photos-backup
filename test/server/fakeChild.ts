// Stands for a run or a search in the tests of the jobs: it behaves as told by fake.json in its working folder
// and records there how it was started.

import fs from 'node:fs'
import { report } from '../../src/events.ts'
import type { RunEvent } from '../../src/events.ts'

interface Behaviour {
  events?: RunEvent[]
  output?: string
  // exit once this file exists
  waitFor?: string
  exitCode?: number
  ignoreSigterm?: boolean
}

const behaviour = (fs.existsSync('fake.json') ? JSON.parse(fs.readFileSync('fake.json', 'utf-8')) : {}) as Behaviour

if (behaviour.ignoreSigterm) process.on('SIGTERM', () => console.log('SIGTERM ignored'))
fs.writeFileSync('started.json', JSON.stringify({ pid: process.pid, argv: process.argv.slice(2) }))
console.log(behaviour.output ?? 'fake run')
for (const event of behaviour.events ?? []) report(event)

const exit = () => {
  process.exitCode = behaviour.exitCode ?? 0
}

if (behaviour.waitFor === undefined) exit()
else {
  const timer = setInterval(() => {
    if (!fs.existsSync(behaviour.waitFor!)) return
    clearInterval(timer)
    exit()
  }, 20)
}
