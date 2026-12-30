import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isSessionValid } from '../src/session.ts'

describe('isSessionValid', () => {
  it('accepts the library, with or without the account index', () => {
    assert.equal(isSessionValid('https://photos.google.com/'), true)
    assert.equal(isSessionValid('https://photos.google.com/u/1/'), true)
  })

  it('refuses the presentation page shown without a session', () => {
    assert.equal(isSessionValid('https://www.google.com/photos/about/'), false)
  })

  it('refuses the sign-in page', () => {
    assert.equal(
      isSessionValid('https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fphotos.google.com%2F'),
      false
    )
  })
})
