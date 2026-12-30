// What passes between the server and the process of the Google login (googleLogin.ts). Neither the typed text
// nor the images are ever written anywhere.

export type LoginKey = 'Enter' | 'Tab' | 'Backspace'

export type LoginInput =
  | { kind: 'click'; x: number; y: number }
  | { kind: 'scroll'; dy: number }
  | { kind: 'text'; text: string }
  | { kind: 'key'; key: LoginKey }
  | { kind: 'back' }

export type LoginEvent =
  // a JPEG image of the browser, in base64
  | { type: 'frame'; data: string }
  // the library of the user is on screen: the session is saved and the process ends
  | { type: 'linked' }

export const loginViewports = {
  wide: { width: 1280, height: 720 },
  // for a phone: at 1280 pixels the text of the page could not be read
  narrow: { width: 480, height: 720 }
}
