// Stands for the browser of the Google login: each command gives a new image that tells what arrived, and the
// text "entra" completes the login. Like the real one it writes nothing: what it receives stays in memory.

import type { LoginEvent, LoginInput } from '../../src/loginMessages.ts'

const send = (event: LoginEvent) => {
  // commands sent right after the one that completes the login can still arrive
  if (process.connected) process.send?.(event)
}
const image = (text: string) => send({ type: 'frame', data: Buffer.from(text).toString('base64') })

image(`open ${process.argv.slice(2).join(' ')}`.trim())
process.on('message', message => {
  const input = message as LoginInput
  if (input.kind === 'text' && input.text === 'entra') {
    send({ type: 'linked' })
    process.disconnect()
  } else image(input.kind === 'text' ? `text of ${input.text.length}` : input.kind)
})
