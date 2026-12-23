// Replacement for the move-file package: moves a file, creating the destination folder and falling back
// to copy + delete when source and destination are on different filesystems (EXDEV).
// Playwright downloads to a system temp folder, so that is the normal case here, not an exception.

import fsP from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { errorCode } from './deletion.ts'

export interface MoveFileOptions {
  // default true, as in move-file: an existing destination is replaced
  overwrite?: boolean
}

// File-system operations, injectable so the tests can simulate EXDEV and a copy that fails halfway
export interface MoveFileDeps {
  rename?: (from: string, to: string) => Promise<void>
  copyFile?: (from: string, to: string, mode?: number) => Promise<void>
}

export const moveFile = async (
  source: string,
  destination: string,
  { overwrite = true }: MoveFileOptions = {},
  { rename = fsP.rename, copyFile = fsP.copyFile }: MoveFileDeps = {}
): Promise<void> => {
  await fsP.mkdir(path.dirname(destination), { recursive: true })

  // with overwrite: false, refuse before touching the source
  if (!overwrite) {
    const exists = await fsP.access(destination).then(
      () => true,
      () => false
    )
    if (exists) throw Object.assign(new Error(`The destination file exists: ${destination}`), { code: 'EEXIST' })
  }

  try {
    await rename(source, destination)
  } catch (error) {
    if (errorCode(error) !== 'EXDEV') throw error
    await copyThenRemove(source, destination, overwrite, copyFile)
  }
}

const copyThenRemove = async (
  source: string,
  destination: string,
  overwrite: boolean,
  copyFile: NonNullable<MoveFileDeps['copyFile']>
): Promise<void> => {
  try {
    await copyFile(source, destination, overwrite ? 0 : constants.COPYFILE_EXCL)
  } catch (error) {
    // a partial destination must not be left behind, unless it is somebody else's file (EEXIST)
    if (errorCode(error) !== 'EEXIST') await fsP.rm(destination, { force: true })
    throw error
  }
  await fsP.unlink(source)
}
