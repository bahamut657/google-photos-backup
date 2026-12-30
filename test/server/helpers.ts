// A data folder with some profiles, and the fake child processes that stand for runs and searches.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProfileStore } from '../../src/server/profiles.ts'

const fakeChild = fileURLToPath(new URL('./fakeChild.ts', import.meta.url))
export const fakeScripts = { run: fakeChild, search: fakeChild }

export const createData = async (...names: string[]) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-test-'))
  const store = new ProfileStore(dir)
  for (const name of names) await store.add(name, { salt: 'aa', hash: 'bb' })
  return { dir, store }
}

export const file = (store: ProfileStore, name: string, fileName: string) => path.join(store.folder(name), fileName)

export const behave = (store: ProfileStore, name: string, behaviour: object) =>
  fs.writeFileSync(file(store, name, 'fake.json'), JSON.stringify(behaviour))

export const waitUntil = async (condition: () => boolean | Promise<boolean>): Promise<void> => {
  const deadline = Date.now() + 15000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('condition not reached in time')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

export const hasStarted = (store: ProfileStore, name: string) => fs.existsSync(file(store, name, 'started.json'))

export const startedWith = (store: ProfileStore, name: string) =>
  JSON.parse(fs.readFileSync(file(store, name, 'started.json'), 'utf-8')) as { pid: number; argv: string[] }
