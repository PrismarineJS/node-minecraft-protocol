/* eslint-env mocha */

const assert = require('assert')
const EventEmitter = require('events')
const pluginChannels = require('../src/client/pluginChannels')

describe('pluginChannels', () => {
  it('unregisterChannel removes the requested channel instead of index 0', () => {
    const client = new EventEmitter()
    client.write = () => {}

    pluginChannels(client, { version: '1.20.4' })
    client.registerChannel('test:channel', ['string', []])

    const registerEvents = []
    const testEvents = []
    client.on('minecraft:register', data => registerEvents.push(data))
    client.on('test:channel', data => testEvents.push(data))

    client.unregisterChannel('test:channel')

    // Built-in minecraft:register at index 0 must still be active
    client.emit('custom_payload', {
      channel: 'minecraft:register',
      data: Buffer.from('other:channel\0')
    })
    assert.deepStrictEqual(registerEvents, [['other:channel']])

    // Unregistered test:channel must no longer emit
    client.emit('custom_payload', {
      channel: 'test:channel',
      data: Buffer.from('\x02hi')
    })
    assert.deepStrictEqual(testEvents, [])
  })

  it('unregisterChannel can remove the channel at index 0', () => {
    const client = new EventEmitter()
    client.write = () => {}

    pluginChannels(client, { version: '1.20.4' })

    const registerEvents = []
    client.on('minecraft:register', data => registerEvents.push(data))

    client.unregisterChannel('minecraft:register')

    client.emit('custom_payload', {
      channel: 'minecraft:register',
      data: Buffer.from('other:channel\0')
    })
    assert.deepStrictEqual(registerEvents, [])
  })
})
