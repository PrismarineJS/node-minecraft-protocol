/* eslint-env mocha */

const crypto = require('crypto')
const { once } = require('events')
const mc = require('../')
const assert = require('power-assert')
const { getPort } = require('./common/util')

const mcData = require('minecraft-data')

const loginDisconnectVersions = ['1.18.2', '1.19', '1.19.2', '1.19.4', '1.20', '1.20.1']
const configurationVersions = mc.supportedVersions.filter(v => mcData(v).supportFeature('hasConfigurationState'))
const allVersions = loginDisconnectVersions.concat(configurationVersions)

async function startServer (version, options = {}) {
  const port = await getPort()
  const server = mc.createServer({
    'online-mode': false,
    version,
    port,
    hideErrors: true,
    ...options
  })
  await once(server, 'listening')
  return { server, port }
}

async function closeServer (server) {
  server.close()
  await once(server, 'close')
}

function connectClient (version, port) {
  return mc.createClient({
    host: '127.0.0.1',
    port,
    username: 'test',
    version,
    auth: 'offline'
  })
}

function reasonText (reason) {
  return JSON.stringify(reason)
}

function reasonComponentText (reason) {
  if (typeof reason === 'string') return JSON.parse(reason).text ?? ''
  return reason.value?.text?.value ?? ''
}

describe('disconnecting during the login/configuration phase', function () {
  this.timeout(5000)

  for (const version of allVersions) {
    const hasConfigurationState = mcData(version).supportFeature('hasConfigurationState')

    it(`disconnects from the login event with the right packet (${version})`, async function () {
      const { server, port } = await startServer(version)
      server.on('login', (client) => client.end('Test'))
      const client = connectClient(version, port)
      const expectedEvent = hasConfigurationState ? 'disconnect' : 'kick_disconnect'
      const end = once(client, 'end')
      const [packet, metadata] = await once(client, expectedEvent)

      assert.strictEqual(metadata.state, hasConfigurationState ? 'configuration' : 'play')
      assert.ok(reasonText(packet.reason).includes('Test'))
      await end
      await closeServer(server)
    })
  }

  for (const version of configurationVersions) {
    it(`disconnects from the configuration state (${version})`, async function () {
      const { server, port } = await startServer(version)
      server.on('login', (client) => {
        client.once('state', (state) => {
          if (state === 'configuration') client.end('Test')
        })
      })
      const client = connectClient(version, port)
      const end = once(client, 'end')
      const [packet, metadata] = await once(client, 'disconnect')

      assert.strictEqual(metadata.state, 'configuration')
      assert.ok(reasonText(packet.reason).includes('Test'))
      await end
      await closeServer(server)
    })
  }

  it('sends a login disconnect before login success (1.19.2)', async function () {
    const { server, port } = await startServer('1.19.2', { enforceSecureProfile: true })
    const client = connectClient('1.19.2', port)
    const end = once(client, 'end')
    const [packet, metadata] = await once(client, 'disconnect')

    assert.strictEqual(metadata.state, 'login')
    assert.strictEqual(JSON.parse(packet.reason).translate, 'multiplayer.disconnect.missing_public_key')
    await end
    await closeServer(server)
  })

  for (const version of ['1.20.4', '1.20.6', '1.21.1']) {
    it(`disconnects from the login event without a reason (${version})`, async function () {
      const { server, port } = await startServer(version)
      server.on('login', (client) => client.end())
      const client = connectClient(version, port)
      const end = once(client, 'end')
      const [packet, metadata] = await once(client, 'disconnect')

      assert.strictEqual(metadata.state, 'configuration')
      assert.strictEqual(reasonComponentText(packet.reason), '')
      await end
      await closeServer(server)
    })

    it(`disconnects from a finish_configuration listener with a play kick (${version})`, async function () {
      const { server, port } = await startServer(version)
      server.on('login', (client) => {
        // Runs before the internal finish_configuration listener (registered
        // later), while the server is still in the configuration state.
        client.once('finish_configuration', () => client.end('Test'))
      })
      const client = connectClient(version, port)
      const end = once(client, 'end')
      const [packet, metadata] = await once(client, 'kick_disconnect')

      assert.strictEqual(metadata.state, 'play')
      assert.ok(reasonText(packet.reason).includes('Test'))
      await end
      await closeServer(server)
    })
  }

  it('parses the PKCS#1 profile public key sent by 1.19.0 clients', async function () {
    const { server, port } = await startServer('1.19', { enforceSecureProfile: true })
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const publicKeyDER = publicKey.export({ type: 'pkcs1', format: 'der' })
    const client = connectClient('1.19', port)
    client.profileKeys = {
      // 1.19.0 clients send the PKCS#1 ("RSA PUBLIC KEY") DER encoding
      public: { export: () => publicKeyDER },
      expiresOn: new Date(Date.now() + 60 * 60 * 1000),
      signature: crypto.sign('sha256WithRSAEncryption', Buffer.from('payload'), privateKey)
    }
    const end = once(client, 'end')
    const [packet, metadata] = await once(client, 'disconnect')

    assert.strictEqual(metadata.state, 'login')
    // The key parsed fine, so the server checks Mojang's signature instead of
    // failing with "Unable to parse profile public key"
    assert.strictEqual(JSON.parse(packet.reason).translate, 'multiplayer.disconnect.invalid_public_key_signature')
    await end
    await closeServer(server)
  })

  it('sends the 1.19.0 profile public key as PKCS#1 DER', async function () {
    const { server, port } = await startServer('1.19', { enforceSecureProfile: true })
    const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const pkcs1 = publicKey.export({ type: 'pkcs1', format: 'der' })
    const spki = publicKey.export({ type: 'spki', format: 'der' })
    let loginStart
    server.on('connection', (client) => {
      client.on('login_start', (packet) => { loginStart = packet })
    })
    const client = connectClient('1.19', port)
    client.profileKeys = {
      public: publicKey,
      expiresOn: new Date(Date.now() + 60 * 60 * 1000),
      signature: crypto.randomBytes(256)
    }
    await once(client, 'end')

    assert.ok(loginStart?.signature, 'expected a login_start packet with profile key data')
    assert.ok(loginStart.signature.publicKey.equals(pkcs1))
    assert.ok(!loginStart.signature.publicKey.equals(spki))
    await closeServer(server)
  })
})
