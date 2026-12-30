// The API and the files of the web page. The profile always comes from the access: no request, apart from the
// login, names one.

import fsP from 'node:fs/promises'
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorCode, errorMessage } from '../deletion.ts'
import { userDataDir } from '../config.ts'
import { loginViewports } from '../loginMessages.ts'
import type { LoginInput } from '../loginMessages.ts'
import { accessLifetimeMs } from './auth.ts'
import type { Auth } from './auth.ts'
import type { ServerConfig } from './config.ts'
import type { Jobs, Status } from './jobs.ts'
import type { Linking } from './linking.ts'
import type { ProfileStore } from './profiles.ts'
import { readStartPoint, saveStartPoint } from './startPoint.ts'
import type { SaveResult } from './startPoint.ts'

export interface Services {
  config: Pick<ServerConfig, 'origin' | 'secure'>
  store: ProfileStore
  auth: Auth
  jobs: Jobs
  linking: Linking
}

const publicDir = fileURLToPath(new URL('./public', import.meta.url))

// the only files served: nothing of the data folder can be reached through a path
const staticFiles: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' }
}

const securityHeaders = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
}

const cookieName = 'access'
const maxBody = 16 * 1024

// A refusal with its message for the page
class Refusal extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Body = Record<string, unknown>

interface Context {
  name: string
  body: Body
  query: URLSearchParams
}

const accessToken = (request: IncomingMessage): string | undefined => {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, value] = part.trim().split('=')
    if (key === cookieName) return value
  }
  return undefined
}

const readBody = async (request: IncomingMessage): Promise<Body> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > maxBody) throw new Refusal(413, 'Richiesta troppo grande.')
    chunks.push(chunk as Buffer)
  }
  if (size === 0) return {}
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf-8'))
  } catch {
    throw new Refusal(400, 'Richiesta non valida.')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refusal(400, 'Richiesta non valida.')
  return body as Body
}

const send = (response: ServerResponse, status: number, data: object, headers: Record<string, string> = {}): void => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
  response.end(JSON.stringify(data))
}

const hasContent = async (folder: string): Promise<boolean> => {
  try {
    return (await fsP.readdir(folder)).length > 0
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

const maxText = 500
const keys = ['Enter', 'Tab', 'Backspace'] as const

// Only these commands reach the browser of the login, with values that make sense
const parseInput = (body: Body): LoginInput => {
  const { kind, x, y, dy, text, key } = body
  const within = (value: unknown, limit: number): value is number =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit
  const { width, height } = loginViewports.wide
  if (kind === 'click' && within(x, width) && within(y, height) && x >= 0 && y >= 0) return { kind, x, y }
  if (kind === 'scroll' && within(dy, 10_000)) return { kind, dy }
  if (kind === 'text' && typeof text === 'string' && text.length > 0 && text.length <= maxText) return { kind, text }
  const pressed = keys.find(allowed => allowed === key)
  if (kind === 'key' && pressed) return { kind, key: pressed }
  if (kind === 'back') return { kind }
  throw new Refusal(400, 'Comando non valido.')
}

const saveRefusals: Record<Exclude<SaveResult, 'saved'>, string> = {
  invalid:
    'Indirizzo non valido. Apri la foto in Google Foto e copia un indirizzo come https://photos.google.com/photo/AF1Qip…',
  trashed: 'Questa foto è stata spostata nel cestino da un download precedente: scegline un’altra.'
}

export const createHandler = ({ config, store, auth, jobs, linking }: Services): RequestListener => {
  const cookie = (value: string, maxAge: number): string =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`

  // What the page shows of the profile
  const overview = async (name: string) => {
    const folder = store.folder(name)
    const status: Status = await jobs.status(name)
    let login = status.login
    if (login === 'unknown') login = (await hasContent(path.join(folder, userDataDir))) ? 'linked' : 'none'
    return { ...status, name, login, linking: linking.active(name), startPoint: await readStartPoint(folder) }
  }

  const refuseWhenBusy = (name: string): void => {
    if (linking.active(name)) throw new Refusal(409, 'Prima completa o annulla il collegamento a Google in corso.')
    if (jobs.busy(name)) throw new Refusal(409, 'C’è già un’attività in corso o in coda per questo profilo.')
  }

  const requireLinked = (login: string): void => {
    if (login !== 'linked') throw new Refusal(409, 'Prima collega Google Foto.')
  }

  const save = async (name: string, url: string): Promise<void> => {
    refuseWhenBusy(name)
    const result = await saveStartPoint(store.folder(name), url)
    if (result !== 'saved') throw new Refusal(400, saveRefusals[result])
    // what the last search said no longer matters
    await jobs.dropProposal(name)
  }

  const proposal = async (name: string, id: unknown) => {
    const photo = (await jobs.status(name)).lastSearch?.search?.photo
    if (!photo || photo.id !== id) throw new Refusal(409, 'La foto proposta non c’è più: ripeti la ricerca.')
    return photo
  }

  // requests that need an access, by method and path
  const actions: Record<string, (context: Context) => Promise<object>> = {
    'GET /api/status': ({ name }) => overview(name),

    'GET /api/log': async ({ name }) => ({
      run: await jobs.logTail(name, 'run'),
      search: await jobs.logTail(name, 'search')
    }),

    'POST /api/start-point': async ({ name, body }) => {
      await save(name, typeof body.url === 'string' ? body.url : '')
      return overview(name)
    },

    'POST /api/start-point/confirm': async ({ name, body }) => {
      await save(name, (await proposal(name, body.id)).url)
      return overview(name)
    },

    'POST /api/start-point/reject': async ({ name }) => {
      refuseWhenBusy(name)
      await jobs.dropProposal(name)
      return overview(name)
    },

    'POST /api/search': async ({ name }) => {
      requireLinked((await overview(name)).login)
      if (!(await jobs.start(name, 'search'))) refuseWhenBusy(name)
      return overview(name)
    },

    'POST /api/run': async ({ name, body }) => {
      const deletion = body.deleteAfterDownload === true
      // checked first: a request for deletion without the confirmation never starts anything
      if (deletion && body.confirmed !== true) throw new Refusal(400, 'La cancellazione richiede la conferma.')
      const { login, startPoint } = await overview(name)
      requireLinked(login)
      if (startPoint.state === 'missing') throw new Refusal(409, 'Prima scegli il punto di partenza.')
      if (startPoint.state === 'invalid') {
        throw new Refusal(409, 'Il punto di partenza salvato non è l’indirizzo di una foto: scegline uno nuovo.')
      }
      if (startPoint.state === 'trashed') {
        throw new Refusal(409, 'Il punto di partenza è nel cestino: scegline uno nuovo.')
      }
      if (!(await jobs.start(name, 'run', deletion))) refuseWhenBusy(name)
      return overview(name)
    },

    'POST /api/link': async ({ name, body }) => {
      if (!(await linking.start(name, body.narrow === true))) {
        throw new Refusal(
          409,
          'C’è un download o una ricerca in corso o in coda: i due userebbero insieme la stessa sessione. Aspetta che finisca o interrompilo.'
        )
      }
      return overview(name)
    },

    'GET /api/link/frame': ({ name, query }) => linking.frame(name, Number(query.get('after')) || 0),

    'POST /api/link/input': ({ name, body }) => {
      if (!linking.input(name, parseInput(body))) throw new Refusal(409, 'Il collegamento è chiuso: ricomincia.')
      return Promise.resolve({})
    },

    'POST /api/link/cancel': async ({ name }) => {
      await linking.cancel(name)
      return overview(name)
    },

    'POST /api/stop': async ({ name }) => {
      if ((await jobs.stop(name)) === 'deleting') {
        throw new Refusal(
          409,
          'Lo spostamento nel cestino è in corso e non si può interrompere: fermarlo a metà lascerebbe il registro incompleto.'
        )
      }
      return overview(name)
    }
  }

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { pathname, searchParams: query } = new URL(request.url ?? '/', 'http://server')
    const method = request.method ?? 'GET'

    const page = staticFiles[pathname]
    if (page && method === 'GET') {
      const content = await fsP.readFile(path.join(publicDir, page.file))
      response.writeHead(200, { 'Content-Type': page.type })
      response.end(content)
      return
    }

    // compared with the configured address, never with Host or X-Forwarded-*: a proxy rewrites them, a client forges them
    if (method !== 'GET' && request.headers.origin !== config.origin) {
      throw new Refusal(403, `Richiesta rifiutata: apri la pagina dall’indirizzo ${config.origin}`)
    }

    const route = `${method} ${pathname}`
    if (route === 'GET /api/profiles') {
      send(response, 200, { names: (await store.list()).map(profile => profile.name) })
      return
    }
    if (route === 'POST /api/login') {
      const { name, password } = await readBody(request)
      if (typeof name !== 'string' || typeof password !== 'string') throw new Refusal(400, 'Richiesta non valida.')
      const result = await auth.login(name, password)
      if (!result.ok) {
        throw result.reason === 'blocked'
          ? new Refusal(429, 'Troppi tentativi: aspetta un minuto e riprova.')
          : new Refusal(401, 'Password errata.')
      }
      send(response, 200, { name }, { 'Set-Cookie': cookie(result.token, accessLifetimeMs / 1000) })
      return
    }

    const action = actions[route]
    if (!action && route !== 'POST /api/logout') throw new Refusal(404, 'Non trovato.')

    const token = accessToken(request)
    const name = await auth.profileOf(token)
    if (!token || name === null) throw new Refusal(401, 'Accesso richiesto.')

    if (!action) {
      auth.logout(token)
      send(response, 200, {}, { 'Set-Cookie': cookie('', 0) })
      return
    }
    send(response, 200, await action({ name, query, body: method === 'GET' ? {} : await readBody(request) }))
  }

  return (request, response) => {
    for (const [header, value] of Object.entries(securityHeaders)) response.setHeader(header, value)
    handle(request, response).catch((error: unknown) => {
      // only the message: the body of a request may hold a password
      if (!(error instanceof Refusal)) console.error(`${request.method} request failed: ${errorMessage(error)}`)
      if (response.headersSent) return void response.end()
      if (error instanceof Refusal) send(response, error.status, { error: error.message })
      else send(response, 500, { error: 'Errore del server.' })
    })
  }
}
