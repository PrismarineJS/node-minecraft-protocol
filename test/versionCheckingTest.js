/* eslint-env mocha */

const assert = require('assert')
const { EventEmitter } = require('events')
const inject = require('../src/client/versionChecking')
const states = require('../src/states')

function loginClient () {
  const client = new EventEmitter()
  client.state = states.LOGIN
  client.version = '1.21.1'
  const errors = []
  let ended = null
  client.on('error', error => errors.push(error))
  client.end = reason => { ended = reason }
  return { client, errors, getEnded: () => ended }
}

describe('version checking on disconnect', () => {
  it('ignores a translated disconnect with no with list', () => {
    const { client, errors, getEnded } = loginClient()
    inject(client, {})
    assert.doesNotThrow(() => client.emit('disconnect', {
      reason: JSON.stringify({ translate: 'multiplayer.disconnect.outdated_client' })
    }))
    assert.strictEqual(errors.length, 0)
    assert.strictEqual(getEnded(), null)
  })

  it('ignores a disconnect with an empty extra list', () => {
    const { client, errors, getEnded } = loginClient()
    inject(client, {})
    assert.doesNotThrow(() => client.emit('disconnect', {
      reason: JSON.stringify({ extra: [] })
    }))
    assert.strictEqual(errors.length, 0)
    assert.strictEqual(getEnded(), null)
  })

  it('still reports a real version mismatch', () => {
    const { client, errors, getEnded } = loginClient()
    inject(client, {})
    client.emit('disconnect', {
      reason: JSON.stringify({ translate: 'multiplayer.disconnect.outdated_client', with: ['1.21.4'] })
    })
    assert.strictEqual(errors.length, 1)
    assert.match(errors[0].message, /This server is version 1.21.4/)
    assert.strictEqual(getEnded(), 'differentVersionError')
  })

  it('still parses a plain text version hint', () => {
    const { client, errors } = loginClient()
    inject(client, {})
    client.emit('disconnect', { reason: JSON.stringify('Outdated client! Please use 1.20.4') })
    assert.strictEqual(errors.length, 1)
    assert.match(errors[0].message, /This server is version 1.20.4/)
  })
})
