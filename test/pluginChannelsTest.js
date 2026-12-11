/* eslint-env mocha */

const assert = require('assert')
const { EventEmitter } = require('events')
const injectPluginChannels = require('../src/client/pluginChannels')

const CUSTOM = 'minecraft:test-channel'

function createClient () {
  const client = new EventEmitter()
  client.writes = []
  client.write = (name, params) => client.writes.push({ name, params })
  injectPluginChannels(client, { version: '1.21.4' })
  return client
}

describe('client plugin channels', () => {
  it('stops emitting a channel once it is unregistered', () => {
    const client = createClient()
    const received = []
    client.on(CUSTOM, (data) => received.push(data))

    client.registerChannel(CUSTOM)
    client.unregisterChannel(CUSTOM)

    client.emit('custom_payload', { channel: CUSTOM, data: Buffer.from([1]) })
    assert.deepStrictEqual(received, [])
  })

  it('keeps the built-in register channels usable after a custom channel is removed', () => {
    const client = createClient()
    const registered = []
    client.on('minecraft:register', (data) => registered.push(data))

    client.registerChannel(CUSTOM)
    client.unregisterChannel(CUSTOM)

    client.emit('custom_payload', { channel: 'minecraft:register', data: Buffer.from([1]) })
    assert.strictEqual(registered.length, 1)
  })
})
