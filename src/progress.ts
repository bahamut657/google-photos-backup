// Progress of the run: the oldest photo still to visit, in .lastdone.

import fsP from 'node:fs/promises'
import { checkStartPhoto } from './deletion.ts'
import { deletionLogFile, lastDoneFile, photosUrl } from './config.ts'

export const getProgress = async (): Promise<string> =>
  checkStartPhoto(deletionLogFile, await fsP.readFile(lastDoneFile, 'utf-8'))

export const saveProgress = async (currentUrl: string): Promise<void> => {
  // Only save if the URL is a valid Google Photos URL 'https://photos.google.com'
  if (currentUrl.startsWith(photosUrl)) {
    await fsP.writeFile(lastDoneFile, currentUrl, 'utf-8')
  } else {
    console.log('Current URL does not start with https://photos.google.com, not saving progress.')
  }
}
