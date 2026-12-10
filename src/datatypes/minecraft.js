'use strict'

const nbt = require('prismarine-nbt')
const UUID = require('uuid-1345')
const zlib = require('zlib')
const { varint, varint64 } = require('protodef').types
const [readVarInt, writeVarInt, sizeOfVarInt] = varint
const [readLpVec3, writeLpVec3, sizeOfLpVec3] = require('./lpVec3')

const entityDelta = require('./entityDelta')

module.exports = {
  entityDelta: entityDelta(false),
  entityDeltaV2: entityDelta(true),
  nullableVarInt: [readNullableVarInt, writeNullableVarInt, sizeOfNullableVarInt],
  varlong: [readVarLong, writeVarLong, sizeOfVarLong],
  UUID: [readUUID, writeUUID, 16],
  compressedNbt: [readCompressedNbt, writeCompressedNbt, sizeOfCompressedNbt],
  registryEntryHolder: [readHolder, writeHolder, sizeOfHolder],
  registryEntryHolderSet: [readHolderSet, writeHolderSet, sizeOfHolderSet],
  restBuffer: [readRestBuffer, writeRestBuffer, sizeOfRestBuffer],
  entityMetadataLoop: [readEntityMetadata, writeEntityMetadata, sizeOfEntityMetadata],
  topBitSetTerminatedArray: [readTopBitSetTerminatedArray, writeTopBitSetTerminatedArray, sizeOfTopBitSetTerminatedArray],
  lpVec3: [readLpVec3, writeLpVec3, sizeOfLpVec3]
}
const PartialReadError = require('protodef').utils.PartialReadError

function readHolder (buffer, offset, { baseName, otherwise }, context) {
  const id = readVarInt(buffer, offset)
  if (id.value !== 0) return { value: { [baseName]: id.value - 1 }, size: id.size }
  const entry = this.read(buffer, offset + id.size, otherwise.type, context)
  return { value: { [otherwise.name]: entry.value }, size: id.size + entry.size }
}

function writeHolder (value, buffer, offset, { baseName, otherwise }, context) {
  if (value[baseName] != null) return writeVarInt(value[baseName] + 1, buffer, offset)
  return this.write(value[otherwise.name], buffer, writeVarInt(0, buffer, offset), otherwise.type, context)
}

function sizeOfHolder (value, { baseName, otherwise }, context) {
  if (value[baseName] != null) return sizeOfVarInt(value[baseName] + 1)
  return 1 + this.sizeOf(value[otherwise.name], otherwise.type, context)
}

function readHolderSet (buffer, offset, { base, otherwise }, context) {
  const count = readVarInt(buffer, offset)
  if (count.value === 0) {
    const tag = this.read(buffer, offset + count.size, base.type, context)
    return { value: { [base.name]: tag.value }, size: count.size + tag.size }
  }
  const entries = []
  let size = count.size
  for (let i = 1; i < count.value; i++) {
    const entry = this.read(buffer, offset + size, otherwise.type, context)
    entries.push(entry.value)
    size += entry.size
  }
  return { value: { [otherwise.name]: entries }, size }
}

function writeHolderSet (value, buffer, offset, { base, otherwise }, context) {
  if (value[base.name] != null) return this.write(value[base.name], buffer, writeVarInt(0, buffer, offset), base.type, context)
  const entries = value[otherwise.name]
  offset = writeVarInt(entries.length + 1, buffer, offset)
  for (const entry of entries) offset = this.write(entry, buffer, offset, otherwise.type, context)
  return offset
}

function sizeOfHolderSet (value, { base, otherwise }, context) {
  if (value[base.name] != null) return 1 + this.sizeOf(value[base.name], base.type, context)
  const entries = value[otherwise.name]
  return sizeOfVarInt(entries.length + 1) + entries.reduce((n, entry) => n + this.sizeOf(entry, otherwise.type, context), 0)
}

function readNullableVarInt (buffer, offset) {
  const { value, size } = readVarInt(buffer, offset)
  return { value: value === 0 ? null : (value - 1) | 0, size }
}

function writeNullableVarInt (value, buffer, offset) {
  return writeVarInt(value == null ? 0 : value + 1, buffer, offset)
}

function sizeOfNullableVarInt (value) {
  return sizeOfVarInt(value == null ? 0 : value + 1)
}

function readVarLong (buffer, offset) {
  const { value, size } = varint64[0](buffer, offset)
  const signed = BigInt.asIntN(64, value)
  const number = Number(signed)
  return { value: Number.isSafeInteger(number) ? number : signed, size }
}

function writeVarLong (value, buffer, offset) {
  return varint64[1](BigInt.asUintN(64, BigInt(value)), buffer, offset)
}

function sizeOfVarLong (value) {
  return varint64[2](BigInt.asUintN(64, BigInt(value)))
}

function readUUID (buffer, offset) {
  if (offset + 16 > buffer.length) { throw new PartialReadError() }
  return {
    value: UUID.stringify(buffer.slice(offset, 16 + offset)),
    size: 16
  }
}

function writeUUID (value, buffer, offset) {
  const buf = value.length === 32 ? Buffer.from(value, 'hex') : UUID.parse(value)
  buf.copy(buffer, offset)
  return offset + 16
}

function sizeOfNbt (value, { tagType } = { tagType: 'nbt' }) {
  return nbt.proto.sizeOf(value, tagType)
}

// Length-prefixed compressed NBT, see differences: http://wiki.vg/index.php?title=Slot_Data&diff=6056&oldid=4753
function readCompressedNbt (buffer, offset) {
  if (offset + 2 > buffer.length) { throw new PartialReadError() }
  const length = buffer.readInt16BE(offset)
  if (length === -1) return { size: 2 }
  if (offset + 2 + length > buffer.length) { throw new PartialReadError() }

  const compressedNbt = buffer.slice(offset + 2, offset + 2 + length)

  let nbtBuffer
  try {
    nbtBuffer = zlib.gunzipSync(compressedNbt) // TODO: async
  } catch (err) {
    throw new PartialReadError('zlib decompress failed: ' + err.message)
  }

  const results = nbt.proto.read(nbtBuffer, 0, 'nbt')
  return {
    size: length + 2,
    value: results.value
  }
}

function writeCompressedNbt (value, buffer, offset) {
  if (value === undefined) {
    buffer.writeInt16BE(-1, offset)
    return offset + 2
  }
  const nbtBuffer = Buffer.alloc(sizeOfNbt(value))
  nbt.proto.write(value, nbtBuffer, 0, 'nbt')

  const compressedNbt = zlib.gzipSync(nbtBuffer) // TODO: async
  compressedNbt.writeUInt8(0, 9) // clear the OS field to match MC

  buffer.writeInt16BE(compressedNbt.length, offset)
  compressedNbt.copy(buffer, offset + 2)
  return offset + 2 + compressedNbt.length
}

function sizeOfCompressedNbt (value) {
  if (value === undefined) { return 2 }

  const nbtBuffer = Buffer.alloc(sizeOfNbt(value, { tagType: 'nbt' }))
  nbt.proto.write(value, nbtBuffer, 0, 'nbt')

  const compressedNbt = zlib.gzipSync(nbtBuffer) // TODO: async

  return 2 + compressedNbt.length
}

function readRestBuffer (buffer, offset) {
  return {
    value: buffer.slice(offset),
    size: buffer.length - offset
  }
}

function writeRestBuffer (value, buffer, offset) {
  value.copy(buffer, offset)
  return offset + value.length
}

function sizeOfRestBuffer (value) {
  return value.length
}

function readEntityMetadata (buffer, offset, { type, endVal }) {
  let cursor = offset
  const metadata = []
  let item
  while (true) {
    if (offset + 1 > buffer.length) { throw new PartialReadError() }
    item = buffer.readUInt8(cursor)
    if (item === endVal) {
      return {
        value: metadata,
        size: cursor + 1 - offset
      }
    }
    const results = this.read(buffer, cursor, type, {})
    metadata.push(results.value)
    cursor += results.size
  }
}

function writeEntityMetadata (value, buffer, offset, { type, endVal }) {
  const self = this
  value.forEach(function (item) {
    offset = self.write(item, buffer, offset, type, {})
  })
  buffer.writeUInt8(endVal, offset)
  return offset + 1
}

function sizeOfEntityMetadata (value, { type }) {
  let size = 1
  for (let i = 0; i < value.length; ++i) {
    size += this.sizeOf(value[i], type, {})
  }
  return size
}

function readTopBitSetTerminatedArray (buffer, offset, { type }) {
  let cursor = offset
  const values = []
  while (true) {
    if (cursor >= buffer.length) { throw new PartialReadError() }
    const item = buffer[cursor]
    buffer[cursor] = item & 127
    let results
    try {
      results = this.read(buffer, cursor, type, {})
    } finally {
      buffer[cursor] = item
    }
    values.push(results.value)
    cursor += results.size
    if ((item & 128) === 0) { // check if top bit is set, if not last value
      return {
        value: values,
        size: cursor - offset
      }
    }
  }
}

function writeTopBitSetTerminatedArray (value, buffer, offset, { type }) {
  const self = this
  let prevOffset = offset
  value.forEach(function (item, i) {
    prevOffset = offset
    offset = self.write(item, buffer, offset, type, {})
    buffer[prevOffset] = i !== value.length - 1 ? (buffer[prevOffset] | 128) : buffer[prevOffset] // set top bit for all values but last
  })
  return offset
}

function sizeOfTopBitSetTerminatedArray (value, { type }) {
  let size = 0
  for (let i = 0; i < value.length; ++i) {
    size += this.sizeOf(value[i], type, {})
  }
  return size
}
