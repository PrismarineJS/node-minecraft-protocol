function applyLoginOptions (client, options) {
  if (options & 1) {
    const streams = client.pendingEncryption
    if (!streams) throw new Error('Server requested encryption before exchanging keys')
    client.setEncryptionStreams(streams.cipher, streams.decipher)
    delete client.pendingEncryption
  }
  if (options & 2) {
    if (client.pendingCompressionThreshold == null) throw new Error('Server requested compression before sending its threshold')
    client.compressionThreshold = client.pendingCompressionThreshold
    delete client.pendingCompressionThreshold
  }
}

module.exports = applyLoginOptions
