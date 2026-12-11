/* eslint-env mocha */

const assert = require('assert')
const { EventEmitter } = require('events')
const injectChatPlugin = require('../src/client/chat')
const { computeChatChecksum } = require('../src/datatypes/checksums')

function createClient (version) {
  const client = new EventEmitter()
  client.version = version
  client.uuid = '00000000-0000-0000-0000-000000000001'
  client.writes = []
  client.write = (name, data) => client.writes.push({ name, data })
  injectChatPlugin(client, {})
  return client
}

describe('client last seen message ledger', () => {
  it('keeps the offset after an unsigned chat_command on 1.20.5+', () => {
    // No profile keys: the command goes out as the plain chat_command, whose
    // 1.20.5+ schema is { command } and carries no acknowledgement.
    const client = createClient('1.21.4')
    client._lastSeenMessages.pending = 3

    client._signedChat('/help', { timestamp: 1n, salt: 1n })

    assert.strictEqual(client.writes.length, 1)
    assert.strictEqual(client.writes[0].name, 'chat_command')
    assert.strictEqual(client._lastSeenMessages.pending, 3)
  })

  it('clears the offset where chat_command still carries the acknowledgement', () => {
    // Before 1.20.5 there is no separate signed command packet: chat_command
    // itself carries messageCount, so the server does consume the entries.
    const client = createClient('1.20.4')
    client._lastSeenMessages.pending = 3

    client._signedChat('/help', { timestamp: 1n, salt: 1n })

    assert.strictEqual(client.writes[0].name, 'chat_command')
    assert.strictEqual(client.writes[0].data.messageCount, 3)
    assert.strictEqual(client._lastSeenMessages.pending, 0)
  })

  it('keeps the ring position when a message is hidden', () => {
    const client = createClient('1.21.4')
    const ledger = client._lastSeenMessages
    const signature = Buffer.from([1, 2, 3])

    ledger.push(signature)
    ledger.push(Buffer.from([4, 5, 6]))
    const offsetBefore = ledger.offset
    const pendingBefore = ledger.pending

    // A fresh Buffer with the same bytes: a reference comparison cannot match it.
    client.emit('hide_message', { signature: Buffer.from([1, 2, 3]) })

    assert.strictEqual(client._lastSeenMessages, ledger)
    assert.strictEqual(ledger.offset, offsetBefore)
    assert.strictEqual(ledger.pending, pendingBefore)
    assert.strictEqual(ledger[0], null)
    assert.notStrictEqual(ledger[1], null)
    assert.doesNotThrow(() => computeChatChecksum(ledger))
  })
})
