// The Google logins under way, one child process each. Only the last image of each browser is kept, in memory.

import { fork } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fsP from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from '../deletion.ts'
import { userDataDir } from '../config.ts'
import type { LoginEvent, LoginInput } from '../loginMessages.ts'
import type { Jobs } from './jobs.ts'
import type { ProfileStore } from './profiles.ts'
import { updateState } from './webState.ts'

// how a login ended: 'closed' by the user or by the server, 'timeout' after too long without commands
export type LinkResult = 'linked' | 'closed' | 'timeout' | 'failed'

export interface Frame {
  active: boolean
  seq: number
  // the image, only when newer than the one the page already has
  data: string | null
  result: LinkResult | null
}

interface Link {
  child: ChildProcess
  frame: string
  seq: number
  result: LinkResult | null
  // why the server is closing the browser, when it is
  ending: LinkResult | null
  idle: NodeJS.Timeout
  waiting: Set<() => void>
  done: Promise<void>
}

export const idleTimeoutMs = 10 * 60 * 1000
// the page asks again after this long without a new image: shorter than the usual timeouts of a proxy
export const frameWaitMs = 20_000

const defaultScript = fileURLToPath(new URL('../googleLogin.ts', import.meta.url))
const tsxLoader = import.meta.resolve('tsx')

export interface LinkingOptions {
  store: ProfileStore
  jobs: Jobs
  script?: string
  idleMs?: number
  waitMs?: number
  killTimeoutMs?: number
}

export class Linking {
  private readonly options: Required<LinkingOptions>
  // active and ended ones: an ended one keeps its result until the next login
  private readonly links = new Map<string, Link>()

  constructor(options: LinkingOptions) {
    this.options = {
      script: defaultScript,
      idleMs: idleTimeoutMs,
      waitMs: frameWaitMs,
      killTimeoutMs: 20_000,
      ...options
    }
  }

  active(name: string): boolean {
    return this.links.get(name)?.result === null
  }

  // Opens the browser of the login, or keeps the one already open. False when a run or a search is under way.
  async start(name: string, narrow: boolean): Promise<boolean> {
    if (this.active(name)) return true
    const { store, jobs, script } = this.options
    const release = jobs.hold(name)
    if (!release) return false

    const folder = store.folder(name)
    let child: ChildProcess
    try {
      // a login given up must not count as linked: say so before the browser creates the session folder
      const empty = !(await fsP.readdir(path.join(folder, userDataDir)).catch(() => [])).length
      await updateState(folder, state => {
        if (state.login === 'unknown' && empty) state.login = 'none'
      })
      // DEBUG could make Playwright log what is typed
      const env = { ...process.env }
      delete env.DEBUG
      child = fork(script, narrow ? ['--narrow'] : [], {
        cwd: folder,
        env,
        execArgv: ['--import', tsxLoader],
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        detached: true
      })
    } catch (error) {
      release()
      throw error
    }

    let finish = () => {}
    const link: Link = {
      child,
      frame: '',
      seq: 0,
      result: null,
      ending: null,
      idle: setTimeout(() => this.end(link, 'timeout'), this.options.idleMs),
      waiting: new Set(),
      done: new Promise<void>(resolve => (finish = resolve))
    }
    this.links.set(name, link)

    let linked = false
    child.on('message', message => {
      const event = message as LoginEvent
      if (event.type === 'linked') linked = true
      else if (event.type === 'frame') {
        link.frame = event.data
        link.seq++
        wake(link)
      }
    })
    child.on('error', error => console.error(`${name}: login: ${errorMessage(error)}`))
    child.on('close', () => {
      clearTimeout(link.idle)
      const saved = linked ? updateState(folder, state => (state.login = 'linked')) : Promise.resolve()
      void saved
        .catch((error: unknown) => console.error(`${name}: could not save the state: ${errorMessage(error)}`))
        .then(() => {
          link.result = linked ? 'linked' : (link.ending ?? 'failed')
          link.frame = ''
          release()
          wake(link)
          finish()
        })
    })
    return true
  }

  // False when there is no login to receive it
  input(name: string, input: LoginInput): boolean {
    const link = this.links.get(name)
    if (!link || link.result !== null || !link.child.connected) return false
    link.idle.refresh()
    // the callback swallows the error of a child that has just ended
    link.child.send(input, () => {})
    return true
  }

  // The first image newer than the one numbered "after", waiting for it for a while
  async frame(name: string, after: number): Promise<Frame> {
    const link = this.links.get(name)
    if (!link) return { active: false, seq: 0, data: null, result: null }
    if (link.result === null && link.seq <= after) {
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer)
          link.waiting.delete(done)
          resolve()
        }
        const timer = setTimeout(done, this.options.waitMs)
        link.waiting.add(done)
      })
    }
    return {
      active: link.result === null,
      seq: link.seq,
      data: link.result === null && link.seq > after ? link.frame : null,
      result: link.result
    }
  }

  async cancel(name: string): Promise<void> {
    const link = this.links.get(name)
    if (!link || !this.active(name)) return
    this.end(link, 'closed')
    await link.done
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.links.keys()].map(name => this.cancel(name)))
  }

  private end(link: Link, result: LinkResult): void {
    // the result shows once the browser is closed: until then the profile stays busy
    const child = link.child
    link.ending ??= result
    child.kill('SIGTERM')
    const timer = setTimeout(() => {
      if (child.pid !== undefined && child.exitCode === null) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // already gone
        }
      }
    }, this.options.killTimeoutMs)
    void link.done.then(() => clearTimeout(timer))
  }
}

const wake = (link: Link): void => {
  for (const done of [...link.waiting]) done()
}
