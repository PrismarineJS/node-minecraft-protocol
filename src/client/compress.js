module.exports = function (client, options) {
  client.once('compress', (packet) => {
    if (options.protocolVersion >= 778) client.pendingCompressionThreshold = packet.threshold
    else onCompressionRequest(packet)
  })
  client.on('set_compression', onCompressionRequest)

  function onCompressionRequest (packet) {
    client.compressionThreshold = packet.threshold
  }
  // TODO: refactor with transforms/compression.js -- enable it here
}
