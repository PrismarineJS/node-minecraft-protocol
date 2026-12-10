const crypto = require('crypto')

// Minecraft 26.4 SessionKeyExchange.SALT, appended to the server's 64-bit salt.
const fixedSalt = Buffer.from('2c57d311d9daf28773382f892c0a48fc5e4ac355533c9a90', 'hex')

function keyPair () {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519')
  return { privateKey, publicKey: publicKey.export({ type: 'spki', format: 'der' }) }
}

// Vanilla seeds java.util.Random with Arrays.hashCode(integritySignature), then
// calls nextBytes for the server-to-client and client-to-server IVs in that order.
function initialVectors (signature) {
  let hash = 1
  for (const value of signature) hash = (Math.imul(hash, 31) + (value << 24 >> 24)) | 0
  const multiplier = 0x5deece66dn
  let seed = (BigInt(hash) ^ multiplier) & 0xffffffffffffn
  const ivs = Buffer.alloc(32)
  for (let i = 0; i < ivs.length; i += 4) {
    seed = (seed * multiplier + 11n) & 0xffffffffffffn
    ivs.writeUInt32LE(Number(seed >> 16n), i)
  }
  return ivs
}

function sessionKeys (pair, serverKey, clientKey, serverName, clientName, salt, protocol, authenticate, isServer) {
  const peer = crypto.createPublicKey({ type: 'spki', format: 'der', key: isServer ? clientKey : serverKey })
  const shared = crypto.diffieHellman({ privateKey: pair.privateKey, publicKey: peer })
  const nonce = Buffer.alloc(8)
  nonce.writeBigInt64BE(BigInt(salt))
  const version = Buffer.alloc(4)
  version.writeInt32BE(protocol)
  const hkdfSalt = Buffer.concat([nonce, fixedSalt])
  const names = `a=${serverName};b=${clientName}`
  const connection = `${names};protocol=${protocol}`
  const derive = (info, size) => Buffer.from(crypto.hkdfSync('sha256', shared, hkdfSalt, info, size))

  const signature = crypto.createHmac('sha256', derive('verify;' + names, 32))
    .update(version).update('+').update(nonce).update('+').update(Buffer.from([authenticate ? 1 : 2]))
    .update('+' + serverName + '+').update(serverKey).update('+' + clientName + '+').update(clientKey).digest()
  const digest = crypto.createHmac('sha256', derive('authenticate;' + names, 32))
    .update(serverKey).update('+').update(clientKey).digest().subarray(0, 25)
  // 25 bytes form exactly forty base32hex digits, including leading zeroes.
  const serverId = BigInt('0x' + digest.toString('hex')).toString(32).toUpperCase().padStart(40, '0')
  const ivs = initialVectors(signature)
  const outgoing = isServer ? 'a_to_b;' : 'b_to_a;'
  const incoming = isServer ? 'b_to_a;' : 'a_to_b;'
  return {
    signature,
    serverId,
    cipher: crypto.createCipheriv('aes-128-cfb8', derive(outgoing + connection, 16), isServer ? ivs.subarray(0, 16) : ivs.subarray(16)),
    decipher: crypto.createDecipheriv('aes-128-cfb8', derive(incoming + connection, 16), isServer ? ivs.subarray(16) : ivs.subarray(0, 16))
  }
}

module.exports = { keyPair, sessionKeys }
