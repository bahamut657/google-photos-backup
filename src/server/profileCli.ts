// The administrator's command: npm run profile -- add|passwd|list|remove <name>.
// Passwords are typed without echo, or read from the first line of standard input. They are never printed.

import { errorMessage } from '../deletion.ts'
import { hashPassword } from './auth.ts'
import { ProfileStore } from './profiles.ts'

const usage = 'Usage: npm run profile -- add <name> | passwd <name> | list | remove <name>'

// Reads a line from the terminal showing nothing of what is typed
const readHidden = (prompt: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const input = process.stdin
    let value = ''
    const finish = () => {
      input.off('data', onData)
      input.setRawMode(false)
      input.pause()
      process.stderr.write('\n')
    }
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          finish()
          return resolve(value)
        }
        if (char === '\u0003' || char === '\u0004') {
          finish()
          return reject(new Error('Cancelled'))
        }
        if (char === '\u007f' || char === '\b') value = [...value].slice(0, -1).join('')
        else value += char
      }
    }
    process.stderr.write(prompt)
    input.setEncoding('utf-8')
    input.setRawMode(true)
    input.on('data', onData)
    input.resume()
  })

const readPiped = async (): Promise<string> => {
  let text = ''
  process.stdin.setEncoding('utf-8')
  for await (const chunk of process.stdin) text += chunk as string
  return text.split(/\r?\n/)[0] ?? ''
}

const askPassword = async (): Promise<string> => {
  const password = process.stdin.isTTY ? await readHidden('Password: ') : await readPiped()
  if (password === '') throw new Error('The password cannot be empty')
  if (process.stdin.isTTY && (await readHidden('Repeat the password: ')) !== password) {
    throw new Error('The two passwords differ: nothing was changed')
  }
  return password
}

const run = async ([command, name, ...rest]: string[]): Promise<void> => {
  const dataDir = process.env.DATA_DIR
  if (!dataDir) throw new Error('Set DATA_DIR to the data folder of the server')
  const store = new ProfileStore(dataDir)

  if (command === 'list' && name === undefined) {
    for (const profile of await store.list()) console.log(profile.name)
    return
  }
  // a password given as an argument would stay in the history of the shell
  if (!name || rest.length > 0) throw new Error(usage)

  if (command === 'add') {
    // fail before asking for the password
    store.folder(name)
    if (await store.get(name)) throw new Error(`The profile "${name}" already exists`)
    await store.add(name, await hashPassword(await askPassword()))
    console.log(`Profile "${name}" created, working folder: ${store.folder(name)}`)
  } else if (command === 'passwd') {
    if (!(await store.get(name))) throw new Error(`The profile "${name}" does not exist`)
    await store.setPassword(name, await hashPassword(await askPassword()))
    console.log(`Password of "${name}" changed: its open accesses are closed`)
  } else if (command === 'remove') {
    await store.remove(name)
    console.log(`Profile "${name}" removed. Its folder, photos included, is still there: ${store.folder(name)}`)
  } else {
    throw new Error(usage)
  }
}

run(process.argv.slice(2)).catch((error: unknown) => {
  console.error(errorMessage(error))
  process.exitCode = 1
})
