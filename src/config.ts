// Constants shared by the modules: state paths, timeouts, URLs.

export const timeoutValue = 300000
export const userDataDir = './session'
export const downloadPath = './download'
export const pendingDeletionFile = '.pending-deletion.json'
export const deletionLogFile = 'deleted.log'
export const lastDoneFile = '.lastdone'
export const photosUrl = 'https://photos.google.com'

// how long to wait for the confirmation dialog, its button and the viewer to settle
export const trashDialogTimeout = 30000

export const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
