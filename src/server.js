'use strict'

const net = require('net')
const EventEmitter = require('events').EventEmitter
const Client = require('./client')
const states = require('./states')
const nbt = require('prismarine-nbt')
const { createSerializer } = require('./transforms/serializer')

class Server extends EventEmitter {
  constructor (version, customPackets, hideErrors = false) {
    super()
    this.version = version
    this.socketServer = null
    this.cipher = null
    this.decipher = null
    this.clients = {}
    this.customPackets = customPackets
    this.hideErrors = hideErrors
    this.serializer = createSerializer({ state: 'play', isServer: true, version, customPackets })
  }

  listen (port, host) {
    const self = this
    let nextId = 0
    self.socketServer = net.createServer()
    self.socketServer.on('connection', socket => {
      const client = new Client(true, this.version, this.customPackets, this.hideErrors)
      client._end = client.end
      client.end = function end (endReason, fullReason) {
        // On 1.20.2+ the client enters the configuration state as soon as it
        // receives the login success packet, and play as soon as it receives
        // finish_configuration. The server only switches state when it
        // receives the matching acknowledgement, so encode the disconnect
        // packet for the state the client is actually in.
        const clientState = client._clientState ?? client.state
        const nbtReason = () => client._supportFeature('chatPacketsUseNbtComponents')
          ? nbt.comp({ text: nbt.string(endReason ?? '') })
          : JSON.stringify({ text: endReason })
        if (client.state === states.PLAY) {
          fullReason ||= nbtReason()
          client.write('kick_disconnect', { reason: fullReason })
        } else if (client.state === states.CONFIGURATION) {
          fullReason ||= nbtReason()
          if (clientState === states.PLAY) {
            // The client already switched to play after finish_configuration.
            // Keep the server state so the in-flight finish_configuration
            // acknowledgement is still processed, but encode the packet for play.
            client.writeRaw(self.serializer.createPacketBuffer({ name: 'kick_disconnect', params: { reason: fullReason } }))
          } else {
            client.write('disconnect', { reason: fullReason })
          }
        } else if (client.state === states.LOGIN) {
          if (clientState === states.CONFIGURATION) {
            // The client already switched to configuration after the login
            // success packet was sent.
            client.state = states.CONFIGURATION
            fullReason ||= nbtReason()
            client.write('disconnect', { reason: fullReason })
          } else {
            fullReason ||= JSON.stringify({ text: endReason })
            client.write('disconnect', { reason: fullReason })
          }
        }
        client._end(endReason)
      }
      client.id = nextId++
      self.clients[client.id] = client
      client.on('end', function () {
        delete self.clients[client.id]
      })
      client.setSocket(socket)
      self.emit('connection', client)
    })
    self.socketServer.on('error', function (err) {
      self.emit('error', err)
    })
    self.socketServer.on('close', function () {
      self.emit('close')
    })
    self.socketServer.on('listening', function () {
      self.emit('listening')
    })
    self.socketServer.listen(port, host)
  }

  close () {
    Object.keys(this.clients).forEach(clientId => {
      const client = this.clients[clientId]
      client.end('ServerShutdown')
    })
    this.socketServer.close()
  }

  writeToClients (clients, name, params) {
    if (clients.length === 0) return
    const buffer = this.serializer.createPacketBuffer({ name, params })
    clients.forEach(client => client.writeRaw(buffer))
  }
}

module.exports = Server
