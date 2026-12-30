// web-state.json, in the folder of each profile: the state of the Google login, the activity under way and the
// outcome of the last run and of the last search of the oldest photo.

import fsP from 'node:fs/promises'
import path from 'node:path'
import { errorCode } from '../deletion.ts'
import type { RunSummary, SearchResult } from '../events.ts'

export type ActivityKind = 'run' | 'search'

export type Outcome = 'completed' | 'failed' | 'interrupted' | 'session-invalid'

// 'unknown': never checked, as for a folder copied from another installation
export type LoginState = 'unknown' | 'none' | 'linked' | 'expired'

export interface Activity {
  kind: ActivityKind
  status: 'queued' | 'running'
  phase: 'download' | 'deletion' | null
  visited: number
  deleteAfterDownload: boolean
}

export interface Result {
  outcome: Outcome
  endedAt: string
  visited: number
  deleteAfterDownload: boolean
  // only for a completed run
  summary: RunSummary | null
  // only for a completed search: the photo proposed, until the user confirms or refuses it
  search: SearchResult | null
}

export interface WebState {
  login: LoginState
  activity: Activity | null
  lastRun: Result | null
  lastSearch: Result | null
}

export const emptyState = (): WebState => ({ login: 'unknown', activity: null, lastRun: null, lastSearch: null })

const stateFile = 'web-state.json'

export const readState = async (folder: string): Promise<WebState> => {
  try {
    const content = await fsP.readFile(path.join(folder, stateFile), 'utf-8')
    return { ...emptyState(), ...(JSON.parse(content) as Partial<WebState>) }
  } catch (error) {
    // a file that cannot be parsed only loses what the page shows: start again from an empty state
    if (errorCode(error) === 'ENOENT' || error instanceof SyntaxError) return emptyState()
    throw error
  }
}

// one change at a time per folder, so that none is lost
const queues = new Map<string, Promise<unknown>>()

export const updateState = (folder: string, change: (state: WebState) => void): Promise<void> => {
  const next = (queues.get(folder) ?? Promise.resolve()).then(async () => {
    const state = await readState(folder)
    change(state)
    const file = path.join(folder, stateFile)
    const tmp = `${file}.${process.pid}.tmp`
    await fsP.writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf-8')
    await fsP.rename(tmp, file)
  })
  queues.set(
    folder,
    next.catch(() => {})
  )
  return next
}
