// Shared types. They describe the data the tool passes around and persists:
// the pending-deletion registry (.pending-deletion.json), the sequence strip and the items visited in the viewer.

// A downloaded photo that was verified on disk.
export interface Photo {
  url: string
  localPath: string
  size: number
}

// The photos of a sequence (burst or "similar photos" stack) as recorded in the registry.
export interface SequenceInfo {
  complete: boolean
  // number of photos in the sequence, null when it could not be read
  total: number | null
  photos: Photo[]
}

// An entry of .pending-deletion.json: a single item (localPath, size) or a sequence (sequence).
export interface RegistryEntry {
  url: string
  downloadedAt?: string
  localPath?: string
  size?: number
  sequence?: SequenceInfo
}

export type SequenceEntry = RegistryEntry & { sequence: SequenceInfo }

// Outcome of verifyDownload.
export type VerifyResult = { ok: true } | { ok: false; reason: string }

// The thumbnails of a sequence strip, as read from the viewer.
export interface RawThumbnail {
  label: string | null
  jslog: string | null
}

// The parsed strip: N (null when the labels disagree), the distinct readable ids by position and the cover id.
export interface Strip {
  total: number | null
  ids: string[]
  cover: string | null
}

// The item open in the viewer, once visited: a single photo or a whole sequence.
export type VisitedItem =
  | { sequence: false; ids: string[]; entry: Photo | null }
  | { sequence: true; ids: string[]; exits: string[]; entry: SequenceEntry }

export type DateType = 'DateTimeOriginal' | 'CreateDate' | 'Filename' | 'HTML' | 'default'

// The year/month a downloaded file is placed in, and where the date came from.
export interface ResolvedDate {
  year: number
  month: number
  dateType: DateType
}

// Command-line options.
export interface Options {
  headless: boolean
  deleteAfterDownload: boolean
}

// A tile of the photo grid as read from the page. state is 'unknown' when the tile has no checkbox,
// id is null when its link has no photo id, marked is true for a tile that stands for a sequence.
export interface GridTile {
  id: string | null
  state: 'selected' | 'unselected' | 'unknown'
  marked: boolean
}

// The items of one grid selection (see grid.ts): the single items still to select, the sequences of the registry
// and the single items found to be sequences by their mark.
export interface Block {
  toSelect: RegistryEntry[]
  sequences: RegistryEntry[]
  marked: RegistryEntry[]
}

// The files of the pending-deletion registry and of the deletion log, passed to the deletion phase.
export interface DeletionPaths {
  pendingDeletionFile: string
  deletionLogFile: string
}
