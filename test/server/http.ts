// The server of the tests: real handler, store, accesses and jobs, with fake child processes.

import fs from 'node:fs'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { Auth, hashPassword } from '../../src/server/auth.ts'
import { Jobs } from '../../src/server/jobs.ts'
import type { Status } from '../../src/server/jobs.ts'
import type { StartPoint } from '../../src/server/startPoint.ts'
import { Linking } from '../../src/server/linking.ts'
import type { Frame, LinkingOptions } from '../../src/server/linking.ts'
import { createHandler } from '../../src/server/routes.ts'
import { createData, fakeScripts } from './helpers.ts'

export const origin = 'https://foto.casa.lan'
export const password = (name: string) => `password-di-${name}`

// the fields of the answers of the API
export type Data = Partial<Status> &
  Partial<Omit<Frame, 'data'>> & {
    error?: string
    name?: string
    names?: string[]
    startPoint?: StartPoint
    run?: string
    linking?: boolean
    data?: string | null
  }

export interface Answer {
  status: number
  headers: Headers
  text: string
  // the parsed body, {} when it is not JSON
  data: Data
}

export interface Call {
  cookie?: string | undefined
  // null sends no Origin at all
  origin?: string | null
  body?: unknown
}

const fakeLogin = fileURLToPath(new URL('./fakeLogin.ts', import.meta.url))

export const startServer = async (names: string[], link: Partial<LinkingOptions> = {}) => {
  const { dir, store } = await createData()
  for (const name of names) await store.add(name, await hashPassword(password(name)))
  const jobs = new Jobs({ store, scripts: fakeScripts, killTimeoutMs: 500 })
  const auth = new Auth(store)
  const linking = new Linking({ store, jobs, script: fakeLogin, waitMs: 500, killTimeoutMs: 500, ...link })
  const server = http.createServer(createHandler({ config: { origin, secure: true }, store, auth, jobs, linking }))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const call = async (route: string, options: Call = {}): Promise<Answer> => {
    const [method, path] = route.split(' ') as [string, string]
    const headers: Record<string, string> = {}
    if (options.cookie) headers.cookie = options.cookie
    if (method !== 'GET' && options.origin !== null) headers.origin = options.origin ?? origin
    const response = await fetch(base + path, {
      method,
      headers,
      // fetch refuses a body on a GET
      ...(options.body === undefined || method === 'GET' ? {} : { body: JSON.stringify(options.body) })
    })
    const text = await response.text()
    let data = {}
    try {
      data = JSON.parse(text) as Data
    } catch {
      // a file of the page
    }
    return { status: response.status, headers: response.headers, text, data }
  }

  const login = async (name: string): Promise<string> => {
    const answer = await call('POST /api/login', { body: { name, password: password(name) } })
    if (answer.status !== 200) throw new Error(`login of ${name} failed: ${answer.text}`)
    return (answer.headers.get('set-cookie') ?? '').split(';')[0]!
  }

  const close = async () => {
    await linking.shutdown()
    await jobs.shutdown()
    server.close()
    server.closeAllConnections()
    fs.rmSync(dir, { recursive: true, force: true })
  }

  return { dir, store, jobs, linking, base, call, login, close }
}

export type TestServer = Awaited<ReturnType<typeof startServer>>
