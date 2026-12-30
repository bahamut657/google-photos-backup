// The household profiles: valid names, profiles.json (name, salt and password hash) and the working folders.
// profiles.json is written only by the administrator's command: the server reads it again when it changes.

import fsP from 'node:fs/promises'
import path from 'node:path'
import { errorCode, errorMessage } from '../deletion.ts'
import type { PasswordHash } from './auth.ts'

export interface Profile extends PasswordHash {
  name: string
}

// lowercase letters without accents, digits and hyphens: a name is always a single, safe folder name
const namePattern = /^[a-z0-9][a-z0-9-]{0,31}$/

export const isValidName = (name: unknown): name is string => typeof name === 'string' && namePattern.test(name)

const invalidName = (name: string): Error =>
  new Error(
    `Invalid profile name "${name}": use lowercase letters without accents, digits and hyphens, start with a letter or a digit, at most 32 characters`
  )

export class ProfileStore {
  readonly dataDir: string
  readonly file: string
  private cache: { version: string; profiles: Profile[] } | null = null

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir)
    this.file = path.join(this.dataDir, 'profiles.json')
  }

  // the working folder of a profile; refuses any name that could lead out of the profiles folder
  folder(name: string): string {
    if (!isValidName(name)) throw invalidName(name)
    return path.join(this.dataDir, 'profiles', name)
  }

  async list(): Promise<Profile[]> {
    let version: string
    let content: string
    try {
      const stat = await fsP.stat(this.file)
      version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`
      if (this.cache?.version === version) return this.cache.profiles
      content = await fsP.readFile(this.file, 'utf-8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    }
    let profiles: unknown
    try {
      profiles = (JSON.parse(content) as { profiles?: unknown }).profiles
    } catch (error) {
      // never overwritten: it is the only record of the passwords
      throw new Error(`Cannot parse ${this.file} (${errorMessage(error)}). Fix or remove it.`, { cause: error })
    }
    if (!Array.isArray(profiles)) throw new Error(`Cannot parse ${this.file} (no list of profiles). Fix or remove it.`)
    this.cache = { version, profiles: profiles as Profile[] }
    return this.cache.profiles
  }

  async get(name: string): Promise<Profile | null> {
    return (await this.list()).find(profile => profile.name === name) ?? null
  }

  // Creates the profile and its working folder. A folder already there is used as it is.
  async add(name: string, password: PasswordHash): Promise<void> {
    const folder = this.folder(name)
    const profiles = await this.list()
    if (profiles.some(profile => profile.name === name)) throw new Error(`The profile "${name}" already exists`)
    await this.privateFolder(path.dirname(folder))
    await this.privateFolder(folder)
    await this.save([...profiles, { name, ...password }])
  }

  async setPassword(name: string, password: PasswordHash): Promise<void> {
    const profiles = await this.existing(name)
    await this.save(profiles.map(profile => (profile.name === name ? { name, ...password } : profile)))
  }

  // Removes the access only: the working folder, photos included, stays on disk.
  async remove(name: string): Promise<void> {
    const profiles = await this.existing(name)
    await this.save(profiles.filter(profile => profile.name !== name))
  }

  private async existing(name: string): Promise<Profile[]> {
    const profiles = await this.list()
    if (!profiles.some(profile => profile.name === name)) throw new Error(`The profile "${name}" does not exist`)
    return profiles
  }

  // readable only by the user the server runs as (the chmod does not depend on the umask)
  private async privateFolder(folder: string): Promise<void> {
    await fsP.mkdir(folder, { recursive: true })
    await fsP.chmod(folder, 0o700)
  }

  private async save(profiles: Profile[]): Promise<void> {
    await fsP.mkdir(this.dataDir, { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    await fsP.writeFile(tmp, JSON.stringify({ profiles }, null, 2) + '\n', { mode: 0o600 })
    await fsP.chmod(tmp, 0o600)
    await fsP.rename(tmp, this.file)
    this.cache = null
  }
}
