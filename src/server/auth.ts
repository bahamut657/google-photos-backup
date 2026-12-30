// Passwords (scrypt), accesses kept in memory and the block after repeated wrong passwords.

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { ProfileStore } from './profiles.ts'

export interface PasswordHash {
  salt: string
  hash: string
}

const keyLength = 64

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, (error, key) => (error ? reject(error) : resolve(key)))
  })

export const hashPassword = async (password: string): Promise<PasswordHash> => {
  const salt = randomBytes(16)
  return { salt: salt.toString('hex'), hash: (await derive(password, salt)).toString('hex') }
}

export const verifyPassword = async (password: string, stored: PasswordHash): Promise<boolean> => {
  const expected = Buffer.from(stored.hash, 'hex')
  const actual = await derive(password, Buffer.from(stored.salt, 'hex'))
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

export const accessLifetimeMs = 7 * 24 * 60 * 60 * 1000
export const maxFailures = 5
export const blockMs = 60 * 1000

export type LoginResult = { ok: true; token: string } | { ok: false; reason: 'invalid' | 'blocked' }

interface Access {
  name: string
  // the password hash at the time of the login: a new password closes the access
  fingerprint: string
  expiresAt: number
}

export class Auth {
  private readonly store: ProfileStore
  private readonly now: () => number
  private readonly accesses = new Map<string, Access>()
  private readonly attempts = new Map<string, { failures: number; blockedUntil: number }>()

  constructor(store: ProfileStore, now: () => number = Date.now) {
    this.store = store
    this.now = now
  }

  // The block is per profile, not per address: behind the proxy every connection comes from the same one.
  async login(name: string, password: string): Promise<LoginResult> {
    const profile = await this.store.get(name)
    if (!profile) return { ok: false, reason: 'invalid' }

    let attempt = this.attempts.get(name)
    if (attempt && attempt.failures >= maxFailures) {
      if (this.now() < attempt.blockedUntil) return { ok: false, reason: 'blocked' }
      attempt = undefined
    }
    // counted before the (slow) check, so that attempts sent together cannot get past the limit
    this.attempts.set(name, { failures: (attempt?.failures ?? 0) + 1, blockedUntil: this.now() + blockMs })
    if (!(await verifyPassword(password, profile))) return { ok: false, reason: 'invalid' }
    this.attempts.delete(name)

    this.dropExpired()
    const token = randomBytes(32).toString('base64url')
    this.accesses.set(token, { name, fingerprint: profile.hash, expiresAt: this.now() + accessLifetimeMs })
    return { ok: true, token }
  }

  // The profile of an access, or null when it is unknown or no longer valid
  async profileOf(token: string | undefined): Promise<string | null> {
    const access = token === undefined ? undefined : this.accesses.get(token)
    if (!token || !access) return null
    const profile = await this.store.get(access.name)
    if (this.now() >= access.expiresAt || profile?.hash !== access.fingerprint) {
      this.accesses.delete(token)
      return null
    }
    return access.name
  }

  logout(token: string): void {
    this.accesses.delete(token)
  }

  private dropExpired(): void {
    for (const [token, access] of this.accesses) if (this.now() >= access.expiresAt) this.accesses.delete(token)
  }
}
