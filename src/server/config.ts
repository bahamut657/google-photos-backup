// Settings of the server, read from the environment.

export interface ServerConfig {
  dataDir: string
  // the origin of the public address: the only one whose commands are accepted
  origin: string
  // the cookie of the access is sent only over HTTPS, except for development on http://localhost
  secure: boolean
  listenAddress: string
  port: number
  maxConcurrent: number
}

const positiveInteger = (env: NodeJS.ProcessEnv, name: string, fallback: number): number => {
  const text = env[name]
  if (text === undefined || text === '') return fallback
  const value = Number(text)
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number, at least 1: "${text}"`)
  return value
}

const publicAddress = (text: string | undefined): URL => {
  const example = 'set PUBLIC_URL to the HTTPS address of the app, for example https://foto.casa.lan'
  if (!text) throw new Error(`PUBLIC_URL is missing: ${example}`)
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error(`PUBLIC_URL is not an address ("${text}"): ${example}`)
  }
  const local = url.protocol === 'http:' && url.hostname === 'localhost'
  if (url.protocol !== 'https:' && !local)
    throw new Error(`PUBLIC_URL must start with https:// ("${text}"): ${example}`)
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`PUBLIC_URL must be the root of a host name, without a path ("${text}"): ${example}`)
  }
  return url
}

export const loadConfig = (env: NodeJS.ProcessEnv): ServerConfig => {
  const url = publicAddress(env.PUBLIC_URL)
  if (!env.DATA_DIR) throw new Error('DATA_DIR is missing: set it to the data folder of the server')
  return {
    dataDir: env.DATA_DIR,
    origin: url.origin,
    secure: url.protocol === 'https:',
    // only this machine, unless asked otherwise (the container listens on all of its interfaces)
    listenAddress: env.LISTEN_ADDRESS || '127.0.0.1',
    port: positiveInteger(env, 'PORT', 8080),
    maxConcurrent: positiveInteger(env, 'MAX_CONCURRENT_RUNS', 2)
  }
}
