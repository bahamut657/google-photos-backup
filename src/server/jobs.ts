// Runs and searches of the profiles, each in its own child process started in the folder of the profile, so that
// the relative paths of the tool (session, .lastdone, download/...) are the ones of that profile.

import { fork } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fsP from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorCode, errorMessage } from '../deletion.ts'
import type { RunEvent, RunSummary, SearchResult } from '../events.ts'
import { sessionInvalidExitCode } from '../session.ts'
import type { ProfileStore } from './profiles.ts'
import { readState, updateState } from './webState.ts'
import type { Activity, ActivityKind, Outcome, Result, WebState } from './webState.ts'

export interface Scripts {
  run: string
  search: string
}

const defaultScripts: Scripts = {
  run: fileURLToPath(new URL('../index.ts', import.meta.url)),
  search: fileURLToPath(new URL('../findOldest.ts', import.meta.url))
}

// absolute, because the child starts in the folder of the profile
const tsxLoader = import.meta.resolve('tsx')

const logFiles: Record<ActivityKind, string> = { run: 'last-run.log', search: 'last-search.log' }

interface Job {
  name: string
  folder: string
  activity: Activity
  summary: RunSummary | null
  search: SearchResult | null
  // settles when the activity is over and its outcome saved
  done: Promise<void>
  finish: () => void
  child: ChildProcess | null
  // the server asked it to stop: whatever happens next, the outcome is "interrupted"
  stopped: boolean
}

export type StopResult = 'dequeued' | 'stopping' | 'deleting' | 'idle'

// how long a stopped child has to close its browser before being killed
export const defaultKillTimeoutMs = 20_000

export const defaultMaxConcurrent = 2

// The activity as the page sees it: position is the place in the queue, from 1, for a queued one
export type LiveActivity = Activity & { position?: number }

export type Status = Omit<WebState, 'activity'> & { activity: LiveActivity | null }

export interface JobOptions {
  store: ProfileStore
  // runs and searches under way at the same time, across all the profiles
  maxConcurrent?: number
  killTimeoutMs?: number
  scripts?: Scripts
}

export class Jobs {
  private readonly store: ProfileStore
  private readonly scripts: Scripts
  private readonly maxConcurrent: number
  private readonly killTimeoutMs: number
  private closing = false
  // queued and running, at most one per profile
  private readonly jobs = new Map<string, Job>()
  // profiles whose login is under way: no activity of theirs can start meanwhile
  private readonly held = new Set<string>()
  // the queued ones, in order of arrival
  private queue: Job[] = []

  constructor({
    store,
    scripts = defaultScripts,
    maxConcurrent = defaultMaxConcurrent,
    killTimeoutMs = defaultKillTimeoutMs
  }: JobOptions) {
    this.killTimeoutMs = killTimeoutMs
    this.store = store
    this.scripts = scripts
    this.maxConcurrent = maxConcurrent
  }

  // Queues a run or a search, which starts as soon as there is room. False when the profile has one already.
  async start(name: string, kind: ActivityKind, deleteAfterDownload = false): Promise<boolean> {
    // no await before the job is in the map: two requests sent together cannot both get through
    if (this.closing || this.busy(name)) return false
    let finish = () => {}
    const done = new Promise<void>(resolve => (finish = resolve))
    const job: Job = {
      name,
      folder: this.store.folder(name),
      activity: { kind, status: 'queued', phase: null, visited: 0, deleteAfterDownload },
      summary: null,
      search: null,
      done,
      finish,
      child: null,
      stopped: false
    }
    this.jobs.set(name, job)
    this.queue.push(job)
    const saved = updateState(job.folder, state => (state.activity = { ...job.activity }))
    this.pump()
    await saved
    return true
  }

  // Takes a queued activity out of the queue: false when the profile has none
  async dequeue(name: string): Promise<boolean> {
    const job = this.jobs.get(name)
    if (job?.activity.status !== 'queued') return false
    this.queue = this.queue.filter(queued => queued !== job)
    this.jobs.delete(name)
    await updateState(job.folder, state => (state.activity = null))
    job.finish()
    return true
  }

  /*
    Stops the activity of the profile: a queued one leaves the queue, a running one is interrupted. A run that is
    moving items to the trash is left to finish: stopping it could leave trashed items missing from deleted.log.
  */
  async stop(name: string): Promise<StopResult> {
    if (await this.dequeue(name)) return 'dequeued'
    const job = this.jobs.get(name)
    if (!job) return 'idle'
    if (job.activity.phase === 'deletion') return 'deleting'
    this.interrupt(job)
    return 'stopping'
  }

  // Before serving requests: nothing is running yet, so whatever was left behind belongs to a server that is gone.
  // Nothing is resumed: the run that was under way is shown as interrupted, the queued ones are dropped.
  async recover(): Promise<void> {
    for (const { name } of await this.store.list()) {
      const folder = this.store.folder(name)
      await removeBrowserLocks(path.join(folder, 'session'))
      if (!(await readState(folder)).activity) continue
      await updateState(folder, state => {
        const activity = state.activity
        state.activity = null
        if (activity?.status !== 'running') return
        const result: Result = {
          outcome: 'interrupted',
          endedAt: new Date().toISOString(),
          visited: activity.visited,
          deleteAfterDownload: activity.deleteAfterDownload,
          summary: null,
          search: null
        }
        if (activity.kind === 'run') state.lastRun = result
        else state.lastSearch = result
      })
    }
  }

  // Empties the queue and interrupts everything under way, deletions included: the server is stopping
  async shutdown(): Promise<void> {
    this.closing = true
    for (const job of [...this.queue]) await this.dequeue(job.name)
    const running = [...this.jobs.values()]
    for (const job of running) this.interrupt(job)
    await Promise.all(running.map(job => job.done))
  }

  // The saved state of the profile, with the live progress of its activity
  async status(name: string): Promise<Status> {
    const state = await readState(this.store.folder(name))
    const job = this.jobs.get(name)
    if (!job) return { ...state, activity: null }
    const position = this.queue.indexOf(job) + 1
    return { ...state, activity: { ...job.activity, ...(position > 0 ? { position } : {}) } }
  }

  // The last lines written by the last run or search of the profile
  async logTail(name: string, kind: ActivityKind = 'run', lines = 200): Promise<string> {
    const file = path.join(this.store.folder(name), logFiles[kind])
    let handle
    try {
      handle = await fsP.open(file, 'r')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return ''
      throw error
    }
    try {
      const { size } = await handle.stat()
      const length = Math.min(size, 64 * 1024)
      const buffer = Buffer.alloc(length)
      await handle.read(buffer, 0, length, size - length)
      return buffer.toString('utf-8').replace(/\n$/, '').split('\n').slice(-lines).join('\n')
    } finally {
      await handle.close()
    }
  }

  // True when the profile has an activity, running or queued, or its login is under way
  busy(name: string): boolean {
    return this.jobs.has(name) || this.held.has(name)
  }

  // Keeps the profile for the Google login, which takes no place in the queue. Null when it is busy.
  hold(name: string): (() => void) | null {
    if (this.closing || this.busy(name)) return null
    this.held.add(name)
    return () => this.held.delete(name)
  }

  // Forgets the photo proposed by the last search, once confirmed or refused
  async dropProposal(name: string): Promise<void> {
    await updateState(this.store.folder(name), state => {
      if (state.lastSearch) state.lastSearch.search = null
    })
  }

  // Resolves when the activity of the profile, if any, is over
  async settled(name: string): Promise<void> {
    await this.jobs.get(name)?.done
  }

  private interrupt(job: Job): void {
    if (job.stopped) return
    job.stopped = true
    // without a child yet, launch() sees the flag and does not start it
    const child = job.child
    if (!child) return
    child.kill('SIGTERM')
    const timer = setTimeout(() => killGroup(child), this.killTimeoutMs)
    void job.done.then(() => clearTimeout(timer))
  }

  private pump(): void {
    if (this.closing) return
    let running = this.jobs.size - this.queue.length
    for (; running < this.maxConcurrent; running++) {
      const job = this.queue.shift()
      if (!job) return
      job.activity.status = 'running'
      void this.launch(job)
    }
  }

  private async launch(job: Job): Promise<void> {
    const { kind, deleteAfterDownload } = job.activity
    let log
    try {
      await updateState(job.folder, state => (state.activity = { ...job.activity }))
      log = await fsP.open(path.join(job.folder, logFiles[kind]), 'w')
      if (job.stopped) return await this.end(job, 'interrupted')
      const child = fork(this.scripts[kind], deleteAfterDownload ? ['--delete-after-download'] : [], {
        cwd: job.folder,
        execArgv: ['--import', tsxLoader],
        stdio: ['ignore', log.fd, log.fd, 'ipc'],
        // its own process group, so that it can be killed together with what it started
        detached: true
      })
      job.child = child
      child.on('message', message => this.received(job, message as RunEvent))
      let failure: Error | null = null
      child.on('error', error => (failure = error))
      // 'close' also follows a process that could not be started
      child.on('close', code => {
        if (failure) console.error(`${job.name}: ${errorMessage(failure)}`)
        void this.end(job, job.stopped ? 'interrupted' : outcomeOf(code))
      })
    } catch (error) {
      console.error(`${job.name}: could not start the ${kind}: ${errorMessage(error)}`)
      await this.end(job, 'failed')
    } finally {
      // the child keeps its own copy of the descriptor
      await log?.close()
    }
  }

  private received(job: Job, event: RunEvent): void {
    if (event.type === 'visited') job.activity.visited = event.count
    else if (event.type === 'summary') job.summary = event.summary
    else if (event.type === 'search') job.search = event.result
    else if (event.type === 'phase') {
      job.activity.phase = event.phase
      this.save(job, state => (state.activity = { ...job.activity }))
    }
  }

  private save(job: Job, change: (state: WebState) => void): void {
    updateState(job.folder, change).catch((error: unknown) =>
      console.error(`${job.name}: could not save the state: ${errorMessage(error)}`)
    )
  }

  private async end(job: Job, outcome: Outcome): Promise<void> {
    const { kind, visited, deleteAfterDownload } = job.activity
    const result: Result = {
      outcome,
      endedAt: new Date().toISOString(),
      visited,
      deleteAfterDownload,
      summary: outcome === 'completed' ? job.summary : null,
      search: outcome === 'completed' ? job.search : null
    }
    try {
      await updateState(job.folder, state => {
        state.activity = null
        if (kind === 'run') state.lastRun = result
        else state.lastSearch = result
        // the library opened, or did not: that is the state of the login
        if (outcome === 'completed') state.login = 'linked'
        if (outcome === 'session-invalid') state.login = 'expired'
      })
    } catch (error) {
      console.error(`${job.name}: could not save the outcome: ${errorMessage(error)}`)
    }
    this.jobs.delete(job.name)
    job.finish()
    this.pump()
  }
}

const killGroup = (child: ChildProcess): void => {
  if (child.pid === undefined || child.exitCode !== null) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') console.error(`could not kill process ${child.pid}: ${errorMessage(error)}`)
  }
}

// Chromium leaves these files after a crash and then refuses to start, above all if the host name has changed
const removeBrowserLocks = async (session: string): Promise<void> => {
  let entries: string[]
  try {
    entries = await fsP.readdir(session)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return
    throw error
  }
  for (const entry of entries) {
    if (entry.startsWith('Singleton')) await fsP.rm(path.join(session, entry), { force: true })
  }
}

const outcomeOf = (code: number | null): Outcome => {
  if (code === 0) return 'completed'
  return code === sessionInvalidExitCode ? 'session-invalid' : 'failed'
}
