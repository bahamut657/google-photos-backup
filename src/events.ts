// Progress notifications of a run to the process that started it (the web server). Without a parent listening on
// an IPC channel, as with npm start, nothing happens.

export interface DeletionCounts {
  trashed: number
  skipped: number
  failed: number
}

export interface RunSummary {
  sequences: { found: number; photos: number; incomplete: string[] }
  // null when the run did not ask for deletion
  deletion: DeletionCounts | null
}

export interface FoundPhoto {
  id: string
  url: string
  // the label of its tile, which carries the date
  label: string
}

// Why the search of the oldest photo proposes nothing
export type NotFound = 'empty' | 'too-long'

export type SearchResult = { photo: FoundPhoto } | { photo: null; reason: NotFound }

export type RunEvent =
  | { type: 'phase'; phase: 'download' | 'deletion' }
  | { type: 'visited'; count: number }
  | { type: 'summary'; summary: RunSummary }
  | { type: 'search'; result: SearchResult }

export const report = (event: RunEvent): void => {
  // the callback swallows the error of a parent that is already gone: it must not break the run
  process.send?.(event, undefined, undefined, () => {})
}
