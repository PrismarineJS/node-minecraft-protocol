/* eslint-env mocha */
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createSerializer, createDeserializer } = require('../src/transforms/serializer')
const crypto = require('node:crypto')
const { sessionKeys } = require('../src/transforms/sessionKeys')
const minecraft = require('../src/datatypes/minecraft')

describe('26.4v wire codecs', () => {
  for (const compiled of [true, false]) {
    function check (state, toClient, name, params, hex) {
      const options = { version: '26.4', state, compiled }
      const ser = createSerializer({ ...options, isServer: toClient })
      const des = createDeserializer({ ...options, isServer: !toClient })
      const buffer = Buffer.from(hex, 'hex')
      const decoded = des.parsePacketBuffer(buffer)
      assert.equal(decoded.metadata.size, buffer.length)
      assert.equal(decoded.data.name, name)
      assert.deepEqual(ser.createPacketBuffer({ name, params }), buffer)
      assert.deepEqual(ser.createPacketBuffer(decoded.data), buffer)
      return decoded.data.params
    }

    it(`reads flat and stepped entity motion with compiled=${compiled}`, () => {
      const linear = { onGround: true, steps: [{ ticks: 0, dX: -2, dY: 1, dZ: 3 }] }
      const stepped = { onGround: false, startImmediately: true, steps: [{ ticks: 2, dX: 7, dY: -2, dZ: 4 }, { ticks: 128, dX: 0, dY: 5, dZ: -1 }] }
      const flat = { entityId: 42, move: linear }
      const rotated = { entityId: 42, move: stepped, yaw: -5, pitch: 1 }
      assert.deepEqual(check('play', true, 'rel_entity_move', flat, '372a01fffe00010003'), flat)
      assert.deepEqual(check('play', true, 'entity_move_look', rotated, '382a0401020007fffe0004800100000005fffffb01'), rotated)
    })

    it(`reads captured villager metadata with compiled=${compiled}`, () => {
      const params = {
        entityId: 384,
        metadata: [
          { key: 9, type: 'float', value: 20 },
          { key: 21, type: 'villager_data', value: { villagerType: 2, villagerProfession: 4, level: 1 } },
          { key: 22, type: 'boolean', value: true }
        ]
      }
      assert.deepEqual(check('play', true, 'entity_metadata', params, '668003090341a000001512020401160801ff'), params)
    })

    it(`reads connection-option messages with compiled=${compiled}`, () => {
      check('login', true, 'compress', { threshold: 256 }, '038002')
      check('login', true, 'apply_options', { options: 1 }, '0601')
      check('login', false, 'options_applied', {}, '05')
    })
  }

  it('encodes signed VarLong metadata and game ticks beyond 32 bits', () => {
    const [read, write, sizeOf] = minecraft.varlong
    for (const [value, hex] of [[-20, 'ecffffffffffffffff01'], [2 ** 32, '8080808010'], [2n ** 60n, '808080808080808010']]) {
      const expected = Buffer.from(hex, 'hex')
      const buffer = Buffer.alloc(3 + sizeOf(value))
      assert.equal(write(value, buffer, 3), buffer.length)
      assert.deepEqual(buffer.subarray(3), expected)
      assert.deepEqual(read(buffer, 3), { value, size: expected.length })
    }
  })

  it('distinguishes a 26.3 stepped move from the 26.4 form', () => {
    const data = Buffer.from('03040005fffa0007', 'hex')
    const result = minecraft.entityDelta[0](data, 0)
    assert.deepEqual(result.value, { onGround: true, steps: [{ ticks: 4, dX: 5, dY: -6, dZ: 7 }] })
    assert.equal(result.size, data.length)
    assert.throws(() => minecraft.entityDeltaV2[0](data, 0), /Incomplete/)
  })

  it('sends plain login acknowledgement and compresses configuration settings', () => {
    const client = new EventEmitter()
    client.version = '26.4'
    client.state = 'login'
    const writes = []
    client.write = (name) => writes.push([name, client.state, client.compressionThreshold])
    require('../src/client/play')(client, {})
    require('../src/client/compress')(client, { protocolVersion: 778 })
    client.emit('compress', { threshold: 256 })
    assert.equal(client.compressionThreshold, undefined)
    client.emit('success', { username: 'Player', uuid: '00000000-0000-0000-0000-000000000001', options: 2 })
    assert.deepEqual(writes, [['login_acknowledged', 'login', undefined], ['settings', 'configuration', 256]])
  })

  it('acknowledges an X25519 key exchange before activating encryption', () => {
    const serverPair = require('../src/transforms/sessionKeys').keyPair()
    const client = new EventEmitter()
    Object.assign(client, { version: '26.4', username: 'Player' })
    const writes = []
    client.write = (name, params) => writes.push({ name, params, encrypted: !!client.cipher })
    client.setEncryptionStreams = (cipher, decipher) => Object.assign(client, { cipher, decipher })
    require('../src/client/encrypt')(client, { protocolVersion: 778 })
    require('../src/client/play')(client, {})
    client.emit('encryption_begin', { publicKey: serverPair.publicKey, serverId: 'server', salt: 42n, shouldAuthenticate: false })
    assert.equal(writes[0].name, 'encryption_begin')
    const { publicKey, signature } = writes[0].params
    const server = sessionKeys(serverPair, serverPair.publicKey, publicKey, 'server', 'Player', 42n, 778, false, true)
    assert.deepEqual(signature, server.signature)
    client.emit('apply_options', { options: 1 })
    assert.deepEqual(writes[1], { name: 'options_applied', params: {}, encrypted: false })
    const cleartext = Buffer.from('login')
    assert.deepEqual(server.decipher.update(client.cipher.update(cleartext)), cleartext)
    assert.deepEqual(client.decipher.update(server.cipher.update(cleartext)), cleartext)
  })

  it('derives separate directional streams and matching login digests', () => {
    // RFC 7748 section 6.1 X25519 keys. Expected digests and ciphertext
    // were computed independently with Python hashlib and OpenSSL.
    function pair (raw) {
      const key = Buffer.from('302e020100300506032b656e04220420' + raw, 'hex')
      const privateKey = crypto.createPrivateKey({ key, type: 'pkcs8', format: 'der' })
      return { privateKey, publicKey: crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }) }
    }
    const server = pair('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a')
    const client = pair('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb')
    const params = [server.publicKey, client.publicKey, 'server', 'Player', -15n, 778, true]
    const a = sessionKeys(server, ...params, true)
    const b = sessionKeys(client, ...params, false)
    assert.deepEqual(a.signature, b.signature)
    assert.equal(a.signature.toString('hex'), 'da65508262eb960e7189602ec37c2ace3f7c3236cc254254908cf1af1d38f8c2')
    assert.equal(a.serverId, 'Q7BVKJ7SBEA43KASGE3N63Q42S8ISTUKG1BCS7PU')
    assert.equal(a.serverId, b.serverId)
    const plain = Buffer.from('connection options')
    const serverWire = a.cipher.update(plain)
    const clientWire = b.cipher.update(plain)
    assert.equal(serverWire.toString('hex'), '153bf7b38efeb2e3419415b411219970838d')
    assert.equal(clientWire.toString('hex'), 'cacce635f1adead8d6e701469283c7429f46')
    assert.deepEqual(b.decipher.update(serverWire), plain)
    assert.deepEqual(a.decipher.update(clientWire), plain)
  })
})
