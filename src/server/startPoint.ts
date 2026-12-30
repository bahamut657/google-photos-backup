// The starting point of a profile (.lastdone) as chosen from the web page.

import fsP from 'node:fs/promises'
import path from 'node:path'
import { errorCode, isPhotoId, isTrashed } from '../deletion.ts'
import { deletionLogFile, lastDoneFile, photosUrl } from '../config.ts'

export interface StartPoint {
  // 'invalid': .lastdone does not hold the address of a photo (copied or edited by hand)
  // 'trashed': a previous run moved that photo to the trash, so a new one must be chosen before a run
  state: 'missing' | 'invalid' | 'ok' | 'trashed'
  url: string | null
}

/*
  Reduces what the user pasted to https://photos.google.com/photo/<id>, or null when it is not the address of a
  photo of their library: the browser of the server never opens an arbitrary address. The account index
  (/u/1/) and any query are dropped; albums, shared links and other sites are refused.
*/
export const parsePhotoUrl = (input: string): string | null => {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.origin !== photosUrl || url.username || url.password) return null
  const id = /^(?:\/u\/\d+)?\/photo\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  return isPhotoId(id) ? `${photosUrl}/photo/${id}` : null
}

export const readStartPoint = async (folder: string): Promise<StartPoint> => {
  let text: string
  try {
    text = (await fsP.readFile(path.join(folder, lastDoneFile), 'utf-8')).trim()
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { state: 'missing', url: null }
    throw error
  }
  if (text === '') return { state: 'missing', url: null }
  const url = parsePhotoUrl(text)
  if (!url) return { state: 'invalid', url: null }
  return { state: (await isTrashed(path.join(folder, deletionLogFile), url)) ? 'trashed' : 'ok', url }
}

export type SaveResult = 'saved' | 'invalid' | 'trashed'

// Saves the pasted or confirmed photo as the starting point. The previous one is kept unless 'saved' is returned.
export const saveStartPoint = async (folder: string, input: string): Promise<SaveResult> => {
  const url = parsePhotoUrl(input)
  if (!url) return 'invalid'
  if (await isTrashed(path.join(folder, deletionLogFile), url)) return 'trashed'
  const file = path.join(folder, lastDoneFile)
  const tmp = `${file}.${process.pid}.tmp`
  await fsP.writeFile(tmp, url, 'utf-8')
  await fsP.rename(tmp, file)
  return 'saved'
}
