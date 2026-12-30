// Entry point of the LAN server. It speaks HTTP only to the reverse proxy, which takes care of HTTPS.

import http from 'node:http'
import { errorMessage } from '../deletion.ts'
import { Auth } from './auth.ts'
import { loadConfig } from './config.ts'
import { Jobs } from './jobs.ts'
import { Linking } from './linking.ts'
import { ProfileStore } from './profiles.ts'
import { createHandler } from './routes.ts'

const main = async (): Promise<void> => {
  const config = loadConfig(process.env)
  const store = new ProfileStore(config.dataDir)
  const jobs = new Jobs({ store, maxConcurrent: config.maxConcurrent })
  // before serving requests: no browser is open yet
  await jobs.recover()

  const linking = new Linking({ store, jobs })
  const server = http.createServer(createHandler({ config, store, auth: new Auth(store), jobs, linking }))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.listenAddress, resolve)
  })
  console.log(`Listening on http://${config.listenAddress}:${config.port}, public address ${config.origin}`)

  const stop = () => {
    console.log('Stopping: interrupting the activities under way...')
    server.close()
    server.closeAllConnections()
    void Promise.all([jobs.shutdown(), linking.shutdown()]).then(() => process.exit(0))
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

main().catch((error: unknown) => {
  console.error(errorMessage(error))
  process.exit(1)
})
