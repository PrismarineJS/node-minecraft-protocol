/* eslint-env mocha */

const assert = require('assert')
const { EventEmitter } = require('events')
const injectServerChatPlugin = require('../src/server/chat')

const SERVER_UUID = '00000000-0000-0000-0000-000000000001'
const SENDER_UUID = '00000000-0000-0000-0000-000000000002'

// A 1.19.2 client: chained chat with hashing, before chat sessions were
// introduced. 1.19.2 is the only supported version that uses the server's
// `Pending` message store, which 1.19.3+ replaced with `LastSeenMessages`.
function createServerClient () {
  const client = new EventEmitter()
  client.uuid = SERVER_UUID
  client.address = '127.0.0.1:0'
  client.socket = { address: () => ({ address: '127.0.0.1', port: 0 }) }
  client.settings = { disabledChat: false }
  client.supportFeature = (feature) => feature === 'signedChat' || feature === 'chainedChatWithHashing'
  client.verifyMessage = () => true
  client.ended = []
  client.end = (reason) => client.ended.push(reason)
  return client
}

function createValidatingClient () {
  const client = createServerClient()
  client.errors = []
  client.on('error', (err) => client.errors.push(err))
  injectServerChatPlugin(client, {}, { enforceSecureProfile: true, hideErrors: true })
  return client
}

describe('server chat validation on 1.19.2', () => {
  const signature = Buffer.alloc(256, 1)
  const sent = { senderUuid: SENDER_UUID, signature, timestamp: 1n }

  it('keeps an acknowledged message acknowledged in later packets', () => {
    const client = createValidatingClient()
    assert.strictEqual(client.logSentMessageFromPeer(sent), true)

    const packet = { previousMessages: [{ messageSender: SENDER_UUID, messageSignature: signature }] }

    client.emit('message_acknowledgement', packet)
    client.emit('message_acknowledgement', packet)

    assert.deepStrictEqual(client.errors, [])
    assert.deepStrictEqual(client.ended, [])
  })

  it('disconnects when the client acknowledges a message that was never sent', () => {
    const client = createValidatingClient()
    assert.strictEqual(client.logSentMessageFromPeer(sent), true)

    client.emit('message_acknowledgement', {
      previousMessages: [{ messageSender: SENDER_UUID, messageSignature: Buffer.alloc(256, 9) }]
    })

    assert.deepStrictEqual(client.errors, [])
    assert.deepStrictEqual(client.ended, ['multiplayer.disconnect.chat_validation_failed'])
  })
})
